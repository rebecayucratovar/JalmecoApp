"""
Sacar coordenadas de lo que hay en Odoo o de lo que pega el admin: "-16.5, -68.1", enlaces de
Google Maps con coordenadas, y enlaces cortos (maps.app.goo.gl / goo.gl/maps), que hay que abrir.
"""
import math
import re

import requests

# Bolivia (con margen): coordenadas fuera de esto son un error de carga
BOLIVIA = (-23.0, -9.5, -70.0, -57.3)

# Para clasificar por ciudad (todas las sucursales y capitales); radio en km
CIUDADES = [
    ('La Paz', -16.500, -68.130, 18), ('El Alto', -16.505, -68.190, 12),
    ('Cochabamba', -17.390, -66.160, 25), ('Santa Cruz', -17.785, -63.180, 30),
    ('Oruro', -17.965, -67.110, 15), ('Sucre', -19.035, -65.260, 15), ('Potosí', -19.585, -65.755, 15),
    ('Tarija', -21.535, -64.730, 15), ('Trinidad', -14.835, -64.905, 15), ('Cobija', -11.030, -68.760, 15),
]

_ENLACE_CORTO = re.compile(r'https?://(maps\.app\.goo\.gl|goo\.gl/maps)/\S+', re.I)
_PATRONES = [
    re.compile(r'!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)'),  # el lugar marcado (más exacto que el centro del mapa)
    re.compile(r'[?&](?:q|query|ll|destination|center)=(-?\d+\.\d+)(?:,|%2C)\s*(-?\d+\.\d+)', re.I),
    re.compile(r'/search/(-?\d+\.\d+),\+?(-?\d+\.\d+)'),
    re.compile(r'@(-?\d+\.\d+),(-?\d+\.\d+)'),
    re.compile(r'(-?\d{1,2}\.\d+)\s*[,;]\s*(-?\d{1,3}\.\d+)'),  # pegadas: \"-16.5105, -68.1255\"
]


def en_bolivia(lat, lng):
    return BOLIVIA[0] <= lat <= BOLIVIA[1] and BOLIVIA[2] <= lng <= BOLIVIA[3]


def coordenadas_de_texto(texto):
    """(lat, lng) o None."""
    texto = (texto or '').strip()
    for patron in _PATRONES:
        m = patron.search(texto)
        if m:
            lat, lng = float(m.group(1)), float(m.group(2))
            if en_bolivia(lat, lng):
                return lat, lng
    return None


def enlace_corto(texto):
    m = _ENLACE_CORTO.search(texto or '')
    return m.group(0) if m else None


class NoSePudo(Exception):
    def __init__(self, mensaje, reintentar=True):
        super().__init__(mensaje)
        self.reintentar = reintentar


def resolver_enlace_corto(url, sesion=None, timeout=10):
    """Abre el enlace corto (sigue las redirecciones) y busca las coordenadas en la dirección final."""
    sesion = sesion or requests
    try:
        r = sesion.get(url, allow_redirects=True, timeout=timeout,
                       headers={'User-Agent': 'Mozilla/5.0 (compatible; JalmecoGPS/1.0)'})
    except requests.RequestException as e:
        raise NoSePudo(f'No se pudo abrir el enlace: {e.__class__.__name__}')
    if r.status_code == 429:
        raise NoSePudo('Google pidió esperar (429).')
    for intento in [r.url, *(h.headers.get('Location', '') for h in r.history), r.text[:200_000]]:
        c = coordenadas_de_texto(intento)
        if c:
            return c
    raise NoSePudo('El enlace no tiene coordenadas.', reintentar=False)


def distancia_m(lat1, lng1, lat2, lng2):
    r = 6_371_000
    f1, f2 = math.radians(lat1), math.radians(lat2)
    df, dl = f2 - f1, math.radians(lng2 - lng1)
    h = math.sin(df / 2) ** 2 + math.cos(f1) * math.cos(f2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def ciudad_de(lat, lng, texto=''):
    """La ciudad por las coordenadas (si cae cerca de una conocida) o el texto de Odoo."""
    if lat is not None and lng is not None:
        cerca = min(CIUDADES, key=lambda c: distancia_m(lat, lng, c[1], c[2]))
        if distancia_m(lat, lng, cerca[1], cerca[2]) <= cerca[3] * 1000:
            return 'La Paz' if cerca[0] == 'El Alto' else cerca[0]
    texto = (texto or '').strip()
    equivalentes = {'murillo': 'La Paz', 'el alto': 'La Paz',
                    'andrés ibáñez': 'Santa Cruz', 'andres ibanez': 'Santa Cruz', 'scz': 'Santa Cruz',
                    'cbba': 'Cochabamba', 'lpz': 'La Paz'}
    return equivalentes.get(texto.lower(), texto.title() if texto.islower() or texto.isupper() else texto)
