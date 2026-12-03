"""API de lugares autorizados y de la pantalla Revisión (ver docs/contrato-api.md)."""
from datetime import date, timedelta

from django.contrib.gis.geos import Point
from django.db.models import Count, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers, status
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from odoo_sync.cliente import ClienteOdoo, ErrorOdoo
from odoo_sync.models import SincronizacionOdoo
from usuarios.models import Tecnico
from usuarios.permisos import EsAdmin

from . import odoo as odoo_lugares
from .models import Lugar, ParadaRevisada
from .servicios import lugares_ubicados, minimo_revision, paradas_fuera
from .ubicar import NoSePudo, ciudad_de, coordenadas_de_texto, en_bolivia, enlace_corto, resolver_enlace_corto

MAX_DIAS_REVISION = 31


class LugarSerializer(serializers.ModelSerializer):
    lat = serializers.FloatField(allow_null=True, required=False, min_value=-90, max_value=90)
    lng = serializers.FloatField(allow_null=True, required=False, min_value=-180, max_value=180)
    # Para ubicarlo pegando "lat, lng" o un enlace de Google Maps (también los cortos)
    enlace = serializers.CharField(write_only=True, required=False, allow_blank=True, max_length=2000)
    origen = serializers.SerializerMethodField()

    class Meta:
        model = Lugar
        fields = ['id', 'nombre', 'tipo', 'ciudad', 'direccion', 'lat', 'lng', 'radio_m', 'activo', 'ubicacion',
                  'enlace_mapa', 'enlace', 'origen', 'odoo_partner_id', 'actualizado_en']
        read_only_fields = ['ubicacion', 'enlace_mapa', 'odoo_partner_id', 'actualizado_en']
        extra_kwargs = {'radio_m': {'min_value': 30, 'max_value': 2000}}

    def get_origen(self, lugar):
        return 'odoo' if lugar.odoo_partner_id else 'manual'

    def to_representation(self, lugar):
        datos = super().to_representation(lugar)
        datos['lat'], datos['lng'] = (round(lugar.lat, 6), round(lugar.lng, 6)) if lugar.punto else (None, None)
        return datos

    def validate(self, datos):
        enlace = datos.pop('enlace', None)
        if enlace:
            coords = coordenadas_de_texto(enlace)
            if not coords and enlace_corto(enlace):
                try:
                    coords = resolver_enlace_corto(enlace_corto(enlace))
                except NoSePudo as e:
                    raise ValidationError({'enlace': f'{e} Prueba copiando las coordenadas desde Google Maps.'})
            if not coords:
                raise ValidationError({'enlace': 'No encontré coordenadas de Bolivia. Pega "lat, lng" o un enlace de Google Maps.'})
            datos['lat'], datos['lng'] = coords
        if 'lat' in datos or 'lng' in datos:
            lat, lng = datos.get('lat'), datos.get('lng')
            if (lat is None) != (lng is None):
                raise ValidationError({'lat': 'Faltan latitud o longitud.'})
            if lat is not None and not en_bolivia(lat, lng):
                raise ValidationError({'lat': 'Esas coordenadas no están en Bolivia.'})
        return datos

    def _aplicar_punto(self, lugar, datos):
        if 'lat' not in datos:
            return
        lat, lng = datos.pop('lat'), datos.pop('lng', None)
        if lat is None:
            lugar.punto, lugar.ubicacion = None, Lugar.Ubicacion.SIN_DATOS
        else:
            lugar.punto, lugar.ubicacion = Point(lng, lat, srid=4326), Lugar.Ubicacion.OK
            if not datos.get('ciudad') and not lugar.ciudad:
                lugar.ciudad = ciudad_de(lat, lng)

    def create(self, datos):
        lugar = Lugar()
        self._aplicar_punto(lugar, datos)
        for k, v in datos.items():
            setattr(lugar, k, v)
        lugar.save()
        return lugar

    def update(self, lugar, datos):
        self._aplicar_punto(lugar, datos)
        return super().update(lugar, datos)


class LugaresView(APIView):
    """GET /lugares — todos (son pocos cientos), con conteos. POST /lugares — uno nuevo (a mano)."""

    permission_classes = [EsAdmin]

    def get(self, request):
        lugares = Lugar.objects.all()
        conteo = Lugar.objects.aggregate(
            total=Count('id'),
            activos=Count('id', filter=Q(activo=True)),
            ubicados=Count('id', filter=Q(activo=True, ubicacion=Lugar.Ubicacion.OK)),
            por_ubicar=Count('id', filter=Q(activo=True, ubicacion=Lugar.Ubicacion.PENDIENTE)),
            sin_ubicacion=Count('id', filter=Q(activo=True, ubicacion=Lugar.Ubicacion.SIN_DATOS)),
        )
        return Response({'conteo': conteo, 'lugares': LugarSerializer(lugares, many=True).data})

    def post(self, request):
        datos = LugarSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        return Response(LugarSerializer(datos.save()).data, status=status.HTTP_201_CREATED)


class LugarView(APIView):
    """PATCH /lugares/{id} · DELETE /lugares/{id} (los de Odoo no se borran: se desactivan)."""

    permission_classes = [EsAdmin]

    def patch(self, request, pk):
        lugar = get_object_or_404(Lugar, pk=pk)
        datos = LugarSerializer(lugar, data=request.data, partial=True)
        datos.is_valid(raise_exception=True)
        return Response(LugarSerializer(datos.save()).data)

    def delete(self, request, pk):
        lugar = get_object_or_404(Lugar, pk=pk)
        if lugar.odoo_partner_id:
            return Response({'error': 'Viene de Odoo: se volvería a importar. Desactívalo en vez de borrarlo.',
                             'codigo': 'LUGAR_DE_ODOO'}, status=status.HTTP_400_BAD_REQUEST)
        lugar.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class ImportarLugaresView(APIView):
    """POST /lugares/importar-odoo — trae ya los clientes de Odoo (solo lectura)."""

    permission_classes = [EsAdmin]

    def post(self, request):
        try:
            resumen = odoo_lugares.importar_clientes(ClienteOdoo(timeout=60))
        except ErrorOdoo as e:
            SincronizacionOdoo.registrar(SincronizacionOdoo.Tipo.LUGARES, error=e)
            return Response({'error': str(e), 'codigo': 'ODOO_ERROR'}, status=status.HTTP_502_BAD_GATEWAY)
        SincronizacionOdoo.registrar(SincronizacionOdoo.Tipo.LUGARES, registros=resumen['creados'])
        return Response(resumen)


# ---------- Revisión ----------

def _rango(request):
    hoy = timezone.localdate()
    try:
        hasta = date.fromisoformat(request.query_params['hasta']) if request.query_params.get('hasta') else hoy
        desde = (date.fromisoformat(request.query_params['desde']) if request.query_params.get('desde')
                 else hasta - timedelta(days=6))
    except ValueError:
        raise ValidationError({'desde': 'Usa el formato AAAA-MM-DD.'})
    if desde > hasta:
        raise ValidationError({'desde': '"desde" es posterior a "hasta".'})
    if (hasta - desde).days >= MAX_DIAS_REVISION:
        raise ValidationError({'desde': f'Máximo {MAX_DIAS_REVISION} días.'})
    return desde, hasta


def _parada(p):
    return {k: p[k] for k in ('fecha', 'inicio', 'fin', 'duracion_min', 'cercano', 'justificada')} | {
        'lat': round(p['lat'], 6), 'lng': round(p['lng'], 6)}


class RevisionView(APIView):
    """GET /revision?desde=&hasta= — quién paró fuera de los lugares autorizados (ranking)."""

    permission_classes = [EsAdmin]

    def get(self, request):
        desde, hasta = _rango(request)
        minimo = minimo_revision()
        fuera = paradas_fuera(desde, hasta, minimo_min=minimo)
        base = {'desde': desde, 'hasta': hasta, 'minimo_min': minimo, 'lugares_ubicados': len(lugares_ubicados())}
        if fuera is None:
            return Response(base | {'ranking': []})
        tecnicos = {t.id: t for t in Tecnico.objects.filter(id__in=fuera)}
        ranking = []
        for tecnico_id, paradas in fuera.items():
            t = tecnicos[tecnico_id]
            pendientes = [p for p in paradas if not p['justificada']]
            ranking.append({
                'tecnico': {'id': t.id, 'nombre': t.nombre, 'cargo': t.cargo, 'codigo': t.codigo, 'activo': t.activo},
                'paradas': len(paradas),
                'minutos': sum(p['duracion_min'] for p in paradas),
                'pendientes': len(pendientes),
                'minutos_pendientes': sum(p['duracion_min'] for p in pendientes),
            })
        ranking.sort(key=lambda r: (-r['minutos_pendientes'], -r['minutos'], r['tecnico']['nombre']))
        return Response(base | {'ranking': ranking})


class RevisionTecnicoView(APIView):
    """GET /revision/tecnicos/{id}?desde=&hasta= — sus paradas fuera de lugar (con lo más cercano)."""

    permission_classes = [EsAdmin]

    def get(self, request, pk):
        tecnico = get_object_or_404(Tecnico, pk=pk)
        desde, hasta = _rango(request)
        minimo = minimo_revision()
        fuera = paradas_fuera(desde, hasta, tecnico_ids=[tecnico.id], minimo_min=minimo)
        return Response({
            'desde': desde, 'hasta': hasta, 'minimo_min': minimo,
            'tecnico': {'id': tecnico.id, 'nombre': tecnico.nombre, 'cargo': tecnico.cargo},
            'paradas': [_parada(p) for p in (fuera or {}).get(tecnico.id, [])],
        })


class JustificarSerializer(serializers.Serializer):
    tecnico = serializers.PrimaryKeyRelatedField(queryset=Tecnico.objects.all())
    inicio = serializers.DateTimeField()
    fin = serializers.DateTimeField()
    lat = serializers.FloatField(min_value=-90, max_value=90)
    lng = serializers.FloatField(min_value=-180, max_value=180)
    nota = serializers.CharField(required=False, allow_blank=True, max_length=300)


class JustificarView(APIView):
    """POST /revision/justificar — marca una parada fuera de lugar como justificada."""

    permission_classes = [EsAdmin]

    def post(self, request):
        datos = JustificarSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        d = datos.validated_data
        if d['fin'] < d['inicio']:
            raise ValidationError({'fin': 'Termina antes de empezar.'})
        r, _ = ParadaRevisada.objects.update_or_create(
            tecnico=d['tecnico'], inicio=d['inicio'],
            defaults={'fin': d['fin'], 'punto': Point(d['lng'], d['lat'], srid=4326), 'nota': d.get('nota', ''),
                      'revisada_por': request.user, 'revisada_en': timezone.now()},
        )
        return Response({'id': r.id, 'nota': r.nota, 'por': request.user.nombre, 'en': r.revisada_en},
                        status=status.HTTP_201_CREATED)


class JustificacionView(APIView):
    """DELETE /revision/justificaciones/{id} — deshacer."""

    permission_classes = [EsAdmin]

    def delete(self, request, pk):
        get_object_or_404(ParadaRevisada, pk=pk).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
