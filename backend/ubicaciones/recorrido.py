"""
Recorrido del día de una persona: puntos, paradas, pausas y resumen (para el panel).

Las paradas se calculan al consultar (no se guardan): un día tiene a lo sumo unos miles de
puntos y el cálculo es inmediato. Algoritmo de "puntos de estadía": un grupo de puntos seguidos
que no se alejan más de RADIO_PARADA_M del primero durante al menos MIN_PARADA es una parada.
"""
import math
from dataclasses import dataclass
from datetime import datetime, time, timedelta

from django.utils import timezone

from core.fechas import hoy_a_las
from jornadas.models import Jornada

from .models import Ubicacion

RADIO_PARADA_M = 100  # dentro de un edificio el GPS "salta" 30–60 m
MIN_PARADA = timedelta(minutes=5)
# Un hueco sin puntos más largo que esto corta el trayecto (GPS apagado, sin captura, almuerzo):
# no se dibuja una línea recta ni se suma distancia a través del hueco.
MAX_HUECO = timedelta(minutes=20)
# Puntos con peor precisión se ignoran (recorrido, paradas, Revisión y mapa en vivo). Con GPS el
# celular da 5–25 m; las ubicaciones estimadas por WiFi/antenas dan 50–400 m y vienen con velocidad 0
# (en producción, 14/12/2026: con 100 m todavía pasaban puntos de 74–100 m corridos cientos de metros).
MAX_PRECISION_M = 50


@dataclass
class Punto:
    lat: float
    lng: float
    hora: datetime
    velocidad: float | None = None
    bateria: int | None = None


def distancia_m(a, b):
    """Distancia en metros entre dos puntos (haversine)."""
    r = 6_371_000
    f1, f2 = math.radians(a.lat), math.radians(b.lat)
    df, dl = f2 - f1, math.radians(b.lng - a.lng)
    h = math.sin(df / 2) ** 2 + math.cos(f1) * math.cos(f2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


MAX_VELOCIDAD_KMH = 180  # más rápido que esto entre dos lecturas = lectura falsa
PICO_M = 150  # se aleja y vuelve: "pico" del GPS


def limpiar(puntos):
    """
    Quita lecturas falsas del GPS (frecuentes bajo techo o junto a edificios):
    - duplicados (misma hora);
    - "picos": el punto se aleja más de PICO_M y el siguiente vuelve cerca del anterior;
    - saltos imposibles (más de MAX_VELOCIDAD_KMH desde el último punto válido).
    """
    sin_dup = [p for i, p in enumerate(puntos) if i == 0 or p.hora != puntos[i - 1].hora]
    salida = []
    for i, p in enumerate(sin_dup):
        if salida:
            prev = salida[-1]
            d = distancia_m(prev, p)
            sig = sin_dup[i + 1] if i + 1 < len(sin_dup) else None
            # (con velocidad de GPS es un viaje real que da la vuelta: no es un pico)
            if (sig is not None and (p.velocidad or 0) < QUIETO_KMH and d > PICO_M and distancia_m(p, sig) > PICO_M
                    and distancia_m(prev, sig) < PICO_M and sig.hora - prev.hora <= MAX_HUECO):
                continue
            seg = (p.hora - prev.hora).total_seconds()
            if seg > 0 and d / seg * 3.6 > MAX_VELOCIDAD_KMH:
                continue
        salida.append(p)
    return _sin_excursiones(salida)


# "Excursiones" falsas: quieto bajo techo, el GPS se va 100–200 m varias lecturas seguidas y vuelve
# (dibujaba una estrella y partía la parada en dos). Si se aleja y regresa al mismo lugar en poco
# tiempo y el GPS decía que no se movía (velocidad casi 0 o sin dato), esas lecturas son falsas.
# Un viaje real (caminando o en auto) trae velocidad, así que no se toca.
EXCURSION_M = 60
RETORNO_M = 40
EXCURSION_MAX_PUNTOS = 6
EXCURSION_MAX_TIEMPO = timedelta(minutes=15)
QUIETO_KMH = 2.5


def _quieto(p):
    return (p.velocidad or 0) < QUIETO_KMH


def _sin_excursiones(puntos):
    salida = []
    i = 0
    while i < len(puntos):
        p = puntos[i]
        base = salida[-1] if salida else None
        if base is not None and _quieto(base) and _quieto(p) and distancia_m(base, p) > EXCURSION_M:
            vuelve = None
            for k in range(i + 1, min(i + 1 + EXCURSION_MAX_PUNTOS, len(puntos))):
                q = puntos[k]
                if q.hora - base.hora > EXCURSION_MAX_TIEMPO or not _quieto(puntos[k - 1]):
                    break
                if distancia_m(base, q) <= RETORNO_M:
                    vuelve = k
                    break
            if vuelve is not None:
                i = vuelve  # se descartan las lecturas de la excursión; sigue desde la que volvió
                continue
        salida.append(p)
        i += 1
    return salida


def tramos(puntos):
    """Divide los puntos en tramos continuos (se corta en los huecos largos)."""
    salida, actual = [], []
    for p in puntos:
        if actual and p.hora - actual[-1].hora > MAX_HUECO:
            salida.append(actual)
            actual = []
        actual.append(p)
    if actual:
        salida.append(actual)
    return salida


def calcular_paradas(puntos):
    """Paradas dentro de cada tramo continuo. Devuelve dicts con lat/lng (centro), inicio, fin, duracion_min."""
    paradas = []
    for tramo in tramos(puntos):
        i = 0
        while i < len(tramo):
            j = i
            while j + 1 < len(tramo) and distancia_m(tramo[i], tramo[j + 1]) <= RADIO_PARADA_M:
                j += 1
            if tramo[j].hora - tramo[i].hora >= MIN_PARADA:
                grupo = tramo[i:j + 1]
                paradas.append({
                    'lat': sum(p.lat for p in grupo) / len(grupo),
                    'lng': sum(p.lng for p in grupo) / len(grupo),
                    'inicio': tramo[i].hora,
                    'fin': tramo[j].hora,
                    'duracion_min': round((tramo[j].hora - tramo[i].hora).total_seconds() / 60),
                })
                i = j + 1
            else:
                i += 1
    return paradas


def distancia_total_m(puntos, paradas=()):
    """
    Metros recorridos. No suma a través de huecos largos ni DENTRO de una parada (quieto, el GPS
    "salta" decenas de metros entre lecturas y eso inflaría la distancia).
    """
    def en_parada(a, b):
        return any(p['inicio'] <= a.hora and b.hora <= p['fin'] for p in paradas)

    return sum(distancia_m(a, b) for tramo in tramos(puntos) for a, b in zip(tramo, tramo[1:]) if not en_parada(a, b))


def recorrido_del_dia(tecnico, fecha, ahora=None):
    """Todo lo que muestra el panel para `tecnico` el día `fecha` (date, hora de La Paz)."""
    ahora = ahora or timezone.now()
    mediodia = timezone.make_aware(datetime.combine(fecha, time(12, 0)))
    desde = hoy_a_las(mediodia, time(0, 0))
    hasta = desde + timedelta(days=1)

    jornadas = list(Jornada.objects.filter(tecnico=tecnico, inicio__gte=desde, inicio__lt=hasta).order_by('inicio'))
    filas = (Ubicacion.objects.filter(jornada__in=jornadas)
             .exclude(precision_m__gt=MAX_PRECISION_M)
             .order_by('registrado_en')
             .values_list('punto', 'registrado_en', 'velocidad', 'bateria'))
    puntos = limpiar([Punto(lat=p.y, lng=p.x, hora=t, velocidad=v, bateria=b) for p, t, v, b in filas])
    paradas = calcular_paradas(puntos)
    from lugares.servicios import anotar_paradas_del_dia  # (evita la importación circular)
    paradas = anotar_paradas_del_dia(tecnico.id, paradas)

    # Tiempo en jornada (el almuerzo marcado en Odoo queda entre dos jornadas: no cuenta) y en paradas
    en_jornada = timedelta(0)
    for j in jornadas:
        fin = min(j.fin or ahora, ahora)
        if fin > j.inicio:
            en_jornada += fin - j.inicio
    en_paradas = sum((p['fin'] - p['inicio'] for p in paradas), timedelta(0))

    return {
        'fecha': fecha,
        'jornadas': [{'id': j.id, 'inicio': j.inicio, 'fin': j.fin, 'estado': j.estado,
                      'cierre_automatico': j.cierre_automatico} for j in jornadas],
        'resumen': {
            'en_jornada_min': round(en_jornada.total_seconds() / 60),
            'en_paradas_min': round(en_paradas.total_seconds() / 60),
            'paradas': len(paradas),
            'distancia_km': round(distancia_total_m(puntos, paradas) / 1000, 2),
            'puntos': len(puntos),
        },
        'puntos': [{'lat': round(p.lat, 6), 'lng': round(p.lng, 6), 'hora': p.hora, 'velocidad': p.velocidad,
                    'bateria': p.bateria} for p in puntos],
        'paradas': paradas,
        'pausas': [],  # ya no hay franjas fijas (el panel reconoce el almuerzo entre jornadas)
    }
