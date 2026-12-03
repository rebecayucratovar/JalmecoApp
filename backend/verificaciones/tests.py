"""Huellas programadas por adelantado y confirmación hecha sin señal."""
from datetime import timedelta

from django.test import TestCase
from django.utils import timezone

from alertas.models import Alerta
from jornadas.models import Jornada
from usuarios.autenticacion import emitir_tokens
from usuarios.models import Tecnico

from . import servicios
from .models import Verificacion


class HuellaProgramadaTest(TestCase):
    def setUp(self):
        self.t = Tecnico.objects.create(nombre='Kevin Apaza', usuario='kevin.apaza')
        self.auth = {'HTTP_AUTHORIZATION': f'Bearer {emitir_tokens(self.t)["access"]}'}
        self.ahora = timezone.now()
        self.j = Jornada.objects.create(tecnico=self.t, inicio=self.ahora - timedelta(hours=1))

    def responder(self, v, **extra):
        return self.client.post(f'/api/v1/mi/verificaciones/{v.pk}/responder', {'resultado': 'exito', **extra},
                                content_type='application/json', **self.auth)

    def test_mi_estado_entrega_las_que_vienen_y_no_las_muestra_como_pendientes(self):
        futura = Verificacion.objects.create(tecnico=self.t, jornada=self.j,
                                             solicitada_en=self.ahora + timedelta(minutes=40))
        r = self.client.get('/api/v1/mi/estado', **self.auth).json()
        self.assertEqual([p['id'] for p in r['verificaciones_programadas']], [futura.pk])
        self.assertAlmostEqual(r['verificaciones_programadas'][0]['en_seg'], 40 * 60, delta=5)
        self.assertEqual(r['verificacion_limite_seg'], 180)
        self.assertIsNone(r['ultima_verificacion'])  # todavía no llegó
        self.t.refresh_from_db()
        self.assertIsNotNone(self.t.ultima_consulta)
        # Antes de su hora no se puede responder
        self.assertEqual(self.responder(futura).json()['codigo'], 'NO_INICIADA')

    def test_confirmada_sin_senal_vale_aunque_llegue_tarde(self):
        v = Verificacion.objects.create(tecnico=self.t, jornada=self.j, solicitada_en=self.ahora - timedelta(minutes=20))
        r = self.responder(v, hace_seg=19 * 60)  # la confirmó al minuto de sonar, sin señal
        self.assertEqual(r.status_code, 200, r.content)
        v.refresh_from_db()
        self.assertEqual(v.resultado, 'exito')
        self.assertAlmostEqual((v.respondida_en - v.solicitada_en).total_seconds(), 60, delta=5)

    def test_confirmada_fuera_de_plazo_no_vale(self):
        v = Verificacion.objects.create(tecnico=self.t, jornada=self.j, solicitada_en=self.ahora - timedelta(minutes=20))
        self.assertEqual(self.responder(v, hace_seg=10 * 60).json()['codigo'], 'VERIFICACION_VENCIDA')

    def test_si_ya_se_habia_dado_por_no_realizada_se_corrige_y_la_alerta_queda_atendida(self):
        v = Verificacion.objects.create(tecnico=self.t, jornada=self.j, solicitada_en=self.ahora - timedelta(minutes=20))
        Tecnico.objects.filter(pk=self.t.pk).update(ultima_consulta=self.ahora)  # volvió la señal
        self.assertEqual(servicios.cerrar_vencidas(ahora=self.ahora), 1)
        alerta = Alerta.objects.get()
        self.assertEqual(self.responder(v, hace_seg=18 * 60).status_code, 200)
        v.refresh_from_db()
        alerta.refresh_from_db()
        self.assertEqual((v.resultado, alerta.estado), ('exito', 'atendida'))
        self.assertIn('sin señal', alerta.mensaje)
        # Sin hace_seg (respuesta normal) no se puede reabrir una cerrada
        v2 = Verificacion.objects.create(tecnico=self.t, jornada=self.j, solicitada_en=self.ahora - timedelta(minutes=1),
                                         resultado=Verificacion.Resultado.NO_REALIZADA)
        self.assertEqual(self.responder(v2).json()['codigo'], 'YA_RESPONDIDA')
