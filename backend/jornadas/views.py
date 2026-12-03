from django.db.models import Q
from django.utils import timezone
from rest_framework.response import Response
from rest_framework.views import APIView

from core.models import Configuracion
from ubicaciones.consultas import distancia_km
from usuarios.models import Tecnico
from usuarios.permisos import EsTecnico
from verificaciones import servicios as verificaciones
from verificaciones.models import Verificacion

from .models import Jornada
from .serializers import MiEstadoSerializer


class MiEstadoView(APIView):
    """GET /api/v1/mi/estado — estado de la jornada actual (pantalla Inicio de la app)."""

    permission_classes = [EsTecnico]

    def get(self, request):
        tecnico = request.user
        ahora = timezone.now()
        inicio_hoy = timezone.localtime(ahora).replace(hour=0, minute=0, second=0, microsecond=0)

        # Jornadas de hoy (hora La Paz) + la activa, aunque haya empezado ayer
        jornadas_hoy = list(
            Jornada.objects.filter(tecnico=tecnico)
            .filter(Q(inicio__gte=inicio_hoy) | Q(estado=Jornada.Estado.ACTIVA))
            .order_by('inicio')
        )
        activa = next((j for j in reversed(jornadas_hoy) if j.estado == Jornada.Estado.ACTIVA), None)

        minutos = sum(((j.fin or ahora) - j.inicio).total_seconds() for j in jornadas_hoy) // 60

        config = Configuracion.actual()
        Tecnico.objects.filter(pk=tecnico.pk).update(ultima_consulta=ahora)  # el celular tiene señal
        tecnico.ultima_consulta = ahora
        verificaciones.cerrar_vencidas(tecnico=tecnico)  # por si el worker aún no pasó
        ultima_verif = (Verificacion.objects.filter(tecnico=tecnico, solicitada_en__lte=ahora)
                        .order_by('-solicitada_en').first())
        limite = verificaciones.limite()

        datos = MiEstadoSerializer({
            'en_jornada': activa is not None,
            'jornada': {'inicio': activa.inicio, 'horario': config.horario_texto} if activa else None,
            # Ya no hay franja fija de almuerzo (el almuerzo es el hueco entre salida y entrada en
            # Odoo). Los campos siguen por compatibilidad con las apps ya instaladas.
            'en_pausa_almuerzo': False,
            'franja_almuerzo': None,
            'resumen_hoy': {
                'tiempo_jornada_min': int(minutos),
                'distancia_km': distancia_km(j.pk for j in jornadas_hoy),
            },
            # Cómo debe capturar la app (configurable en el panel)
            'rastreo': {'distancia_m': config.gps_distancia_m, 'intervalo_seg': config.gps_intervalo_seg},
            # Huellas que todavía no llegaron: la app las hace sonar a esa hora aunque no tenga señal.
            # `en_seg` = cuánto falta (la app no depende de que su reloj esté bien).
            'verificaciones_programadas': [
                {'id': v.pk, 'en_seg': int((v.solicitada_en - ahora).total_seconds())}
                for v in verificaciones.programadas_de(tecnico, ahora)
            ],
            'verificacion_limite_seg': int(limite.total_seconds()),
            # La app graba llamadas solo si esto es true Y hay jornada activa
            'grabar_llamadas': tecnico.grabar_llamadas,
            'ultima_verificacion': {
                'id': ultima_verif.pk,
                'segundos_restantes': verificaciones.segundos_restantes(ultima_verif, ahora),
                'solicitada_en': ultima_verif.solicitada_en,
                'respondida_en': ultima_verif.respondida_en,
                'resultado': ultima_verif.resultado,
            } if ultima_verif else None,
        })
        return Response(datos.data)
