"""
Datos INVENTADOS para probar el panel en desarrollo: personal de La Paz, Cochabamba y Santa Cruz
con recorridos de las últimas semanas y la jornada de hoy.

    python manage.py datos_demo            # (re)carga los datos de prueba
    python manage.py datos_demo --borrar   # los quita

Solo toca a las personas con usuario "demo.*" y a los lugares "… (prueba)". No corre con DEBUG=False
(producción).
"""
import random
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from django.conf import settings
from django.contrib.gis.geos import Point
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from jornadas.models import Jornada
from lugares.models import Lugar
from ubicaciones.models import Ubicacion
from usuarios.models import Tecnico, TecnicoEstado

LP = ZoneInfo('America/La_Paz')
PREFIJO = 'demo.'
DIAS_ATRAS = 21

LUGARES = {
    'La Paz': {
        'Oficina Sopocachi': (-16.5105, -68.1255), 'Edificio El Prado': (-16.4990, -68.1335),
        'Miraflores': (-16.4992, -68.1208), 'Obrajes': (-16.5282, -68.1108),
        'Calacoto calle 21': (-16.5418, -68.0781), 'San Miguel': (-16.5389, -68.0859),
        'Ceja de El Alto': (-16.5003, -68.1638), 'Achumani': (-16.5300, -68.0700),
        'Irpavi': (-16.5240, -68.0900), 'San Pedro': (-16.5020, -68.1390),
    },
    'Cochabamba': {
        'Oficina Cala Cala': (-17.3740, -66.1640), 'Plaza 14 de Septiembre': (-17.3935, -66.1570),
        'La Recoleta': (-17.3780, -66.1550), 'Queru Queru': (-17.3720, -66.1480),
        'Sarco': (-17.3800, -66.1750), 'Tiquipaya': (-17.3380, -66.2150),
        'Sacaba': (-17.4040, -66.0400), 'Quillacollo': (-17.3930, -66.2780),
        'Av. Blanco Galindo km 4': (-17.3890, -66.1960),
    },
    'Santa Cruz': {
        'Oficina Equipetrol': (-17.7650, -63.1980), 'Plaza 24 de Septiembre': (-17.7833, -63.1821),
        'Urbarí': (-17.7930, -63.1990), 'Plan 3000': (-17.8230, -63.1300),
        'Norte 4.º anillo': (-17.7400, -63.1750), 'Las Palmas': (-17.7980, -63.2100),
        'Parque Industrial': (-17.7680, -63.1430), 'Urubó': (-17.7550, -63.2350),
        'Av. Banzer 6.º anillo': (-17.7250, -63.1650),
    },
}

# Destinos que NO son lugares autorizados (para ver la pantalla Revisión)
NO_AUTORIZADOS = {'Ceja de El Alto', 'San Pedro', 'Sacaba', 'Sarco', 'Plan 3000', 'Urubó'}
SUFIJO_LUGAR = ' (prueba)'

PERSONAS = [
    ('demo.lucia.quispe', 'Lucía Quispe Mamani', 'Técnico de mantenimiento', 'La Paz', 'Samsung A15'),
    ('demo.marco.choque', 'Marco Choque Apaza', 'Técnico instalador', 'La Paz', 'Samsung A25'),
    ('demo.rene.flores', 'René Flores Vargas', 'Supervisor de obra', 'La Paz', 'Honor X6'),
    ('demo.daniela.rojas', 'Daniela Rojas Céspedes', 'Técnico de mantenimiento', 'Cochabamba', 'Samsung A15'),
    ('demo.jorge.vargas', 'Jorge Vargas Terrazas', 'Técnico instalador', 'Cochabamba', 'Tecno Spark Go'),
    ('demo.carla.suarez', 'Carla Suárez Justiniano', 'Técnico de mantenimiento', 'Santa Cruz', 'Samsung A15'),
    ('demo.pablo.roca', 'Pablo Roca Antelo', 'Técnico instalador', 'Santa Cruz', 'Honor X6'),
]


class Command(BaseCommand):
    help = 'Carga (o borra con --borrar) personal y recorridos inventados para probar el panel.'

    def add_arguments(self, parser):
        parser.add_argument('--borrar', action='store_true', help='Solo borra los datos de prueba.')

    def handle(self, *args, borrar=False, **opciones):
        if not settings.DEBUG:
            raise CommandError('Datos de prueba solo en desarrollo (DEBUG=True). No se tocó nada.')
        with transaction.atomic():
            n = Tecnico.objects.filter(usuario__startswith=PREFIJO).count()
            Tecnico.objects.filter(usuario__startswith=PREFIJO).delete()
            Lugar.objects.filter(nombre__endswith=SUFIJO_LUGAR, odoo_partner_id__isnull=True).delete()
            if borrar:
                self.stdout.write(f'Borradas {n} personas de prueba (con sus jornadas y ubicaciones).')
                return
            ahora = timezone.now()
            cargar_lugares()
            total = 0
            for k, (usuario, nombre, cargo, ciudad, modelo) in enumerate(PERSONAS):
                t = Tecnico.objects.create(
                    usuario=usuario, nombre=nombre, cargo=cargo, codigo=f'JAL-{9001 + k}',
                    celular_modelo=modelo, celular_numero=f'+591 7{k}0 0000{k}',
                )
                total += Generador(t, ciudad, random.Random(usuario)).cargar(ahora)
        self.stdout.write(self.style.SUCCESS(
            f'Listo: {len(PERSONAS)} personas de prueba, {total} ubicaciones (La Paz, Cochabamba, Santa Cruz).'))


def bateria(h):
    """Baja durante el día: ~98 % a las 8:00, ~35 % a las 18:00 (hora de La Paz)."""
    local = h.astimezone(LP)
    horas = local.hour + local.minute / 60 - 8
    return max(8, min(100, round(98 - horas * 6.3)))


def cargar_lugares():
    tipos = [Lugar.Tipo.CLIENTE_MANTENIMIENTO, Lugar.Tipo.CLIENTE_MANTENIMIENTO, Lugar.Tipo.CLIENTE_INSTALACION]
    for ciudad, lugares in LUGARES.items():
        for k, (nombre, (lat, lng)) in enumerate(lugares.items()):
            if nombre in NO_AUTORIZADOS:
                continue
            tipo = Lugar.Tipo.OFICINA if k == 0 else tipos[k % 3]
            Lugar.objects.create(nombre=f'{nombre}{SUFIJO_LUGAR}', tipo=tipo, ciudad=ciudad,
                                 punto=Point(lng, lat, srid=4326), ubicacion=Lugar.Ubicacion.OK,
                                 radio_m=200 if tipo == Lugar.Tipo.OFICINA else 150)
    # Un proveedor, uno por ubicar y uno sin ubicación (para ver cómo se muestran)
    Lugar.objects.create(nombre=f'Ferretería Industrial{SUFIJO_LUGAR}', tipo=Lugar.Tipo.PROVEEDOR, ciudad='La Paz',
                         punto=Point(-68.1360, -16.4970, srid=4326), ubicacion=Lugar.Ubicacion.OK)
    Lugar.objects.create(nombre=f'Edificio Torre Azul{SUFIJO_LUGAR}', tipo=Lugar.Tipo.CLIENTE_MANTENIMIENTO,
                         ciudad='Santa Cruz', ubicacion=Lugar.Ubicacion.SIN_DATOS, direccion='Av. Beni, 3.er anillo')
    Lugar.objects.create(nombre=f'Hotel Cochabamba Plaza{SUFIJO_LUGAR}', tipo=Lugar.Tipo.CLIENTE_INSTALACION,
                         ciudad='Cochabamba', ubicacion=Lugar.Ubicacion.SIN_DATOS, direccion='Calle Baptista')


class Generador:
    def __init__(self, tecnico, ciudad, rnd):
        self.t = tecnico
        self.lugares = LUGARES[ciudad]
        self.oficina = next(iter(self.lugares.values()))
        self.rnd = rnd

    def cargar(self, ahora):
        hoy = timezone.localdate(ahora)
        total = 0
        for atras in range(DIAS_ATRAS, -1, -1):
            dia = hoy - timedelta(days=atras)
            if dia.weekday() == 6 or (dia.weekday() == 5 and self.rnd.random() < 0.6):
                continue  # domingos y casi todos los sábados, sin jornada
            if atras and self.rnd.random() < 0.12:
                continue  # algún día de falta o vacación
            total += self.dia(dia, ahora)
        return total

    def dia(self, dia, ahora):
        rnd = self.rnd
        sabado = dia.weekday() == 5
        reloj = datetime.combine(dia, time(7, rnd.randint(50, 59)), LP) + timedelta(minutes=rnd.randint(0, 15))
        fin_dia = datetime.combine(dia, time(12, 30) if sabado else time(18, rnd.randint(0, 25)), LP)
        continuo = rnd.random() < 0.25  # horario continuo: no marca almuerzo
        salida_almuerzo = datetime.combine(dia, time(12, 0), LP) + timedelta(minutes=rnd.randint(0, 120) if rnd.random() < 0.2 else rnd.randint(0, 10))
        almuerzo = None if (sabado or continuo) else (salida_almuerzo, salida_almuerzo + timedelta(minutes=rnd.randint(50, 65)))

        destinos = rnd.sample([n for n in self.lugares if self.lugares[n] != self.oficina], k=rnd.randint(3, 5))
        puntos = []
        actual = self.oficina
        puntos += self.quieto(actual, reloj, rnd.randint(10, 25))
        reloj = puntos[-1][2]
        for nombre in destinos + ['__oficina__']:
            destino = self.oficina if nombre == '__oficina__' else self.lugares[nombre]
            if reloj >= fin_dia - timedelta(minutes=20):
                break
            if almuerzo and almuerzo[0] <= reloj < almuerzo[1]:
                reloj = almuerzo[1]
            puntos += self.viaje(actual, destino, reloj)
            reloj = puntos[-1][2]
            actual = destino
            minutos = 10 if nombre == '__oficina__' else rnd.randint(25, 110)
            puntos += self.quieto(actual, reloj, minutos)
            reloj = puntos[-1][2]
        salida = max(reloj + timedelta(minutes=rnd.randint(2, 8)), min(fin_dia, reloj + timedelta(minutes=40)))
        entrada = puntos[0][2] - timedelta(minutes=1)

        # Dentro del almuerzo no hay ubicaciones (la jornada está cerrada)
        tramos = [(entrada, almuerzo[0]), (almuerzo[1], salida)] if almuerzo and entrada < almuerzo[0] < salida else [(entrada, salida)]
        # Un ducto de ascensor: a veces se pierde la señal ~25 min
        if rnd.random() < 0.3:
            corte = entrada + timedelta(minutes=rnd.randint(90, 200))
            puntos = [p for p in puntos if not (corte <= p[2] < corte + timedelta(minutes=25))]

        total = 0
        for i, (ini, fi) in enumerate(tramos):
            if ini > ahora:
                break
            abierta = fi > ahora
            j = Jornada.objects.create(
                tecnico=self.t, inicio=ini, fin=None if abierta else fi,
                estado=Jornada.Estado.ACTIVA if abierta else Jornada.Estado.CERRADA,
            )
            filas = [p for p in puntos if ini <= p[2] <= min(fi, ahora)]
            Ubicacion.objects.bulk_create([
                Ubicacion(tecnico=self.t, jornada=j, punto=Point(lng, lat), registrado_en=h, velocidad=v,
                          precision_m=rnd.randint(5, 20), bateria=bateria(h))
                for lat, lng, h, v in filas
            ])
            total += len(filas)
            if abierta and filas:
                lat, lng, h, v = filas[-1]
                Tecnico.objects.filter(pk=self.t.pk).update(
                    estado_actual=TecnicoEstado.EN_TRAYECTO if v and v > 5 else TecnicoEstado.EN_PARADA,
                    ultima_lat=lat, ultima_lng=lng, ultima_velocidad=v, ultima_actualizacion=h,
                    ultima_bateria=bateria(h),
                )
        return total

    def quieto(self, lugar, desde, minutos):
        """Un punto cada 2 min (el GPS "tiembla" unos metros)."""
        r = self.rnd
        return [(lugar[0] + r.uniform(-0.00015, 0.00015), lugar[1] + r.uniform(-0.00015, 0.00015),
                 desde + timedelta(minutes=2 * (i + 1)), 0.0) for i in range(max(1, minutos // 2))]

    def viaje(self, a, b, desde):
        """Por "calles": primero en una dirección y después en la otra, con una esquina intermedia."""
        r = self.rnd
        if r.random() < 0.5:
            esquinas = [a, (a[0] + (b[0] - a[0]) * 0.5, a[1]), (a[0] + (b[0] - a[0]) * 0.5, b[1]), b]
        else:
            esquinas = [a, (a[0], a[1] + (b[1] - a[1]) * 0.5), (b[0], a[1] + (b[1] - a[1]) * 0.5), b]
        salida = []
        hora = desde
        for p, q in zip(esquinas, esquinas[1:]):
            km = ((q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2) ** 0.5 * 111
            velocidad = r.uniform(18, 32)
            pasos = max(1, round(km / (velocidad / 60)))  # un punto por minuto
            for k in range(1, pasos + 1):
                f = k / pasos
                hora += timedelta(minutes=1)
                salida.append((p[0] + (q[0] - p[0]) * f + r.uniform(-0.0002, 0.0002),
                               p[1] + (q[1] - p[1]) * f + r.uniform(-0.0002, 0.0002), hora, round(velocidad, 1)))
        return salida
