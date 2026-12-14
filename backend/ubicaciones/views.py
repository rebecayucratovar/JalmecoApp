from datetime import date, timedelta

from django.contrib.gis.geos import Point
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.db.models import Count, Q
from django.db.models.functions import TruncDate
from django.utils import timezone
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from jornadas.models import Jornada
from usuarios.consultas import con_jornada
from usuarios.models import Tecnico
from usuarios.permisos import EsAdmin, EsTecnico

from .models import Ubicacion
from .recorrido import MAX_PRECISION_M, recorrido_del_dia
from .serializers import (
    LoteUbicacionesSerializer, MapaEnVivoSerializer, PuntoSerializer, RespuestaUbicacionesSerializer,
)

# Regla simple de estado: a partir de esta velocidad se considera "en trayecto"
VELOCIDAD_TRAYECTO_KMH = 5.0
# Tolerancia para relojes de celular adelantados
TOLERANCIA_FUTURO = timedelta(minutes=5)


def _jornadas_del_lote(tecnico, puntos_validos):
    """Jornadas (activas o cerradas) del técnico que se cruzan con el rango de horas del lote."""
    if not puntos_validos:
        return []
    momentos = [p['registrado_en'] for p in puntos_validos]
    return list(
        Jornada.objects.filter(tecnico=tecnico, inicio__lte=max(momentos))
        .filter(Q(fin__isnull=True) | Q(fin__gte=min(momentos)))
        .order_by('inicio')
    )


def _jornada_de(momento, jornadas):
    """
    La jornada que contiene `momento` (inicio ≤ momento ≤ fin; si sigue activa, sin fin).
    Así se guardan también los puntos offline que llegan después de cerrada la jornada.
    """
    for j in jornadas:
        if j.inicio <= momento and (j.fin is None or momento <= j.fin):
            return j
    return None


def _estado_por_velocidad(velocidad):
    if velocidad is not None and velocidad >= VELOCIDAD_TRAYECTO_KMH:
        return Tecnico.Estado.EN_TRAYECTO
    return Tecnico.Estado.EN_PARADA


def _preciso(u):
    return u.precision_m is None or u.precision_m <= MAX_PRECISION_M


def _actualizar_ultimo_estado(tecnico, puntos):
    """
    Actualiza los campos ultima_* (mapa en vivo) solo si el lote es más nuevo que lo ya guardado.

    La POSICIÓN sale del punto preciso más nuevo: sin buena señal de GPS (bajo techo) Android manda
    ubicaciones estimadas por WiFi/antenas que pueden estar a cientos de metros. Esas cuentan para
    saber que el celular sigue conectado (hora y batería), pero no mueven a la persona en el mapa.
    """
    ultimo = max(puntos, key=lambda u: u.registrado_en)
    campos = {'ultima_bateria': ultimo.bateria, 'ultima_actualizacion': ultimo.registrado_en}
    precisos = [u for u in puntos if _preciso(u)]
    if precisos:
        p = max(precisos, key=lambda u: u.registrado_en)
        campos.update(ultima_lat=p.punto.y, ultima_lng=p.punto.x, ultima_velocidad=p.velocidad,
                      estado_actual=_estado_por_velocidad(p.velocidad))
    Tecnico.objects.filter(pk=tecnico.pk).filter(
        Q(ultima_actualizacion__isnull=True) | Q(ultima_actualizacion__lte=ultimo.registrado_en)
    ).update(**campos)


class MisUbicacionesView(APIView):
    """POST /api/v1/mi/ubicaciones — lote de puntos GPS del técnico autenticado."""

    permission_classes = [EsTecnico]

    def post(self, request):
        lote = LoteUbicacionesSerializer(data=request.data)
        lote.is_valid(raise_exception=True)

        tecnico = request.user
        ahora = timezone.now()

        # 1) Validar formato de cada punto (uno malo no tumba el lote)
        validos, rechazados = [], 0
        for crudo in lote.validated_data['puntos']:
            punto = PuntoSerializer(data=crudo)
            if punto.is_valid() and punto.validated_data['registrado_en'] <= ahora + TOLERANCIA_FUTURO:
                validos.append(punto.validated_data)
            else:
                rechazados += 1

        # 2) Ligar cada punto a SU jornada (activa o ya cerrada); fuera de jornada → rechazo
        jornadas = _jornadas_del_lote(tecnico, validos)
        nuevas = []
        for p in validos:
            jornada = _jornada_de(p['registrado_en'], jornadas)
            if jornada is None:
                rechazados += 1
                continue
            nuevas.append(Ubicacion(
                tecnico=tecnico,
                jornada=jornada,
                punto=Point(p['lng'], p['lat'], srid=4326),  # Point(x=lng, y=lat)
                precision_m=p.get('precision_m'),
                velocidad=p.get('velocidad'),
                bateria=p.get('bateria'),
                registrado_en=p['registrado_en'],
            ))

        # 3) Guardar. El "último estado" (mapa en vivo) solo se mueve con puntos de la jornada
        #    ACTIVA: un punto atrasado de una jornada cerrada no debe mostrar al técnico en campo.
        if nuevas:
            de_activa = [u for u in nuevas if u.jornada.estado == Jornada.Estado.ACTIVA]
            with transaction.atomic():
                Ubicacion.objects.bulk_create(nuevas)
                if de_activa:
                    _actualizar_ultimo_estado(tecnico, de_activa)

        respuesta = RespuestaUbicacionesSerializer({'recibidos': len(nuevas), 'rechazados': rechazados})
        return Response(respuesta.data)


class MapaEnVivoView(APIView):
    """
    GET /api/v1/mapa-en-vivo — todo el personal activo. Los que están en jornada vienen con su
    última posición; los que no, como "fuera_jornada" y SIN ubicación (privacidad).
    """

    permission_classes = [EsAdmin]

    def get(self, request):
        tecnicos = con_jornada(Tecnico.objects.filter(activo=True)).order_by('nombre')
        datos = MapaEnVivoSerializer({'actualizado_en': timezone.now(), 'tecnicos': tecnicos})
        return Response(datos.data)


class RecorridoView(APIView):
    """GET /api/v1/tecnicos/{id}/recorrido?fecha=YYYY-MM-DD (por defecto, hoy en La Paz)."""

    permission_classes = [EsAdmin]

    def get(self, request, pk):
        tecnico = get_object_or_404(Tecnico, pk=pk)
        texto = request.query_params.get('fecha')
        if texto:
            try:
                fecha = date.fromisoformat(texto)
            except ValueError:
                raise ValidationError({'fecha': 'Usa el formato AAAA-MM-DD.'})
        else:
            fecha = timezone.localdate()
        return Response(recorrido_del_dia(tecnico, fecha))


class DiasConJornadaView(APIView):
    """
    GET /api/v1/tecnicos/{id}/dias?mes=YYYY-MM (por defecto, el mes actual en La Paz).
    Días del mes con jornada (fecha de la entrada, hora de La Paz) y cuántas ubicaciones tienen,
    para marcar el calendario del recorrido.
    """

    permission_classes = [EsAdmin]

    def get(self, request, pk):
        tecnico = get_object_or_404(Tecnico, pk=pk)
        texto = request.query_params.get('mes')
        try:
            primero = date.fromisoformat(f'{texto}-01') if texto else timezone.localdate().replace(day=1)
        except ValueError:
            raise ValidationError({'mes': 'Usa el formato AAAA-MM.'})
        siguiente = (primero + timedelta(days=32)).replace(day=1)
        filas = (Jornada.objects.filter(tecnico=tecnico)
                 .annotate(dia=TruncDate('inicio', tzinfo=timezone.get_current_timezone()))
                 .filter(dia__gte=primero, dia__lt=siguiente)
                 .values('dia')
                 .annotate(ubicaciones=Count('ubicaciones'))
                 .order_by('dia'))
        return Response({
            'mes': primero.strftime('%Y-%m'),
            'dias': [{'fecha': f['dia'], 'ubicaciones': f['ubicaciones']} for f in filas],
        })
