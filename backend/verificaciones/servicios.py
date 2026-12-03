"""Reglas de la verificación por huella (las usan las vistas, los comandos y el worker)."""
import hashlib
import random
from datetime import time, timedelta

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from alertas.models import Alerta
from core.models import Configuracion
from core.fechas import hoy_a_las
from jornadas.models import Jornada
from usuarios.models import Tecnico

from .models import Verificacion


def limite():
    """Tiempo para responder (configuración: verificacion_limite_min)."""
    return timedelta(minutes=Configuracion.actual().verificacion_limite_min)


def segundos_restantes(verificacion, ahora=None, plazo=None):
    """Segundos que le quedan a una verificación pendiente (None si no está pendiente o venció).

    La app arma la cuenta regresiva con este número (y no con el reloj del celular).
    """
    if verificacion is None or verificacion.resultado != Verificacion.Resultado.PENDIENTE:
        return None
    ahora = ahora or timezone.now()
    restantes = int((verificacion.solicitada_en + (plazo or limite()) - ahora).total_seconds())
    return restantes if restantes > 0 else None


def solicitar(tecnico, jornada=None, ahora=None):
    """Crea una solicitud de huella para la jornada activa del técnico (None si no está en jornada)."""
    jornada = jornada or Jornada.objects.filter(tecnico=tecnico, estado=Jornada.Estado.ACTIVA).first()
    if jornada is None:
        return None
    return Verificacion.objects.create(tecnico=tecnico, jornada=jornada, solicitada_en=ahora or timezone.now())


# Reglas del sorteo
SEPARACION = timedelta(minutes=60)  # entre una huella y la siguiente
MARGEN_ENTRADA = timedelta(minutes=10)  # no pedirla apenas marca la entrada


def huellas_del_dia(tecnico_id, dia, maximo):
    """
    Cuántas huellas le tocan a una persona en un día: al azar entre 0 y `maximo` (configuración
    "Máximo de verificaciones por día"). Es fija durante ese día y distinta entre personas y días;
    sale de la SECRET_KEY del servidor, así nadie puede calcular de antemano cuántas le tocarán.
    """
    semilla = hashlib.sha256(f'{settings.SECRET_KEY}|huellas|{tecnico_id}|{dia.isoformat()}'.encode()).digest()
    return random.Random(semilla).randint(0, maximo)


def horas_al_azar(desde, hasta, n, azar=random.random):
    """`n` horas al azar entre `desde` y `hasta`, separadas al menos SEPARACION (menos si no caben)."""
    if n <= 0 or hasta <= desde:
        return []
    total = (hasta - desde).total_seconds()
    sep = SEPARACION.total_seconds()
    while n > 1 and total < (n - 1) * sep:
        n -= 1
    libre = total - (n - 1) * sep
    puntos = sorted(azar() * libre for _ in range(n))
    return [desde + timedelta(seconds=p + k * sep) for k, p in enumerate(puntos)]


def programar(ahora=None, azar=random.random, cuantas=huellas_del_dia, **_):
    """
    Programa POR ADELANTADO las huellas que le faltan hoy a cada persona en jornada, a horas al azar
    hasta el fin del horario (la corre el worker cada minuto). Devuelve cuántas programó.

    La app recibe las horas en mi/estado y hace sonar la alarma a esa hora ella sola, aunque no
    tenga señal (en el ducto del ascensor); si confirma sin señal, envía la confirmación al volver.

    - A cada persona le tocan k huellas al azar entre 0 y el máximo (`cuantas`), separadas 60 min y
      nunca en los primeros 10 min de la jornada.
    - Si la jornada se cierra (salió a almorzar o terminó), las que aún no llegaron se borran; al
      volver se programan de nuevo las que falten, así la cantidad del día no se pierde.
    - Fuera del horario: si le tocaba al menos una y no tuvo ninguna, una enseguida.
    """
    ahora = ahora or timezone.now()
    config = Configuracion.actual()
    maximo = config.verificaciones_por_dia
    # Las programadas que todavía no llegaron y ya no tienen jornada abierta se descartan
    Verificacion.objects.filter(resultado=Verificacion.Resultado.PENDIENTE, solicitada_en__gt=ahora).exclude(
        jornada__estado=Jornada.Estado.ACTIVA).delete()
    if maximo <= 0:
        return 0
    dia = timezone.localdate(ahora)
    inicio_dia = hoy_a_las(ahora, time(0, 0))
    fin_horario = hoy_a_las(ahora, config.horario_fin)

    programadas = 0
    jornadas = Jornada.objects.filter(estado=Jornada.Estado.ACTIVA, tecnico__activo=True).select_related('tecnico')
    for jornada in jornadas:
        le_tocan = cuantas(jornada.tecnico_id, dia, maximo)
        if le_tocan <= 0:
            continue  # hoy no le toca ninguna
        hoy = list(Verificacion.objects.filter(tecnico=jornada.tecnico, solicitada_en__gte=inicio_dia)
                   .order_by('-solicitada_en'))
        faltan = le_tocan - len(hoy)
        if faltan <= 0:
            continue
        desde = max(ahora, jornada.inicio + MARGEN_ENTRADA)
        if hoy:
            desde = max(desde, hoy[0].solicitada_en + SEPARACION)
        if fin_horario - desde < timedelta(minutes=1):
            # Ya no hay horario: asegura al menos 1 si le tocaba alguna
            if not hoy and ahora >= jornada.inicio + MARGEN_ENTRADA and solicitar(jornada.tecnico, jornada, ahora):
                programadas += 1
            continue
        for hora_huella in horas_al_azar(desde, fin_horario, faltan, azar):
            Verificacion.objects.create(tecnico=jornada.tecnico, jornada=jornada, solicitada_en=hora_huella)
            programadas += 1
    return programadas


def programadas_de(tecnico, ahora=None):
    """Las huellas de hoy que todavía no llegaron (para que la app las haga sonar aunque no tenga señal)."""
    ahora = ahora or timezone.now()
    return list(Verificacion.objects.filter(
        tecnico=tecnico, resultado=Verificacion.Resultado.PENDIENTE, solicitada_en__gt=ahora,
        jornada__estado=Jornada.Estado.ACTIVA,
    ).order_by('solicitada_en'))


def cerrar_vencidas(tecnico=None, ahora=None):
    """
    Marca `no_realizada` las verificaciones pendientes cuyo plazo venció y crea la alerta
    `verificacion_no_realizada` para el supervisor. Devuelve cuántas cerró.

    La corre el worker cada minuto; mi/estado también la llama para el técnico que consulta.
    """
    ahora = ahora or timezone.now()
    plazo = limite()
    vencidas = Verificacion.objects.filter(
        resultado=Verificacion.Resultado.PENDIENTE, solicitada_en__lte=ahora - plazo,
    )
    if tecnico is not None:
        vencidas = vencidas.filter(tecnico=tecnico)

    cerradas = 0
    for v in vencidas.select_related('tecnico', 'jornada'):
        # Sin noticias del celular desde que sonó: pudo confirmarla sin señal y la enviará al volver.
        # Se espera mientras siga la jornada; se cierra si el celular se conecta después del plazo
        # sin haberla confirmado, o al cerrarse la jornada.
        contacto = v.tecnico.ultima_consulta
        jornada_abierta = v.jornada is not None and v.jornada.estado == Jornada.Estado.ACTIVA
        if jornada_abierta and (contacto is None or contacto < v.solicitada_en + plazo):
            continue
        with transaction.atomic():
            # Solo una vez aunque corran a la vez el worker y mi/estado
            actualizadas = Verificacion.objects.filter(
                pk=v.pk, resultado=Verificacion.Resultado.PENDIENTE,
            ).update(resultado=Verificacion.Resultado.NO_REALIZADA)
            if not actualizadas:
                continue
            hora = timezone.localtime(v.solicitada_en).strftime('%H:%M')
            Alerta.objects.create(
                tecnico=v.tecnico, tipo=Alerta.Tipo.VERIFICACION_NO_REALIZADA, nivel=Alerta.Nivel.CRITICO,
                mensaje=f'No confirmó su identidad con la huella (solicitada a las {hora}).',
            )
            cerradas += 1
    return cerradas


def corregir_alerta(verificacion, ahora=None):
    """La huella se había dado por no realizada, pero llegó la confirmación que hizo sin señal a tiempo:
    su alerta queda atendida y lo explica."""
    ahora = ahora or timezone.now()
    alerta = (Alerta.objects.filter(tecnico=verificacion.tecnico, tipo=Alerta.Tipo.VERIFICACION_NO_REALIZADA,
                                    creada_en__gte=verificacion.solicitada_en)
              .order_by('creada_en').first())
    if alerta is None:
        return
    hora = timezone.localtime(verificacion.respondida_en).strftime('%H:%M')
    alerta.mensaje = f'{alerta.mensaje or ""} La confirmó sin señal a las {hora}; llegó al recuperar la conexión.'.strip()
    alerta.estado = Alerta.Estado.ATENDIDA
    alerta.atendida_en = ahora
    alerta.save(update_fields=['mensaje', 'estado', 'atendida_en'])
