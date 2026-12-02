"""Grabaciones de llamadas: subida con huella, solo en jornada, volumen (FFmpeg), permiso y auditoría."""
import hashlib
import shutil
import subprocess
import tempfile
import unittest
from datetime import timedelta
from pathlib import Path

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from django.utils import timezone

from alertas.models import Alerta
from jornadas.models import Jornada
from usuarios.autenticacion import emitir_tokens
from usuarios.models import Administrador, Tecnico

from . import almacen
from .models import AccesoGrabacion, Grabacion
from .servicios import aplicar_retencion, procesar_pendientes

HAY_FFMPEG = shutil.which('ffmpeg') is not None


def ms(dt):
    return int(dt.timestamp() * 1000)


class BaseGrabaciones(TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir, ignore_errors=True)
        ajuste = override_settings(GRABACIONES_DIR=self.dir)
        ajuste.enable()
        self.addCleanup(ajuste.disable)
        self.t = Tecnico.objects.create(nombre='Kevin Apaza', usuario='kevin.apaza', grabar_llamadas=True)
        self.auth_t = {'HTTP_AUTHORIZATION': f'Bearer {emitir_tokens(self.t)["access"]}'}
        self.ahora = timezone.now()
        self.jornada = Jornada.objects.create(tecnico=self.t, inicio=self.ahora - timedelta(hours=2))

    def subir(self, contenido=b'audio-de-prueba', sha=None, inicio=None, **extra):
        inicio = inicio or self.ahora - timedelta(minutes=30)
        datos = {
            'archivo': SimpleUploadedFile('20261201_101500_telefono.m4a', contenido, content_type='audio/mp4'),
            'sha256': sha or hashlib.sha256(contenido).hexdigest(),
            'canal': 'telefono', 'inicio': ms(inicio), 'fin': ms(inicio + timedelta(minutes=2)),
            'direccion': 'saliente', 'numero': '+59171234567', 'duracion_llamada_s': 95,
            'fuente': 'VOICE_RECOGNITION', 'equipo': 'TECNO KI5', **extra,
        }
        return self.client.post('/api/v1/mi/grabaciones', datos, **self.auth_t)


class SubidaTest(BaseGrabaciones):
    def test_sube_verifica_la_huella_y_guarda(self):
        r = self.subir()
        self.assertEqual(r.status_code, 201, r.content)
        g = Grabacion.objects.get()
        self.assertEqual(r.json(), {'id': g.pk, 'sha256': g.sha256, 'duplicada': False})
        self.assertEqual((g.jornada, g.canal, g.direccion, g.duracion_s, g.duracion_llamada_s, g.estado),
                         (self.jornada, 'telefono', 'saliente', 120, 95, 'recibida'))
        archivo = almacen.ruta(g.archivo)
        self.assertEqual(archivo.read_bytes(), b'audio-de-prueba')
        self.assertFalse(any((Path(self.dir) / 'tmp').iterdir()))  # sin temporales

    def test_reintento_no_duplica(self):
        self.subir()
        r = self.subir()
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.json()['duplicada'])
        self.assertEqual(Grabacion.objects.count(), 1)

    def test_huella_distinta_no_guarda_nada(self):
        r = self.subir(sha='0' * 64)
        self.assertEqual((r.status_code, r.json()['codigo']), (400, 'HUELLA_NO_COINCIDE'))
        self.assertFalse(Grabacion.objects.exists())
        self.assertEqual([p for p in Path(self.dir).rglob('*') if p.is_file()], [])

    def test_fuera_de_jornada_se_rechaza(self):
        r = self.subir(inicio=self.ahora - timedelta(hours=5))
        self.assertEqual((r.status_code, r.json()['codigo']), (422, 'FUERA_DE_JORNADA'))
        self.assertFalse(Grabacion.objects.exists())

    def test_tolera_unos_minutos_de_diferencia_de_reloj(self):
        r = self.subir(inicio=self.jornada.inicio - timedelta(minutes=3))
        self.assertEqual(r.status_code, 201, r.content)

    def test_solo_tecnicos(self):
        admin = Administrador.objects.create(nombre='Ana', email='ana@x.bo', password_hash='x')
        r = self.client.post('/api/v1/mi/grabaciones', {},
                             HTTP_AUTHORIZATION=f'Bearer {emitir_tokens(admin)["access"]}')
        self.assertEqual(r.status_code, 403)

    def test_mi_estado_dice_si_graba(self):
        r = self.client.get('/api/v1/mi/estado', **self.auth_t)
        self.assertTrue(r.json()['grabar_llamadas'])


class PanelTest(BaseGrabaciones):
    def setUp(self):
        super().setUp()
        self.admin = Administrador.objects.create(nombre='Ana', email='ana@x.bo', password_hash='x')
        self.auth_a = {'HTTP_AUTHORIZATION': f'Bearer {emitir_tokens(self.admin)["access"]}'}
        self.subir()
        self.g = Grabacion.objects.get()

    def test_lista_con_filtros(self):
        r = self.client.get('/api/v1/grabaciones', **self.auth_a)
        datos = r.json()
        self.assertEqual((datos['total'], datos['puede_escuchar']), (1, False))
        self.assertEqual(datos['grabaciones'][0]['tecnico']['nombre'], 'Kevin Apaza')
        self.assertEqual(self.client.get('/api/v1/grabaciones?canal=whatsapp', **self.auth_a).json()['total'], 0)
        # Buscador: por nombre de la persona o por parte del número
        for buscar, total in [('kevin', 1), ('KÉVIN', 1), ('apaza kev', 1), ('pedro', 0), ('1234567', 1), ('999', 0)]:
            r = self.client.get(f'/api/v1/grabaciones?buscar={buscar}', **self.auth_a)
            self.assertEqual(r.json()['total'], total, buscar)

    def test_escuchar_pide_permiso_y_queda_registrado(self):
        url = f'/api/v1/grabaciones/{self.g.pk}/audio'
        self.assertEqual(self.client.get(url, **self.auth_a).status_code, 403)
        self.admin.puede_escuchar_grabaciones = True
        self.admin.save()
        r = self.client.get(url, **self.auth_a)
        self.assertEqual((r.status_code, r['Content-Type']), (200, 'audio/mp4'))
        self.assertEqual(b''.join(r.streaming_content), b'audio-de-prueba')
        r = self.client.get(url + '?descargar=1', **self.auth_a)
        self.assertIn('attachment', r['Content-Disposition'])
        # Leerla entera (no r.close()): así el cliente de pruebas no cierra la conexión de la base
        self.assertEqual(b''.join(r.streaming_content), b'audio-de-prueba')
        acciones = list(AccesoGrabacion.objects.order_by('en').values_list('accion', flat=True))
        self.assertEqual(acciones, ['escuchar', 'descargar'])
        accesos = self.client.get(f'/api/v1/grabaciones/{self.g.pk}/accesos', **self.auth_a).json()['accesos']
        self.assertEqual(accesos[0]['por'], 'Ana')

    def test_retencion_borra_el_audio_y_deja_los_datos(self):
        Grabacion.objects.filter(pk=self.g.pk).update(inicio=self.ahora - timedelta(days=91))
        self.assertEqual(aplicar_retencion(90), 1)
        self.g.refresh_from_db()
        self.assertEqual(self.g.estado, 'borrada')
        self.assertFalse(almacen.ruta(self.g.archivo).exists())
        self.admin.puede_escuchar_grabaciones = True
        self.admin.save()
        self.assertEqual(self.client.get(f'/api/v1/grabaciones/{self.g.pk}/audio', **self.auth_a).status_code, 410)


class AlertaGrabacionTest(BaseGrabaciones):
    def avisar(self):
        r = self.client.post('/api/v1/mi/seguimiento-detenido', {'motivo': 'grabacion_apagada'},
                             content_type='application/json', **self.auth_t)
        return r.json()['alerta_creada']

    def test_una_por_jornada_y_solo_si_le_toca(self):
        self.assertTrue(self.avisar())
        self.assertFalse(self.avisar())
        self.assertEqual(Alerta.objects.get().tipo, 'grabacion_desactivada')
        self.t.grabar_llamadas = False
        self.t.save()
        Alerta.objects.all().delete()
        self.assertFalse(self.avisar())


@unittest.skipUnless(HAY_FFMPEG, 'FFmpeg no está instalado')
class VolumenTest(BaseGrabaciones):
    def test_sube_el_volumen_de_una_grabacion_baja(self):
        # Un tono muy bajo (-40 dB), como una llamada grabada bajito
        bajo = Path(self.dir) / 'bajo.m4a'
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
                        '-af', 'volume=0.01', '-c:a', 'aac', str(bajo)], check=True)
        contenido = bajo.read_bytes()
        self.assertEqual(self.subir(contenido).status_code, 201)
        self.assertEqual(procesar_pendientes(), 1)
        g = Grabacion.objects.get()
        self.assertEqual(g.estado, 'lista')
        self.assertEqual(almacen.ruta(g.archivo).read_bytes(), contenido)  # el original no se toca

        def volumen(ruta):
            r = subprocess.run(['ffmpeg', '-i', str(ruta), '-af', 'volumedetect', '-f', 'null', '-'],
                               capture_output=True, text=True)
            linea = next(x for x in r.stderr.splitlines() if 'mean_volume' in x)
            return float(linea.split(':')[1].replace('dB', ''))

        self.assertGreater(volumen(almacen.ruta(g.archivo_procesado)) - volumen(almacen.ruta(g.archivo)), 15)

    def test_archivo_danado_queda_en_error_tras_3_intentos(self):
        self.subir(b'no-es-audio')
        for _ in range(3):
            procesar_pendientes()
        g = Grabacion.objects.get()
        self.assertEqual((g.estado, g.intentos), ('error', 3))
