"""API de grabaciones de llamadas (ver docs/contrato-api.md)."""
import ipaddress
import unicodedata
from datetime import date, datetime, time, timedelta

from django.db import IntegrityError, transaction
from django.db.models import Count, Q
from django.http import FileResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers, status
from rest_framework.exceptions import ValidationError
from rest_framework.parsers import MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from usuarios.models import Tecnico
from usuarios.permisos import EsAdmin, EsTecnico

from . import almacen
from .models import AccesoGrabacion, Grabacion
from .servicios import jornada_de

MAX_BYTES = 80 * 1024 * 1024   # ~2,5 h a 64 kbps
MAX_DIAS = 31
POR_PAGINA = 50


def _desde_ms(valor):
    return datetime.fromtimestamp(valor / 1000, tz=timezone.get_current_timezone())


class SubidaSerializer(serializers.Serializer):
    archivo = serializers.FileField()
    sha256 = serializers.RegexField(r'^[0-9a-fA-F]{64}$')
    canal = serializers.ChoiceField(choices=Grabacion.Canal.values)
    inicio = serializers.IntegerField(min_value=0)   # ms desde 1970 (reloj del celular)
    fin = serializers.IntegerField(min_value=0)
    direccion = serializers.CharField(required=False, allow_blank=True, max_length=20, default='')
    numero = serializers.CharField(required=False, allow_blank=True, max_length=40, default='')
    duracion_llamada_s = serializers.IntegerField(required=False, allow_null=True, min_value=0)
    fuente = serializers.CharField(required=False, allow_blank=True, max_length=40, default='')
    equipo = serializers.CharField(required=False, allow_blank=True, max_length=120, default='')
    equipo_id = serializers.CharField(required=False, allow_blank=True, max_length=64, default='')

    def validate(self, d):
        if d['fin'] < d['inicio']:
            raise ValidationError({'fin': 'Termina antes de empezar.'})
        if d['archivo'].size > MAX_BYTES:
            raise ValidationError({'archivo': 'La grabación es demasiado grande.'})
        d['direccion'] = d['direccion'] if d['direccion'] in ('entrante', 'saliente') else ''
        return d


def _respuesta_subida(g, creada):
    return Response({'id': g.pk, 'sha256': g.sha256, 'duplicada': not creada},
                    status=status.HTTP_201_CREATED if creada else status.HTTP_200_OK)


class MisGrabacionesView(APIView):
    """
    POST /mi/grabaciones (multipart) — el celular sube una grabación. El servidor recalcula la huella
    SHA-256: si coincide responde {id, sha256} y RECIÉN ENTONCES el celular borra su copia.
    Reintentos: misma persona + misma huella → 200 con la misma grabación (sin duplicar).
    """

    permission_classes = [EsTecnico]
    parser_classes = [MultiPartParser]

    def post(self, request):
        datos = SubidaSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        d = datos.validated_data
        tecnico = request.user
        sha = d['sha256'].lower()

        previa = Grabacion.objects.filter(tecnico=tecnico, sha256=sha).first()
        if previa:
            return _respuesta_subida(previa, creada=False)

        inicio, fin = _desde_ms(d['inicio']), _desde_ms(d['fin'])
        jornada = jornada_de(tecnico, inicio, fin)
        if jornada is None:
            # Solo se graba en jornada: el celular la borra (no debía existir)
            return Response({'error': 'La llamada no fue durante una jornada.', 'codigo': 'FUERA_DE_JORNADA'},
                            status=status.HTTP_422_UNPROCESSABLE_ENTITY)
        try:
            relativa, tamano = almacen.guardar(d['archivo'], sha, tecnico.pk, inicio)
        except almacen.HuellaNoCoincide:
            return Response({'error': 'El archivo llegó incompleto o dañado.', 'codigo': 'HUELLA_NO_COINCIDE'},
                            status=status.HTTP_400_BAD_REQUEST)
        try:
            with transaction.atomic():
                g = Grabacion.objects.create(
                    tecnico=tecnico, jornada=jornada, canal=d['canal'], direccion=d['direccion'],
                    numero=d['numero'].strip(), inicio=inicio, fin=fin,
                    duracion_s=int((fin - inicio).total_seconds()), duracion_llamada_s=d.get('duracion_llamada_s'),
                    tamano=tamano, sha256=sha, equipo=d['equipo'], equipo_id=d['equipo_id'], fuente=d['fuente'],
                    archivo=relativa,
                )
        except IntegrityError:
            # Dos subidas iguales a la vez: gana la primera (el archivo es el mismo)
            return _respuesta_subida(Grabacion.objects.get(tecnico=tecnico, sha256=sha), creada=False)
        return _respuesta_subida(g, creada=True)


# ---------- Panel ----------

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
    if (hasta - desde).days >= MAX_DIAS:
        raise ValidationError({'desde': f'Máximo {MAX_DIAS} días.'})
    zona = timezone.get_current_timezone()
    return (desde, hasta, datetime.combine(desde, time.min, zona),
            datetime.combine(hasta + timedelta(days=1), time.min, zona))


def _sin_tildes(texto):
    return ''.join(c for c in unicodedata.normalize('NFD', texto) if not unicodedata.combining(c)).lower()


def puede_escuchar(admin):
    return bool(getattr(admin, 'puede_escuchar_grabaciones', False))


def _grabacion(g):
    return {
        'id': g.id,
        'tecnico': {'id': g.tecnico_id, 'nombre': g.tecnico.nombre, 'cargo': g.tecnico.cargo},
        'canal': g.canal, 'direccion': g.direccion or None, 'numero': g.numero or None,
        'inicio': g.inicio, 'fin': g.fin, 'duracion_s': g.duracion_s, 'duracion_llamada_s': g.duracion_llamada_s,
        'estado': g.estado, 'tamano': g.tamano, 'equipo': g.equipo or None, 'fuente': g.fuente or None,
        'recibida_en': g.recibida_en, 'accesos': g.n_accesos,
    }


class GrabacionesView(APIView):
    """GET /grabaciones?desde=&hasta=&buscar=&tecnico=&canal=&pagina= — lista (los datos; escuchar pide permiso)."""

    permission_classes = [EsAdmin]

    def get(self, request):
        desde, hasta, ini, fin = _rango(request)
        q = Grabacion.objects.filter(inicio__gte=ini, inicio__lt=fin).select_related('tecnico')
        if request.query_params.get('tecnico'):
            try:
                q = q.filter(tecnico_id=int(request.query_params['tecnico']))
            except ValueError:
                raise ValidationError({'tecnico': 'Debe ser un número.'})
        if request.query_params.get('canal'):
            q = q.filter(canal=request.query_params['canal'])
        # Buscar por persona (nombre, usuario, código) o por el número de la llamada
        palabras = [_sin_tildes(x) for x in request.query_params.get('buscar', '').split()[:5]]
        if palabras:
            # Sin tildes ni mayúsculas ("jose" encuentra a "José"); el personal son unas decenas
            personas = [(t.id, _sin_tildes(f'{t.nombre} {t.usuario} {t.codigo or ""}'))
                        for t in Tecnico.objects.only('id', 'nombre', 'usuario', 'codigo')]
            for palabra in palabras:
                filtro = Q(tecnico_id__in=[i for i, texto in personas if palabra in texto])
                digitos = ''.join(c for c in palabra if c.isdigit())
                if len(digitos) >= 3:
                    filtro |= Q(numero__contains=digitos)
                q = q.filter(filtro)
        total = q.count()
        try:
            pagina = max(1, int(request.query_params.get('pagina', 1)))
        except ValueError:
            pagina = 1
        filas = (q.annotate(n_accesos=Count('accesos')).order_by('-inicio')
                 [(pagina - 1) * POR_PAGINA:pagina * POR_PAGINA])
        return Response({
            'desde': desde, 'hasta': hasta, 'total': total, 'pagina': pagina, 'por_pagina': POR_PAGINA,
            'puede_escuchar': puede_escuchar(request.user),
            'grabaciones': [_grabacion(g) for g in filas],
        })


def _ip(request):
    valor = (request.META.get('HTTP_X_FORWARDED_FOR', '').split(',')[0].strip()
             or request.META.get('REMOTE_ADDR', ''))
    try:
        return str(ipaddress.ip_address(valor))
    except ValueError:
        return None


class GrabacionAudioView(APIView):
    """
    GET /grabaciones/{id}/audio[?descargar=1&original=1] — el audio (con el volumen normalizado si ya
    está listo). Requiere el permiso "Puede escuchar grabaciones" y queda registrado.
    """

    permission_classes = [EsAdmin]

    def get(self, request, pk):
        if not puede_escuchar(request.user):
            return Response({'error': 'No tienes permiso para escuchar grabaciones.', 'codigo': 'SIN_PERMISO'},
                            status=status.HTTP_403_FORBIDDEN)
        g = get_object_or_404(Grabacion.objects.select_related('tecnico'), pk=pk)
        if g.estado == Grabacion.Estado.BORRADA:
            return Response({'error': 'El audio se borró al cumplirse el tiempo de retención.', 'codigo': 'BORRADA'},
                            status=status.HTTP_410_GONE)
        original = request.query_params.get('original') == '1'
        relativa = g.archivo_procesado if (g.archivo_procesado and not original) else g.archivo
        archivo = almacen.ruta(relativa)
        if not archivo.exists():
            return Response({'error': 'No se encontró el archivo de audio.', 'codigo': 'SIN_ARCHIVO'},
                            status=status.HTTP_404_NOT_FOUND)
        descargar = request.query_params.get('descargar') == '1'
        AccesoGrabacion.objects.create(
            grabacion=g, administrador=request.user, ip=_ip(request),
            accion=AccesoGrabacion.Accion.DESCARGAR if descargar else AccesoGrabacion.Accion.ESCUCHAR,
        )
        nombre = f'llamada_{timezone.localtime(g.inicio):%Y%m%d_%H%M}_t{g.tecnico_id}.m4a'
        r = FileResponse(open(archivo, 'rb'), content_type='audio/mp4', as_attachment=descargar, filename=nombre)
        r['Cache-Control'] = 'no-store'
        return r


class GrabacionAccesosView(APIView):
    """GET /grabaciones/{id}/accesos — quién la escuchó o descargó y cuándo."""

    permission_classes = [EsAdmin]

    def get(self, request, pk):
        g = get_object_or_404(Grabacion, pk=pk)
        return Response({'accesos': [
            {'accion': a.accion, 'por': a.administrador.nombre if a.administrador else None, 'en': a.en, 'ip': a.ip}
            for a in g.accesos.select_related('administrador')[:200]
        ]})
