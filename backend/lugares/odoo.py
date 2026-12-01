"""
Clientes de Odoo → lugares (SOLO LECTURA de res.partner: search_read / fields_get).

Se traen los clientes de mantenimiento (con servicio o elevadores de mantenimiento) y de
instalación (con código de contrato de instalación), de TODAS las ciudades. Ubicación, en orden:
partner_latitude/longitude → coordenadas dentro del enlace de Google Maps → enlace corto (lo abre
el worker de a poco, `ubicar_pendientes`) → "sin ubicación" (se carga a mano en el panel).

No pisa lo que el admin corrigió a mano: si un lugar ya está ubicado, el punto no se cambia; el
radio, el tipo y "activo" son siempre del panel.
"""
import logging
import time

from django.contrib.gis.geos import Point
from django.db import transaction

from .models import Lugar
from .ubicar import NoSePudo, ciudad_de, coordenadas_de_texto, enlace_corto, resolver_enlace_corto

log = logging.getLogger(__name__)

CAMPOS_BASE = ['name', 'street', 'street2', 'city', 'partner_latitude', 'partner_longitude']
CAMPOS_OPCIONALES = ['x_studio_google_maps_1', 'x_studio_google_maps', 'x_mant_servicio', 'x_mant_cantidad',
                     'x_studio_cod_contrato_ins', 'x_studio_cod_contrato_mant']
MAX_INTENTOS = 3


def _dominio(existentes):
    condiciones = []
    if 'x_mant_servicio' in existentes:
        condiciones.append(('x_mant_servicio', '!=', False))
    if 'x_mant_cantidad' in existentes:
        condiciones.append(('x_mant_cantidad', '>', 0))
    if 'x_studio_cod_contrato_mant' in existentes:
        condiciones.append(('x_studio_cod_contrato_mant', '!=', False))
    if 'x_studio_cod_contrato_ins' in existentes:
        condiciones.append(('x_studio_cod_contrato_ins', '!=', False))
    dominio = [('active', '=', True), ('customer_rank', '>', 0)]
    if condiciones:
        dominio += ['|'] * (len(condiciones) - 1) + condiciones
    return dominio


def _tipo(c):
    mantenimiento = c.get('x_mant_servicio') or (c.get('x_mant_cantidad') or 0) > 0 or c.get('x_studio_cod_contrato_mant')
    if mantenimiento:
        return Lugar.Tipo.CLIENTE_MANTENIMIENTO
    return Lugar.Tipo.CLIENTE_INSTALACION


def _texto(v):
    return v.strip() if isinstance(v, str) else ''


def clientes_odoo(odoo):
    existentes = odoo.campos('res.partner')
    campos = CAMPOS_BASE + [c for c in CAMPOS_OPCIONALES if c in existentes]
    return odoo.buscar_leer('res.partner', _dominio(existentes), campos, orden='id')


def importar_clientes(odoo):
    """Crea o pone al día los lugares de clientes. Devuelve el resumen."""
    resumen = {'creados': 0, 'actualizados': 0, 'ubicados': 0, 'por_ubicar': 0, 'sin_ubicacion': 0}
    clientes = clientes_odoo(odoo)
    previos = {l.odoo_partner_id: l for l in Lugar.objects.filter(odoo_partner_id__isnull=False)}
    with transaction.atomic():
        for c in clientes:
            lat, lng = c.get('partner_latitude') or 0, c.get('partner_longitude') or 0
            enlace = _texto(c.get('x_studio_google_maps_1')) or _texto(c.get('x_studio_google_maps'))
            coords = coordenadas_de_texto(f'{lat}, {lng}') if lat and lng else None
            coords = coords or coordenadas_de_texto(enlace)
            direccion = ', '.join(x for x in (_texto(c.get('street')), _texto(c.get('street2'))) if x)
            lugar = previos.get(c['id'])
            nuevo = lugar is None
            if nuevo:
                lugar = Lugar(odoo_partner_id=c['id'], tipo=_tipo(c))
            lugar.nombre = _texto(c.get('name'))[:200] or f'Cliente {c["id"]}'
            lugar.direccion = direccion[:300]
            if lugar.ubicacion != Lugar.Ubicacion.OK:
                if coords:
                    lugar.punto, lugar.ubicacion = Point(coords[1], coords[0], srid=4326), Lugar.Ubicacion.OK
                elif enlace_corto(enlace) and (nuevo or lugar.enlace_mapa != enlace):
                    lugar.ubicacion, lugar.intentos_ubicar = Lugar.Ubicacion.PENDIENTE, 0
                elif not enlace_corto(enlace):
                    lugar.ubicacion = Lugar.Ubicacion.SIN_DATOS
            lugar.enlace_mapa = enlace
            lugar.ciudad = ciudad_de(lugar.lat, lugar.lng, _texto(c.get('city')))[:60]
            lugar.save()
            resumen['creados' if nuevo else 'actualizados'] += 1
        for l in Lugar.objects.filter(odoo_partner_id__isnull=False).values_list('ubicacion', flat=True):
            resumen[{'ok': 'ubicados', 'pendiente': 'por_ubicar', 'sin_datos': 'sin_ubicacion'}[l]] += 1
    return resumen


def ubicar_pendientes(limite=10, pausa_seg=1.0, resolver=resolver_enlace_corto):
    """Abre de a pocos los enlaces cortos de Google Maps (el worker lo llama cada minuto)."""
    ubicados = 0
    for lugar in Lugar.objects.filter(ubicacion=Lugar.Ubicacion.PENDIENTE).order_by('intentos_ubicar', 'id')[:limite]:
        try:
            lat, lng = resolver(enlace_corto(lugar.enlace_mapa) or lugar.enlace_mapa)
        except NoSePudo as e:
            lugar.intentos_ubicar += 1
            if not e.reintentar or lugar.intentos_ubicar >= MAX_INTENTOS:
                lugar.ubicacion = Lugar.Ubicacion.SIN_DATOS
            lugar.save(update_fields=['intentos_ubicar', 'ubicacion', 'actualizado_en'])
            if 'esperar' in str(e):
                break  # Google pide calma: se sigue en la próxima vuelta
            continue
        lugar.punto, lugar.ubicacion = Point(lng, lat, srid=4326), Lugar.Ubicacion.OK
        lugar.ciudad = ciudad_de(lat, lng, lugar.ciudad)[:60]
        lugar.save(update_fields=['punto', 'ubicacion', 'ciudad', 'actualizado_en'])
        ubicados += 1
        time.sleep(pausa_seg)
    return ubicados
