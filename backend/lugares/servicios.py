"""
Paradas y lugares autorizados: en qué lugar cayó cada parada, revisión semanal y alerta en vivo.

Las paradas no se guardan (se calculan al consultar, ver ubicaciones/recorrido.py). Una parada
"fuera de lugar" es la que no cae dentro del radio de ningún lugar activo ya ubicado.
"""
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime, time, timedelta

from django.db.models.expressions import RawSQL
from django.db.models.functions import TruncDate
from django.utils import timezone

from alertas.models import Alerta
from core.models import Configuracion
from jornadas.models import Jornada
from ubicaciones.models import Ubicacion
from ubicaciones.recorrido import MAX_PRECISION_M, Punto, calcular_paradas, limpiar

from .models import Lugar, ParadaRevisada
from .ubicar import distancia_m

# Las paradas que se revisan: al menos estos minutos (si la alerta está apagada, se usa este)
MIN_REVISION_POR_DEFECTO = 20
# lat/lng directo de PostGIS: crear un objeto geométrico por punto es lo más lento (~70 % del tiempo)
LAT = RawSQL('ST_Y("ubicacion"."punto"::geometry)', [])
LNG = RawSQL('ST_X("ubicacion"."punto"::geometry)', [])

CERCANO_MAX_M = 3000  # "lo más cercano: X a 600 m" (más lejos no ayuda)
TOLERANCIA_JUSTIFICADA = timedelta(minutes=5)  # la parada se recalcula: su inicio puede moverse un poco


@dataclass(frozen=True)
class LugarCorto:
    id: int
    nombre: str
    tipo: str
    lat: float
    lng: float
    radio_m: int


def lugares_ubicados():
    return [LugarCorto(l.id, l.nombre, l.tipo, l.punto.y, l.punto.x, l.radio_m)
            for l in Lugar.objects.filter(activo=True, ubicacion=Lugar.Ubicacion.OK, punto__isnull=False)]


def lugar_de(lat, lng, lugares):
    """(lugar donde cae o None, lugar más cercano, distancia en m)."""
    mejor, mejor_d = None, None
    dentro, dentro_margen = None, None
    for l in lugares:
        if abs(l.lat - lat) > 0.05 or abs(l.lng - lng) > 0.05:  # ~5 km: ni se calcula
            continue
        d = distancia_m(lat, lng, l.lat, l.lng)
        if mejor_d is None or d < mejor_d:
            mejor, mejor_d = l, d
        # Dentro del radio: el que más "adentro" esté (relativo a su radio)
        if d <= l.radio_m and (dentro is None or d / l.radio_m < dentro_margen):
            dentro, dentro_margen = l, d / l.radio_m
    return dentro, mejor, mejor_d


def minimo_revision(config=None):
    config = config or Configuracion.actual()
    return config.parada_fuera_min or MIN_REVISION_POR_DEFECTO


def _justificaciones(tecnico_ids, desde, hasta):
    salida = defaultdict(list)
    for r in (ParadaRevisada.objects.filter(tecnico_id__in=tecnico_ids, inicio__gte=desde - TOLERANCIA_JUSTIFICADA,
                                            inicio__lt=hasta + TOLERANCIA_JUSTIFICADA)
              .select_related('revisada_por')):
        salida[r.tecnico_id].append(r)
    return salida


def _justificada(parada, revisadas):
    cerca = [r for r in revisadas if abs(r.inicio - parada['inicio']) <= TOLERANCIA_JUSTIFICADA]
    if not cerca:
        return None
    r = min(cerca, key=lambda r: abs(r.inicio - parada['inicio']))
    return {'id': r.id, 'nota': r.nota, 'por': r.revisada_por.nombre if r.revisada_por else None, 'en': r.revisada_en}


def anotar(parada, lugares, revisadas=()):
    """Agrega a la parada: lugar (o None), lo más cercano y si está justificada."""
    dentro, cercano, d = lugar_de(parada['lat'], parada['lng'], lugares)
    parada['lugar'] = {'id': dentro.id, 'nombre': dentro.nombre, 'tipo': dentro.tipo} if dentro else None
    parada['cercano'] = (
        {'id': cercano.id, 'nombre': cercano.nombre, 'distancia_m': round(d)}
        if cercano and not dentro and d <= CERCANO_MAX_M else None
    )
    parada['justificada'] = None if dentro else _justificada(parada, revisadas)
    return parada


def anotar_paradas_del_dia(tecnico_id, paradas):
    """Para el recorrido: lugar de cada parada. Sin lugares cargados no agrega nada (no hay con qué comparar)."""
    lugares = lugares_ubicados()
    if not paradas or not lugares:
        return paradas
    revisadas = _justificaciones([tecnico_id], paradas[0]['inicio'], paradas[-1]['inicio'])[tecnico_id]
    return [anotar(p, lugares, revisadas) for p in paradas]


def _rango(desde, hasta):
    """Fechas (date) → datetimes de La Paz [desde 00:00, hasta+1 00:00)."""
    zona = timezone.get_current_timezone()
    return (datetime.combine(desde, time(0), zona), datetime.combine(hasta + timedelta(days=1), time(0), zona))


def paradas_del_rango(desde, hasta, tecnico_ids=None):
    """
    Paradas de todos (o de `tecnico_ids`) entre dos fechas, agrupadas por persona y día, con una sola
    consulta. Devuelve {tecnico_id: [parada (con 'fecha'), …]}.
    """
    ini, fin = _rango(desde, hasta)
    filas = (Ubicacion.objects
             .filter(jornada__inicio__gte=ini, jornada__inicio__lt=fin)
             .exclude(precision_m__gt=MAX_PRECISION_M)
             .annotate(dia=TruncDate('jornada__inicio', tzinfo=timezone.get_current_timezone()), lat=LAT, lng=LNG)
             .order_by('tecnico_id', 'registrado_en')
             .values_list('tecnico_id', 'dia', 'lat', 'lng', 'registrado_en'))
    if tecnico_ids is not None:
        filas = filas.filter(tecnico_id__in=tecnico_ids)
    grupos = defaultdict(list)
    for tecnico_id, dia, lat, lng, hora in filas.iterator(chunk_size=5000):
        grupos[(tecnico_id, dia)].append(Punto(lat=lat, lng=lng, hora=hora))
    salida = defaultdict(list)
    for (tecnico_id, dia), puntos in sorted(grupos.items(), key=lambda x: (x[0][0], x[0][1])):
        for p in calcular_paradas(limpiar(puntos)):
            p['fecha'] = dia
            salida[tecnico_id].append(p)
    return salida


def paradas_fuera(desde, hasta, tecnico_ids=None, minimo_min=None):
    """{tecnico_id: [paradas fuera de lugar de al menos `minimo_min`, anotadas]}. None si no hay lugares."""
    lugares = lugares_ubicados()
    if not lugares:
        return None
    minimo = minimo_min if minimo_min is not None else minimo_revision()
    todas = paradas_del_rango(desde, hasta, tecnico_ids)
    ini, fin = _rango(desde, hasta)
    revisadas = _justificaciones(list(todas), ini, fin)
    salida = {}
    for tecnico_id, paradas in todas.items():
        fuera = [anotar(p, lugares, revisadas[tecnico_id]) for p in paradas if p['duracion_min'] >= minimo]
        fuera = [p for p in fuera if p['lugar'] is None]
        if fuera:
            salida[tecnico_id] = fuera
    return salida


# ---------- alerta en vivo (worker) ----------

def revisar_paradas_fuera(ahora=None):
    """
    Alerta "Parada fuera de lugar": quien está en jornada lleva `parada_fuera_min` minutos quieto
    donde no hay ningún lugar autorizado. Una alerta por parada. Sin lugares cargados o con el
    valor en 0 (apagada), no hace nada.
    """
    ahora = ahora or timezone.now()
    config = Configuracion.actual()
    if not config.parada_fuera_min:
        return 0
    lugares = lugares_ubicados()
    if not lugares:
        return 0
    umbral = timedelta(minutes=config.parada_fuera_min)
    creadas = 0
    jornadas = Jornada.objects.filter(estado=Jornada.Estado.ACTIVA, tecnico__activo=True).select_related('tecnico')
    for j in jornadas:
        filas = (Ubicacion.objects.filter(jornada=j, registrado_en__gte=ahora - umbral - timedelta(hours=2))
                 .exclude(precision_m__gt=MAX_PRECISION_M).order_by('registrado_en')
                 .annotate(lat=LAT, lng=LNG).values_list('lat', 'lng', 'registrado_en'))
        puntos = limpiar([Punto(lat=a, lng=b, hora=h) for a, b, h in filas])
        if not puntos or ahora - puntos[-1].hora > timedelta(minutes=10):
            continue  # sin datos recientes: eso lo cubre "Sin conexión"
        paradas = calcular_paradas(puntos)
        if not paradas:
            continue
        p = paradas[-1]
        if p['fin'] != puntos[-1].hora or p['fin'] - p['inicio'] < umbral:
            continue  # ya se fue, o todavía no cumple el tiempo
        dentro, cercano, d = lugar_de(p['lat'], p['lng'], lugares)
        if dentro:
            continue
        if Alerta.objects.filter(tecnico=j.tecnico, tipo=Alerta.Tipo.PARADA_FUERA, creada_en__gte=p['inicio']).exists():
            continue
        cerca = f' Lo más cercano: {cercano.nombre} (a {round(d)} m).' if cercano and d <= CERCANO_MAX_M else ''
        minutos = round((p['fin'] - p['inicio']).total_seconds() / 60)
        Alerta.objects.create(
            tecnico=j.tecnico, tipo=Alerta.Tipo.PARADA_FUERA, nivel=Alerta.Nivel.ADVERTENCIA, creada_en=ahora,
            mensaje=f'Quieto desde las {timezone.localtime(p["inicio"]):%H:%M} ({minutos} min) fuera de un lugar autorizado.{cerca}',
        )
        creadas += 1
    return creadas
