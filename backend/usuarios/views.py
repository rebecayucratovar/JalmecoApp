from datetime import timedelta

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import exceptions
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from alertas.models import Alerta

from .autenticacion import emitir_tokens, renovar_access
from .models import Administrador, Tecnico
from .permisos import EsTecnico
from .serializers import (
    MOTIVOS_SEGUIMIENTO, DispositivoRespuestaSerializer, DispositivoSerializer,
    LoginAdminRespuestaSerializer, LoginAdminSerializer, LoginTecnicoRespuestaSerializer,
    LoginTecnicoSerializer, MiPerfilSerializer, RefreshRespuestaSerializer, RefreshSerializer,
    SeguimientoDetenidoRespuestaSerializer, SeguimientoDetenidoSerializer,
)
from .throttles import LoginPorIPThrottle, LoginPorUsuarioThrottle


def _credenciales_invalidas():
    return exceptions.AuthenticationFailed('Credenciales inválidas.', code='credenciales_invalidas')


class _VistaPublica(APIView):
    """Endpoints sin token (login/refresh), con límite de intentos."""

    authentication_classes = []
    permission_classes = [AllowAny]
    throttle_classes = [LoginPorUsuarioThrottle, LoginPorIPThrottle]

    def get_authenticate_header(self, request):
        # Sin clases de autenticación DRF convertiría el 401 en 403; credenciales malas = 401
        return 'Bearer'


class LoginAdminView(_VistaPublica):
    """POST /api/v1/auth/admin/login  { email, password }"""

    def post(self, request):
        datos = LoginAdminSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        admin = Administrador.objects.filter(email__iexact=datos.validated_data['email'], activo=True).first()
        if admin is None or not admin.check_password(datos.validated_data['password']):
            raise _credenciales_invalidas()
        return Response(LoginAdminRespuestaSerializer({**emitir_tokens(admin), 'admin': admin}).data)


class LoginTecnicoView(_VistaPublica):
    """POST /api/v1/auth/tecnico/login  { usuario, pin } — `usuario` acepta el usuario o el código JAL-XXXX."""

    def post(self, request):
        datos = LoginTecnicoSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        ident = datos.validated_data['usuario'].strip()
        tecnico = (
            Tecnico.objects.filter(Q(usuario__iexact=ident) | Q(codigo__iexact=ident), activo=True)
            .order_by('id').first()
        )
        if tecnico is None or not tecnico.check_pin(datos.validated_data['pin']):
            raise _credenciales_invalidas()
        return Response(LoginTecnicoRespuestaSerializer({**emitir_tokens(tecnico), 'tecnico': tecnico}).data)


class RefreshView(_VistaPublica):
    """POST /api/v1/auth/refresh  { refresh } → { access }"""

    def post(self, request):
        datos = RefreshSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        access = renovar_access(datos.validated_data['refresh'])
        return Response(RefreshRespuestaSerializer({'access': access}).data)


# ---------- App móvil (rol técnico) ----------

def politicas_app():
    """Reglas que la app muestra y aplica (horario, almuerzo, retención, captura GPS)."""
    from core.models import Configuracion

    config = Configuracion.actual()
    return {
        'horario': config.horario_texto,
        'franja_almuerzo': None,  # sin franja fija: el almuerzo sigue las marcaciones de Odoo
        'retencion_meses': config.retencion_meses,
        'verificaciones_por_dia': config.verificaciones_por_dia,
        'rastreo': {'distancia_m': config.gps_distancia_m, 'intervalo_seg': config.gps_intervalo_seg},
    }


class MiPerfilView(APIView):
    """GET /api/v1/mi/perfil — datos del técnico y políticas (pantalla Perfil)."""

    permission_classes = [EsTecnico]

    def get(self, request):
        return Response(MiPerfilSerializer({'tecnico': request.user, 'politicas': politicas_app()}).data)


class MiDispositivoView(APIView):
    """
    PUT /api/v1/mi/dispositivo — equipo detectado por la app (al iniciar sesión y al abrirla).

    - Primera vez (sin equipo registrado): se guarda, sin alerta.
    - Mismo equipo: solo se refresca el modelo.
    - Otro equipo: se registra el nuevo y se crea una alerta `cambio_equipo` (cambio de celular
      o intento de usar otro equipo para evadir el GPS).
    """

    permission_classes = [EsTecnico]

    def put(self, request):
        datos = DispositivoSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        nuevo_id = datos.validated_data['equipo_id'].strip()
        nuevo_modelo = datos.validated_data['equipo_modelo'].strip()

        with transaction.atomic():
            tecnico = Tecnico.objects.select_for_update().get(pk=request.user.pk)
            anterior_id, anterior_modelo = tecnico.equipo_id, tecnico.equipo_modelo
            cambio = bool(anterior_id) and anterior_id != nuevo_id

            tecnico.equipo_modelo = nuevo_modelo
            if anterior_id != nuevo_id:
                tecnico.equipo_id = nuevo_id
                tecnico.equipo_registrado_en = timezone.now()
            tecnico.save(update_fields=['equipo_id', 'equipo_modelo', 'equipo_registrado_en'])

            if cambio:
                Alerta.objects.create(
                    tecnico=tecnico, tipo=Alerta.Tipo.CAMBIO_EQUIPO, nivel=Alerta.Nivel.CRITICO,
                    mensaje=f'Inició sesión desde otro celular: {nuevo_modelo} '
                            f'(antes: {anterior_modelo or "sin modelo"}).',
                )
        return Response(DispositivoRespuestaSerializer({'ok': True, 'cambio_equipo': cambio}).data)


# Fuera de jornada no se dejó de rastrear nada todavía. Solo se avisa si cerró sesión, porque la
# app NO podrá registrar su próxima jornada (no puede volver a entrar sola). La ubicación apagada
# o sin permiso fuera de jornada no avisa: si sigue así al marcar la entrada, la app le avisa al
# trabajador y, a los 5 min, al supervisor (mobile/lib/rastreo/motor.dart, esperaAvisoGps).
FUERA_DE_JORNADA = {
    'cerro_sesion': ('Cerró sesión en la app estando fuera de jornada. Hasta que vuelva a entrar con su '
                     'usuario y PIN, la app no registrará su próxima jornada.'),
}


def _alerta_grabacion(tecnico, en_jornada):
    """Grabación desactivada en jornada (solo si a la persona le toca grabar): una por jornada."""
    from jornadas.models import Jornada

    if not (en_jornada and tecnico.grabar_llamadas):
        return False
    jornada = Jornada.objects.filter(tecnico=tecnico, estado=Jornada.Estado.ACTIVA).order_by('-inicio').first()
    if Alerta.objects.filter(tecnico=tecnico, tipo=Alerta.Tipo.GRABACION_DESACTIVADA,
                             creada_en__gte=jornada.inicio).exists():
        return False
    Alerta.objects.create(tecnico=tecnico, tipo=Alerta.Tipo.GRABACION_DESACTIVADA, nivel=Alerta.Nivel.ADVERTENCIA,
                          mensaje=f"{MOTIVOS_SEGUIMIENTO['grabacion_apagada']}.")
    return True


class MiSeguimientoDetenidoView(APIView):
    """
    POST /api/v1/mi/seguimiento-detenido { motivo } — la app avisa que dejará de rastrear
    (cerrar sesión, quitar permiso, apagar GPS).

    - En jornada: alerta CRÍTICA (se dejó de rastrear en pleno trabajo). La app manda `gps_apagado`
      recién si la ubicación sigue apagada 5 min después de avisarle al trabajador.
    - Fuera de jornada, cerrar sesión: alerta de ADVERTENCIA, porque la app no podrá registrar la
      PRÓXIMA jornada hasta que vuelva a entrar (Android no deja que una app cerrada arranque sola
      al marcar la entrada). Una cada 12 h.
    - Fuera de jornada, apagar la ubicación o quitar el permiso: sin alerta.
    """

    permission_classes = [EsTecnico]
    REPETIR_FUERA_DE_JORNADA = timedelta(hours=12)

    def post(self, request):
        from jornadas.models import Jornada

        datos = SeguimientoDetenidoSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        tecnico = request.user
        motivo = datos.validated_data['motivo']
        texto = MOTIVOS_SEGUIMIENTO[motivo]
        en_jornada = Jornada.objects.filter(tecnico=tecnico, estado=Jornada.Estado.ACTIVA).exists()

        if motivo == 'grabacion_apagada':
            return Response(SeguimientoDetenidoRespuestaSerializer(
                {'ok': True, 'alerta_creada': _alerta_grabacion(tecnico, en_jornada)}).data)

        if en_jornada and motivo == 'gps_apagado':
            # Se ve en el panel al instante; vuelve a su estado normal con el próximo punto GPS
            Tecnico.objects.filter(pk=tecnico.pk).update(estado_actual=Tecnico.Estado.UBICACION_APAGADA)

        creada = False
        if datos.validated_data['preaviso']:
            pass  # todavía sin alerta: se le avisó al trabajador y tiene unos minutos para activarla
        elif en_jornada:
            Alerta.objects.create(tecnico=tecnico, tipo=Alerta.Tipo.SEGUIMIENTO_DETENIDO,
                                  nivel=Alerta.Nivel.CRITICO, mensaje=f'{texto}.')
            creada = True
        elif motivo in FUERA_DE_JORNADA:
            mensaje = FUERA_DE_JORNADA[motivo]
            repetida = Alerta.objects.filter(
                tecnico=tecnico, tipo=Alerta.Tipo.SEGUIMIENTO_DETENIDO, mensaje=mensaje,
                estado=Alerta.Estado.NUEVA, creada_en__gte=timezone.now() - self.REPETIR_FUERA_DE_JORNADA,
            ).exists()
            if not repetida:
                Alerta.objects.create(tecnico=tecnico, tipo=Alerta.Tipo.SEGUIMIENTO_DETENIDO,
                                      nivel=Alerta.Nivel.ADVERTENCIA, mensaje=mensaje)
                creada = True
        return Response(SeguimientoDetenidoRespuestaSerializer({'ok': True, 'alerta_creada': creada}).data)
