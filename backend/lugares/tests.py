from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from django.contrib.gis.geos import Point
from django.test import TestCase

from alertas.models import Alerta
from core.models import Configuracion
from jornadas.models import Jornada
from ubicaciones.models import Ubicacion
from usuarios.autenticacion import emitir_tokens
from usuarios.models import Administrador, Tecnico

from .models import Lugar, ParadaRevisada
from .odoo import importar_clientes, ubicar_pendientes
from .servicios import lugar_de, lugares_ubicados, revisar_paradas_fuera
from .ubicar import NoSePudo, ciudad_de, coordenadas_de_texto

LP = ZoneInfo('America/La_Paz')
OFICINA = (-16.5105, -68.1255)
CLIENTE = (-16.5282, -68.1108)
FUERA = (-16.5350, -68.1000)  # ~1,3 km de la Torre Obrajes: no es un lugar


def lp(h, m=0):
    return datetime(2026, 11, 10, h, m, tzinfo=LP)


class UbicarTest(TestCase):
    def test_coordenadas_de_texto(self):
        self.assertEqual(coordenadas_de_texto('-16.5105, -68.1255'), (-16.5105, -68.1255))
        self.assertEqual(coordenadas_de_texto('https://www.google.com/maps/place/X/@-16.50,-68.12,17z/data=!3d-16.5011!4d-68.1222'),
                         (-16.5011, -68.1222))  # el lugar marcado, no el centro del mapa
        self.assertEqual(coordenadas_de_texto('https://maps.google.com/?q=-17.7833,-63.1821'), (-17.7833, -63.1821))
        self.assertIsNone(coordenadas_de_texto('40.4168, -3.7038'))  # Madrid: fuera de Bolivia
        self.assertIsNone(coordenadas_de_texto('https://maps.app.goo.gl/abc123'))

    def test_ciudad(self):
        self.assertEqual(ciudad_de(-16.50, -68.19), 'La Paz')  # El Alto cuenta como La Paz
        self.assertEqual(ciudad_de(-17.39, -66.16), 'Cochabamba')
        self.assertEqual(ciudad_de(-17.78, -63.18), 'Santa Cruz')
        self.assertEqual(ciudad_de(None, None, 'ORURO'), 'Oruro')
        self.assertEqual(ciudad_de(None, None, 'Murillo'), 'La Paz')


class OdooFalso:
    """Imita al cliente de Odoo: solo lectura."""

    def __init__(self, clientes):
        self.clientes = clientes
        self.llamadas = []

    def campos(self, modelo):
        self.llamadas.append(('fields_get', modelo))
        return {c: {} for c in ['name', 'street', 'city', 'x_studio_google_maps_1', 'x_mant_servicio',
                                'x_studio_cod_contrato_mant', 'x_studio_cod_contrato_ins']}

    def buscar_leer(self, modelo, dominio, campos, limite=None, orden=None):
        self.llamadas.append(('search_read', modelo, dominio))
        return self.clientes


class ImportarClientesTest(TestCase):
    def test_importa_ubica_y_no_pisa_lo_corregido(self):
        odoo = OdooFalso([
            {'id': 1, 'name': 'Torre Girasoles', 'street': 'Av. Arce 2000', 'city': 'La Paz',
             'partner_latitude': -16.5105, 'partner_longitude': -68.1255, 'x_mant_servicio': 'Mensual'},
            {'id': 2, 'name': 'Edificio Sky', 'city': 'Santa Cruz', 'partner_latitude': 0, 'partner_longitude': 0,
             'x_studio_google_maps_1': 'https://www.google.com/maps?q=-17.7650,-63.1980', 'x_studio_cod_contrato_ins': 'INS-9'},
            {'id': 3, 'name': 'Condominio Norte', 'city': 'cochabamba', 'x_studio_google_maps_1': 'https://maps.app.goo.gl/xyz',
             'x_studio_cod_contrato_mant': 'MANT-12'},
            {'id': 4, 'name': 'Sin datos SRL', 'city': '', 'x_mant_servicio': 'Mensual'},
        ])
        r = importar_clientes(odoo)
        self.assertEqual((r['creados'], r['ubicados'], r['por_ubicar'], r['sin_ubicacion']), (4, 2, 1, 1))
        self.assertTrue(all(ll[0] in ('fields_get', 'search_read') for ll in odoo.llamadas))  # solo lectura
        sky = Lugar.objects.get(odoo_partner_id=2)
        self.assertEqual((sky.tipo, sky.ciudad, round(sky.lat, 4)), (Lugar.Tipo.CLIENTE_INSTALACION, 'Santa Cruz', -17.765))
        self.assertEqual(Lugar.objects.get(odoo_partner_id=1).tipo, Lugar.Tipo.CLIENTE_MANTENIMIENTO)
        self.assertEqual(Lugar.objects.get(odoo_partner_id=3).tipo, Lugar.Tipo.CLIENTE_MANTENIMIENTO)
        # El filtro no usa x_mant_cantidad (selección con '1' por defecto en casi todos)
        self.assertNotIn('x_mant_cantidad', str(odoo.llamadas[1][2]))

        # El admin corrige el punto y el radio: la próxima importación no los pisa
        torre = Lugar.objects.get(odoo_partner_id=1)
        torre.punto, torre.radio_m = Point(-68.12, -16.51, srid=4326), 300
        torre.save()
        r = importar_clientes(odoo)
        torre.refresh_from_db()
        self.assertEqual((r['creados'], r['actualizados'], torre.radio_m, round(torre.lng, 2)), (0, 4, 300, -68.12))

    def test_ubicar_enlaces_cortos(self):
        a = Lugar.objects.create(nombre='A', enlace_mapa='https://maps.app.goo.gl/a', ubicacion=Lugar.Ubicacion.PENDIENTE)
        b = Lugar.objects.create(nombre='B', enlace_mapa='https://maps.app.goo.gl/b', ubicacion=Lugar.Ubicacion.PENDIENTE)

        def resolver(url):
            if url.endswith('/a'):
                return (-17.39, -66.16)
            raise NoSePudo('El enlace no tiene coordenadas.', reintentar=False)

        self.assertEqual(ubicar_pendientes(pausa_seg=0, resolver=resolver), 1)
        a.refresh_from_db(), b.refresh_from_db()
        self.assertEqual((a.ubicacion, a.ciudad), (Lugar.Ubicacion.OK, 'Cochabamba'))
        self.assertEqual(b.ubicacion, Lugar.Ubicacion.SIN_DATOS)


class ConDatos(TestCase):
    """Una persona con: parada 1 h en la oficina, parada 50 min fuera (Calacoto) y parada 30 min en un cliente."""

    def setUp(self):
        admin = Administrador.objects.create(nombre='Ana', email='ana@jalmeco.com', password_hash='x')
        self.admin = admin
        self.auth = {'HTTP_AUTHORIZATION': f'Bearer {emitir_tokens(admin)["access"]}'}
        self.t = Tecnico.objects.create(usuario='juan', nombre='Juan')
        self.j = Jornada.objects.create(tecnico=self.t, inicio=lp(8), fin=lp(12), estado=Jornada.Estado.CERRADA)
        self.oficina = Lugar.objects.create(nombre='Oficina', tipo=Lugar.Tipo.OFICINA, ubicacion=Lugar.Ubicacion.OK,
                                            punto=Point(OFICINA[1], OFICINA[0], srid=4326))
        self.cliente = Lugar.objects.create(nombre='Torre Obrajes', tipo=Lugar.Tipo.CLIENTE_MANTENIMIENTO,
                                            ubicacion=Lugar.Ubicacion.OK, punto=Point(CLIENTE[1], CLIENTE[0], srid=4326))
        hora = lp(8)
        for lugar, minutos in [(OFICINA, 60), (FUERA, 50), (CLIENTE, 30)]:
            for k in range(0, minutos + 1, 2):
                self.punto(lugar, hora + timedelta(minutes=k))
            hora += timedelta(minutes=minutos + 15)  # 15 min de viaje sin puntos (< 20: no corta)

    def punto(self, lugar, hora):
        Ubicacion.objects.create(tecnico=self.t, jornada=self.j, punto=Point(lugar[1], lugar[0]), registrado_en=hora,
                                 precision_m=10)


class LugarDeTest(ConDatos):
    def test_dentro_del_radio_y_cercano(self):
        dentro, cercano, d = lugar_de(-16.5110, -68.1255, lugares_ubicados())
        self.assertEqual(dentro.nombre, 'Oficina')
        dentro, cercano, d = lugar_de(*FUERA, lugares_ubicados())
        self.assertIsNone(dentro)
        self.assertEqual(cercano.nombre, 'Torre Obrajes')


class RevisionTest(ConDatos):
    def test_recorrido_dice_el_lugar_de_cada_parada(self):
        r = self.client.get(f'/api/v1/tecnicos/{self.t.pk}/recorrido?fecha=2026-11-10', **self.auth).json()
        self.assertEqual([p['lugar'] and p['lugar']['nombre'] for p in r['paradas']], ['Oficina', None, 'Torre Obrajes'])
        self.assertEqual(r['paradas'][1]['cercano']['nombre'], 'Torre Obrajes')

    def test_ranking_detalle_justificar_y_deshacer(self):
        q = 'desde=2026-11-09&hasta=2026-11-15'
        r = self.client.get(f'/api/v1/revision?{q}', **self.auth).json()
        self.assertEqual(r['lugares_ubicados'], 2)
        self.assertEqual(len(r['ranking']), 1)
        fila = r['ranking'][0]
        self.assertEqual((fila['tecnico']['nombre'], fila['paradas'], fila['pendientes'], fila['minutos']), ('Juan', 1, 1, 50))

        d = self.client.get(f'/api/v1/revision/tecnicos/{self.t.pk}?{q}', **self.auth).json()
        p = d['paradas'][0]
        self.assertEqual((p['fecha'], p['duracion_min'], p['justificada']), ('2026-11-10', 50, None))

        j = self.client.post('/api/v1/revision/justificar', {'tecnico': self.t.pk, 'inicio': p['inicio'], 'fin': p['fin'],
                             'lat': p['lat'], 'lng': p['lng'], 'nota': 'Compra de repuestos'},
                             content_type='application/json', **self.auth)
        self.assertEqual(j.status_code, 201)
        fila = self.client.get(f'/api/v1/revision?{q}', **self.auth).json()['ranking'][0]
        self.assertEqual((fila['pendientes'], fila['minutos_pendientes']), (0, 0))
        d = self.client.get(f'/api/v1/revision/tecnicos/{self.t.pk}?{q}', **self.auth).json()
        self.assertEqual(d['paradas'][0]['justificada']['nota'], 'Compra de repuestos')

        self.assertEqual(self.client.delete(f'/api/v1/revision/justificaciones/{j.json()["id"]}', **self.auth).status_code, 204)
        self.assertFalse(ParadaRevisada.objects.exists())

    def test_agregar_el_lugar_la_saca_de_la_revision(self):
        r = self.client.post('/api/v1/lugares', {'nombre': 'Proveedor de cables', 'tipo': 'proveedor',
                             'enlace': f'{FUERA[0]}, {FUERA[1]}'}, content_type='application/json', **self.auth)
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual((r.json()['ubicacion'], r.json()['ciudad'], r.json()['origen']), ('ok', 'La Paz', 'manual'))
        rk = self.client.get('/api/v1/revision?desde=2026-11-09&hasta=2026-11-15', **self.auth).json()['ranking']
        self.assertEqual(rk, [])

    def test_sin_lugares_no_hay_revision(self):
        Lugar.objects.all().delete()
        r = self.client.get('/api/v1/revision?desde=2026-11-09&hasta=2026-11-15', **self.auth).json()
        self.assertEqual((r['lugares_ubicados'], r['ranking']), (0, []))
        self.assertEqual(self.client.get('/api/v1/revision?desde=2026-10-01&hasta=2026-11-15', **self.auth).status_code, 400)


class LugaresApiTest(ConDatos):
    def test_listar_editar_y_no_borrar_los_de_odoo(self):
        r = self.client.get('/api/v1/lugares', **self.auth).json()
        self.assertEqual((r['conteo']['ubicados'], len(r['lugares'])), (2, 2))
        r = self.client.patch(f'/api/v1/lugares/{self.oficina.pk}', {'radio_m': 250, 'enlace': 'Madrid 40.41, -3.70'},
                              content_type='application/json', **self.auth)
        self.assertEqual(r.status_code, 400)
        r = self.client.patch(f'/api/v1/lugares/{self.oficina.pk}', {'radio_m': 250}, content_type='application/json', **self.auth)
        self.assertEqual(r.json()['radio_m'], 250)
        self.cliente.odoo_partner_id = 77
        self.cliente.save()
        self.assertEqual(self.client.delete(f'/api/v1/lugares/{self.cliente.pk}', **self.auth).status_code, 400)
        self.assertEqual(self.client.delete(f'/api/v1/lugares/{self.oficina.pk}', **self.auth).status_code, 204)


class AlertaParadaFueraTest(ConDatos):
    def test_una_alerta_por_parada_fuera_en_jornada_abierta(self):
        self.j.fin, self.j.estado = None, Jornada.Estado.ACTIVA
        self.j.save()
        Configuracion.objects.update(parada_fuera_min=30)
        # A las 9:50 lleva 35 min en Calacoto (llegó 9:15)
        Ubicacion.objects.filter(registrado_en__gt=lp(9, 50)).delete()
        self.assertEqual(revisar_paradas_fuera(ahora=lp(9, 51)), 1)
        self.assertEqual(revisar_paradas_fuera(ahora=lp(9, 53)), 0)  # misma parada: no repite
        a = Alerta.objects.get()
        self.assertEqual(a.tipo, Alerta.Tipo.PARADA_FUERA)
        self.assertIn('Torre Obrajes', a.mensaje)

        Configuracion.objects.update(parada_fuera_min=0)  # apagada
        Alerta.objects.all().delete()
        self.assertEqual(revisar_paradas_fuera(ahora=lp(9, 51)), 0)
