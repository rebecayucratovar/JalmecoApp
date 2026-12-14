from datetime import timedelta

from django.test import TestCase
from django.utils import timezone

from jornadas.models import Jornada
from usuarios.autenticacion import emitir_tokens
from usuarios.models import Administrador, Tecnico


class MapaEnVivoTest(TestCase):
    def setUp(self):
        admin = Administrador.objects.create(nombre='Ana', email='ana@jalmeco.com', password_hash='x')
        self.auth = {'HTTP_AUTHORIZATION': f'Bearer {emitir_tokens(admin)["access"]}'}
        ahora = timezone.now()
        datos = dict(ultima_lat=-16.5, ultima_lng=-68.1, ultima_bateria=80, ultima_velocidad=30,
                     ultima_actualizacion=ahora, estado_actual=Tecnico.Estado.EN_TRAYECTO)
        self.en_jornada = Tecnico.objects.create(usuario='ana.c', nombre='Ana Condori', **datos)
        self.fuera = Tecnico.objects.create(usuario='beto', nombre='Beto Rojas', **datos)
        Tecnico.objects.create(usuario='ex', nombre='Ex Empleado', activo=False)
        Jornada.objects.create(tecnico=self.en_jornada, inicio=ahora - timedelta(hours=2))

    def test_todo_el_personal_activo_y_sin_ubicacion_fuera_de_jornada(self):
        r = self.client.get('/api/v1/mapa-en-vivo', **self.auth)
        self.assertEqual(r.status_code, 200)
        tecnicos = {t['nombre']: t for t in r.json()['tecnicos']}
        self.assertEqual(list(tecnicos), ['Ana Condori', 'Beto Rojas'])

        ana = tecnicos['Ana Condori']
        self.assertEqual(ana['estado_actual'], 'en_trayecto')
        self.assertEqual(ana['ultima_lat'], -16.5)
        self.assertIsNotNone(ana['jornada_inicio'])

        beto = tecnicos['Beto Rojas']
        self.assertEqual(beto['estado_actual'], 'fuera_jornada')
        for campo in ['ultima_lat', 'ultima_lng', 'ultima_bateria', 'ultima_velocidad', 'ultima_actualizacion',
                      'jornada_inicio']:
            self.assertIsNone(beto[campo], campo)

    def test_solo_administradores(self):
        self.assertEqual(self.client.get('/api/v1/mapa-en-vivo').status_code, 401)
        tecnico = {'HTTP_AUTHORIZATION': f'Bearer {emitir_tokens(self.fuera)["access"]}'}
        self.assertEqual(self.client.get('/api/v1/mapa-en-vivo', **tecnico).status_code, 403)


from datetime import datetime  # noqa: E402
from zoneinfo import ZoneInfo  # noqa: E402

from django.contrib.gis.geos import Point  # noqa: E402

from ubicaciones.models import Ubicacion  # noqa: E402
from ubicaciones.recorrido import Punto, calcular_paradas, distancia_m, distancia_total_m, limpiar  # noqa: E402

LA_PAZ = ZoneInfo('America/La_Paz')


def lp(h, m=0):
    return datetime(2026, 11, 10, h, m, tzinfo=LA_PAZ)


# ~111 m por cada 0.001° de latitud
def p(h, m, lat, lng=-68.1):
    return Punto(lat=lat, lng=lng, hora=lp(h, m))


class ParadasTest(TestCase):
    def test_distancia(self):
        self.assertAlmostEqual(distancia_m(p(8, 0, -16.500), p(8, 0, -16.501)), 111, delta=1)

    def test_parada_de_al_menos_5_min_dentro_de_100_m(self):
        puntos = [p(8, 0, -16.500), p(8, 2, -16.5003), p(8, 4, -16.4998), p(8, 6, -16.5002),  # quieto 6 min
                  p(8, 8, -16.505), p(8, 9, -16.510),  # se va
                  p(8, 10, -16.520), p(8, 12, -16.5201)]  # 2 min: no alcanza
        paradas = calcular_paradas(puntos)
        self.assertEqual(len(paradas), 1)
        self.assertEqual((paradas[0]['inicio'], paradas[0]['fin'], paradas[0]['duracion_min']), (lp(8), lp(8, 6), 6))

    def test_limpia_picos_saltos_imposibles_y_duplicados(self):
        puntos = [p(8, 0, -16.500), p(8, 1, -16.506), p(8, 2, -16.5001),  # pico de 650 m que vuelve
                  p(8, 2, -16.5001),  # duplicado
                  p(8, 3, -16.600),  # 11 km en 1 min: imposible
                  p(8, 5, -16.503)]  # movimiento real
        self.assertEqual([x.hora for x in limpiar(puntos)], [lp(8), lp(8, 2), lp(8, 5)])

    def test_un_hueco_largo_corta_la_parada_y_la_distancia(self):
        # Mismo lugar antes y después del almuerzo: dos paradas, no una de 3 horas
        puntos = [p(11, 30, -16.5), p(11, 36, -16.5), p(13, 0, -16.5), p(13, 10, -16.5)]
        self.assertEqual(len(calcular_paradas(puntos)), 2)
        # Un salto de 1 km a través de un hueco de 1 h no se suma
        self.assertEqual(distancia_total_m([p(11, 0, -16.50), p(12, 0, -16.51)]), 0)


class RecorridoEndpointTest(TestCase):
    def setUp(self):
        admin = Administrador.objects.create(nombre='Ana', email='ana@jalmeco.com', password_hash='x')
        self.auth = {'HTTP_AUTHORIZATION': f'Bearer {emitir_tokens(admin)["access"]}'}
        self.t = Tecnico.objects.create(usuario='juan', nombre='Juan')
        j = Jornada.objects.create(tecnico=self.t, inicio=lp(8), fin=lp(17), estado=Jornada.Estado.CERRADA)
        for h, m, lat, prec in [(8, 5, -16.500, 10), (8, 15, -16.500, 10), (8, 30, -16.510, 10), (9, 30, -16.6, 900)]:
            Ubicacion.objects.create(tecnico=self.t, jornada=j, punto=Point(-68.1, lat), precision_m=prec,
                                     registrado_en=lp(h, m))
        # Otra jornada de otro día: no aparece
        otra = Jornada.objects.create(tecnico=self.t, inicio=lp(8) + timedelta(days=1))
        Ubicacion.objects.create(tecnico=self.t, jornada=otra, punto=Point(-68.1, -16.5), registrado_en=lp(9) + timedelta(days=1))

    def test_recorrido_del_dia(self):
        r = self.client.get(f'/api/v1/tecnicos/{self.t.pk}/recorrido?fecha=2026-11-10', **self.auth)
        self.assertEqual(r.status_code, 200)
        d = r.json()
        self.assertEqual(len(d['jornadas']), 1)
        self.assertEqual(len(d['puntos']), 3)  # el de precisión 900 m se descarta
        self.assertEqual(d['resumen']['paradas'], 1)
        self.assertEqual(d['resumen']['en_jornada_min'], 9 * 60)  # sin almuerzo marcado: 9 h completas
        self.assertEqual(d['pausas'], [])  # sin franja fija
        self.assertGreater(d['resumen']['distancia_km'], 1)

    def test_dia_sin_jornada_y_fecha_invalida(self):
        r = self.client.get(f'/api/v1/tecnicos/{self.t.pk}/recorrido?fecha=2026-11-01', **self.auth)
        self.assertEqual((r.json()['jornadas'], r.json()['puntos'], r.json()['pausas']), ([], [], []))
        r = self.client.get(f'/api/v1/tecnicos/{self.t.pk}/recorrido?fecha=ayer', **self.auth)
        self.assertEqual(r.status_code, 400)

    def test_dias_con_jornada_del_mes(self):
        # Entrada a las 23:30 de La Paz del 30/11 (ya es 1/12 en UTC): cuenta el 30 de noviembre
        Jornada.objects.create(tecnico=self.t, inicio=lp(23, 30) + timedelta(days=20))
        r = self.client.get(f'/api/v1/tecnicos/{self.t.pk}/dias?mes=2026-11', **self.auth)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json(), {'mes': '2026-11', 'dias': [
            {'fecha': '2026-11-10', 'ubicaciones': 4},
            {'fecha': '2026-11-11', 'ubicaciones': 1},
            {'fecha': '2026-11-30', 'ubicaciones': 0},
        ]})
        self.assertEqual(self.client.get(f'/api/v1/tecnicos/{self.t.pk}/dias?mes=2026-12', **self.auth).json()['dias'], [])
        self.assertEqual(self.client.get(f'/api/v1/tecnicos/{self.t.pk}/dias?mes=nov', **self.auth).status_code, 400)


class ExcursionesFalsasTest(TestCase):
    """Quieto bajo techo, el GPS salta 100–200 m varias lecturas y vuelve: no es un recorrido."""

    def punto(self, lat, lng, m, vel=None):
        return Punto(lat=lat, lng=lng, hora=lp(9, m), velocidad=vel)

    def test_estrella_bajo_techo_se_descarta(self):
        base = (-16.5000, -68.1300)
        lejos = [(-16.5015, -68.1310), (-16.5012, -68.1290), (-16.5018, -68.1305)]  # ~150–200 m
        pts = [self.punto(*base, 0, 0), *[self.punto(*x, 2 + j, 0) for j, x in enumerate(lejos)],
               self.punto(-16.50005, -68.13002, 6, 0), self.punto(*base, 8, 0)]
        limpios = limpiar(pts)
        self.assertEqual(len(limpios), 3)
        self.assertTrue(all(distancia_m(limpios[0], p) < 40 for p in limpios))

    def test_un_viaje_real_de_ida_y_vuelta_se_conserva(self):
        base = (-16.5000, -68.1300)
        ida = [(-16.5015, -68.1310), (-16.5030, -68.1320)]
        pts = [self.punto(*base, 0, 0), *[self.punto(*x, 2 + j, 5.0) for j, x in enumerate(ida)],
               self.punto(-16.5015, -68.1310, 6, 4.5), self.punto(*base, 8, 0)]
        self.assertEqual(len(limpiar(pts)), 5)


class MapaEnVivoPrecisionTest(TestCase):
    """Un punto estimado por WiFi/antenas (poca precisión) no mueve a la persona en el mapa en vivo."""

    def test_punto_impreciso_no_mueve_la_posicion(self):
        t = Tecnico.objects.create(nombre='Roger Cruz', usuario='roger.cruz')
        Jornada.objects.create(tecnico=t, inicio=timezone.now() - timedelta(hours=1))
        auth = {'HTTP_AUTHORIZATION': f'Bearer {emitir_tokens(t)["access"]}'}
        ahora = timezone.now()
        puntos = [
            {'lat': -16.4950, 'lng': -68.1530, 'precision_m': 12, 'velocidad': 0,
             'registrado_en': (ahora - timedelta(minutes=2)).isoformat()},
            {'lat': -16.4990, 'lng': -68.1560, 'precision_m': 450, 'velocidad': 21, 'bateria': 50,
             'registrado_en': (ahora - timedelta(minutes=1)).isoformat()},
        ]
        r = self.client.post('/api/v1/mi/ubicaciones', {'puntos': puntos}, content_type='application/json', **auth)
        self.assertEqual(r.json()['recibidos'], 2)
        t.refresh_from_db()
        self.assertEqual((t.ultima_lat, t.ultima_lng, t.estado_actual), (-16.4950, -68.1530, 'en_parada'))
        self.assertEqual(t.ultima_bateria, 50)  # sigue conectado: hora y batería del último
        self.assertGreater(t.ultima_actualizacion, ahora - timedelta(minutes=1, seconds=5))
        # 85 m (estimada por antenas, velocidad 0) tampoco mueve a la persona
        Ubicacion = t.ubicaciones.model
        self.client.post('/api/v1/mi/ubicaciones', {'puntos': [
            {'lat': -16.4990, 'lng': -68.1560, 'precision_m': 85, 'velocidad': 0,
             'registrado_en': timezone.now().isoformat()}]}, content_type='application/json', **auth)
        t.refresh_from_db()
        self.assertEqual((t.ultima_lat, t.ultima_lng), (-16.4950, -68.1530))
        self.assertEqual(Ubicacion.objects.filter(tecnico=t).count(), 3)  # se guardan todos igual
