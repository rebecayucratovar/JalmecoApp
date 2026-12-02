"""Procesamiento (subir el volumen con FFmpeg), retención y búsqueda de la jornada de una llamada."""
import logging
import subprocess
from datetime import timedelta

from django.db.models import Q
from django.utils import timezone

from . import almacen
from .models import Grabacion

log = logging.getLogger(__name__)

MAX_INTENTOS = 3
TOLERANCIA_JORNADA = timedelta(minutes=5)

# 1. highpass: quita el zumbido grave.
# 2. dynaudnorm: sube las partes bajas (la voz del otro suele llegar más baja que la propia) sin
#    saturar las altas; m=30 permite subir hasta ×30 (≈ +30 dB) lo que llega muy bajo (p. ej. Tecno).
# 3. loudnorm: deja todo a un volumen estándar de voz (-16 LUFS) con picos ≤ -1,5 dB.
FILTRO = 'highpass=f=80,dynaudnorm=f=150:g=15:p=0.95:m=30,loudnorm=I=-16:TP=-1.5:LRA=11'


def jornada_de(tecnico, inicio, fin):
    """La jornada en la que cayó la llamada (con 5 min de tolerancia por el reloj del celular)."""
    from jornadas.models import Jornada

    return (Jornada.objects.filter(tecnico=tecnico, inicio__lte=fin + TOLERANCIA_JORNADA)
            .filter(Q(fin__isnull=True) | Q(fin__gte=inicio - TOLERANCIA_JORNADA))
            .order_by('-inicio').first())


def normalizar(origen, destino, timeout=600):
    """Copia `origen` en `destino` con el volumen normalizado (AAC mono 64 kbps). Lanza si falla."""
    tmp = destino.with_suffix('.tmp.m4a')
    cmd = ['ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', str(origen),
           '-af', FILTRO, '-ac', '1', '-ar', '44100', '-c:a', 'aac', '-b:a', '64k',
           '-movflags', '+faststart', str(tmp)]
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        if r.returncode != 0 or not tmp.exists() or tmp.stat().st_size == 0:
            raise RuntimeError((r.stderr or 'FFmpeg no generó el archivo').strip()[-500:])
        tmp.replace(destino)
    finally:
        tmp.unlink(missing_ok=True)


def procesar_pendientes(limite=10):
    """Worker (cada 1 min): sube el volumen de las grabaciones recibidas. Devuelve cuántas procesó."""
    hechas = 0
    pendientes = Grabacion.objects.filter(estado=Grabacion.Estado.RECIBIDA).order_by('recibida_en')[:limite]
    for g in pendientes:
        relativa = g.archivo[:-4] + '_norm.m4a'
        try:
            normalizar(almacen.ruta(g.archivo), almacen.ruta(relativa))
        except Exception as e:  # FFmpeg, archivo dañado, disco…
            g.intentos += 1
            g.error = str(e)[:1000]
            if g.intentos >= MAX_INTENTOS:
                g.estado = Grabacion.Estado.ERROR  # el panel reproduce el original
                log.warning('Grabación %s: no se pudo procesar (%s)', g.pk, g.error)
            g.save(update_fields=['intentos', 'error', 'estado'])
            continue
        g.archivo_procesado = relativa
        g.estado = Grabacion.Estado.LISTA
        g.procesada_en = timezone.now()
        g.error = ''
        g.save(update_fields=['archivo_procesado', 'estado', 'procesada_en', 'error'])
        hechas += 1
    return hechas


def aplicar_retencion(dias, ahora=None):
    """Worker (cada 24 h): borra los audios más viejos que `dias` (quedan los datos y la auditoría)."""
    ahora = ahora or timezone.now()
    viejas = Grabacion.objects.filter(inicio__lt=ahora - timedelta(days=dias)).exclude(estado=Grabacion.Estado.BORRADA)
    borradas = 0
    for g in viejas.iterator():
        almacen.borrar(g.archivo)
        almacen.borrar(g.archivo_procesado)
        g.estado = Grabacion.Estado.BORRADA
        g.borrada_en = ahora
        g.save(update_fields=['estado', 'borrada_en'])
        borradas += 1
    return borradas
