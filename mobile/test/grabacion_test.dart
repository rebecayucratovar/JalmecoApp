import 'dart:convert';
import 'dart:io';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:jalmeco_gps/grabacion/grabaciones.dart';
import 'package:jalmeco_gps/modelos/punto_gps.dart';
import 'package:jalmeco_gps/rastreo/cola_puntos.dart';
import 'package:jalmeco_gps/rastreo/motor.dart';
import 'package:jalmeco_gps/servicios/api.dart';
import 'package:jalmeco_gps/servicios/sesion.dart';

class GestorFalso implements GestorGrabaciones {
  final permisos = <bool>[];
  bool activo = true;
  int subidas = 0;

  @override
  Future<void> permitir(bool si) async => permisos.add(si);

  @override
  Future<bool> servicioActivo() async => activo;

  @override
  Future<int> pendientes() async => 0;

  @override
  Future<int> subir(Api api) async {
    subidas++;
    return 0;
  }
}

class ColaVacia implements ColaPuntos {
  @override
  Future<void> agregar(PuntoGps p) async {}
  @override
  Future<List<PuntoGps>> tomar(int limite) async => [];
  @override
  Future<void> borrar(List<int> ids) async {}
  @override
  Future<int> contar() async => 0;
}

class GpsQuieto implements FuenteGps {
  @override
  Stream<PuntoGps> escuchar(int distanciaM) => const Stream.empty();
  @override
  Future<PuntoGps?> actual() async => null;
  @override
  Future<bool> activado() async => true;
}

http.Response _json(Object cuerpo, [int status = 200]) =>
    http.Response(jsonEncode(cuerpo), status, headers: {'content-type': 'application/json'});

Future<Api> _api(Future<http.Response> Function(http.Request) atender) async {
  FlutterSecureStorage.setMockInitialValues({});
  final sesion = Sesion();
  await sesion.iniciar(access: 'a', refresh: 'r', tecnico: {'nombre': 'Juan'});
  return Api(sesion, baseUrl: 'http://x', cliente: MockClient(atender));
}

void main() {
  group('motor y grabación', () {
    late bool enJornada;
    late bool grabar;
    late List<String> avisos;
    late DateTime ahora;
    late GestorFalso gestor;
    late Motor motor;

    setUp(() async {
      enJornada = true;
      grabar = true;
      avisos = [];
      ahora = DateTime.utc(2026, 12, 1, 14);
      gestor = GestorFalso();
      final api = await _api((req) async {
        switch (req.url.path) {
          case '/mi/estado':
            return _json({
              'en_jornada': enJornada,
              'jornada': enJornada ? {'inicio': '2026-12-01T08:00:00-04:00', 'horario': '08:00–18:00'} : null,
              'en_pausa_almuerzo': false,
              'franja_almuerzo': null,
              'resumen_hoy': {'tiempo_jornada_min': 0, 'distancia_km': 0},
              'rastreo': {'distancia_m': 25, 'intervalo_seg': 120},
              'grabar_llamadas': grabar,
              'ultima_verificacion': null,
            });
          case '/mi/seguimiento-detenido':
            avisos.add((jsonDecode(req.body) as Map)['motivo'] as String);
            return _json({'ok': true, 'alerta_creada': true});
        }
        return _json({'recibidos': 0, 'rechazados': 0});
      });
      motor = Motor(
        api: api,
        cola: ColaVacia(),
        gps: GpsQuieto(),
        bateria: () async => 80,
        notificar: (_, _) {},
        reloj: () => ahora,
        grabaciones: gestor,
      );
    });

    test('autoriza a grabar solo en jornada y si le toca', () async {
      await motor.tick();
      expect(gestor.permisos.last, isTrue);
      expect(gestor.subidas, 1);

      enJornada = false;
      ahora = ahora.add(const Duration(minutes: 1));
      await motor.tick();
      expect(gestor.permisos.last, isFalse);

      enJornada = true;
      grabar = false;
      ahora = ahora.add(const Duration(minutes: 2));
      await motor.tick();
      expect(gestor.permisos.last, isFalse);
      expect(motor.grabacionActiva, isNull); // a esta persona no le toca: no se muestra
    });

    test('accesibilidad apagada en jornada: alerta pasados 3 min, una sola vez', () async {
      gestor.activo = false;
      await motor.tick();
      expect(motor.grabacionActiva, isFalse);
      expect(avisos, isEmpty);
      ahora = ahora.add(const Duration(minutes: 3));
      await motor.tick();
      expect(avisos, ['grabacion_apagada']);
      ahora = ahora.add(const Duration(minutes: 1));
      await motor.tick();
      expect(avisos, hasLength(1));
    });

    test('al cerrar sesión deja de grabar al instante', () async {
      await motor.tick();
      await motor.detener();
      expect(gestor.permisos.last, isFalse);
    });
  });

  group('subida de grabaciones', () {
    late Directory dir;
    late DateTime ahora;

    setUp(() {
      dir = Directory.systemTemp.createTempSync('grab');
      ahora = DateTime.utc(2026, 12, 1, 14);
    });
    tearDown(() => dir.deleteSync(recursive: true));

    File grabacion(String nombre, {String canal = 'telefono', Duration hace = const Duration(minutes: 5)}) {
      final audio = File('${dir.path}/$nombre.m4a')..writeAsBytesSync(utf8.encode('audio $nombre'));
      final fin = ahora.subtract(hace);
      File('${audio.path}.json').writeAsStringSync(jsonEncode({
        'canal': canal,
        'inicio': fin.subtract(const Duration(minutes: 2)).millisecondsSinceEpoch,
        'fin': fin.millisecondsSinceEpoch,
        // (la calcula el módulo nativo; aquí basta una distinta por archivo)
        'sha256': nombre.codeUnits.fold<int>(0, (a, b) => a * 31 % 1000000007 + b).toRadixString(16).padLeft(64, '0'),
        'numero': '+59171234567',
        'direccion': 'saliente',
      }));
      return audio;
    }

    test('borra la copia del celular solo si el servidor confirma la huella', () async {
      final ok = grabacion('20261201_100000_telefono');
      final recien = grabacion('20261201_101000_whatsapp', canal: 'whatsapp', hace: const Duration(seconds: 5));
      final prueba = grabacion('20261201_102000_prueba', canal: 'prueba');
      final recibidas = <String>[];
      final api = await _api((req) async {
        final cuerpo = utf8.decode(req.bodyBytes, allowMalformed: true);
        final sha = RegExp(r'name="sha256"\r\n\r\n([0-9a-f]{64})').firstMatch(cuerpo)!.group(1)!;
        recibidas.add(sha);
        return _json({'id': 1, 'sha256': sha, 'duplicada': false}, 201);
      });
      final g = GrabacionesArchivos(dir, reloj: () => ahora);
      expect(await g.pendientes(), 2); // la de prueba no cuenta
      expect(await g.subir(api), 1);
      expect(recibidas, hasLength(1));
      expect(ok.existsSync(), isFalse);
      expect(File('${ok.path}.json').existsSync(), isFalse);
      expect(recien.existsSync(), isTrue); // recién colgada: espera el registro de llamadas
      expect(prueba.existsSync(), isTrue);
    });

    test('sin señal o error del servidor la conserva; fuera de jornada la borra', () async {
      final a = grabacion('20261201_100000_telefono');
      var respuesta = _json({'error': 'x'}, 500);
      final api = await _api((req) async => respuesta);
      final g = GrabacionesArchivos(dir, reloj: () => ahora);
      expect(await g.subir(api), 0);
      expect(a.existsSync(), isTrue);

      respuesta = _json({'error': 'x', 'codigo': 'FUERA_DE_JORNADA'}, 422);
      await g.subir(api);
      expect(a.existsSync(), isFalse);
    });

    test('permiso con vencimiento y latido del servicio', () async {
      final g = GrabacionesArchivos(dir, reloj: () => ahora);
      await g.permitir(true);
      final hasta = int.parse(File('${dir.path}/permiso').readAsStringSync());
      expect(hasta, ahora.add(const Duration(minutes: 4)).millisecondsSinceEpoch);
      await g.permitir(false);
      expect(File('${dir.path}/permiso').readAsStringSync(), '0');

      expect(await g.servicioActivo(), isFalse); // sin latido: accesibilidad apagada
      File('${dir.path}/latido')
          .writeAsStringSync(jsonEncode({'t': ahora.subtract(const Duration(seconds: 30)).millisecondsSinceEpoch, 'microfono': true}));
      expect(await g.servicioActivo(), isTrue);
      ahora = ahora.add(const Duration(minutes: 2));
      expect(await g.servicioActivo(), isFalse); // latido viejo
    });
  });
}
