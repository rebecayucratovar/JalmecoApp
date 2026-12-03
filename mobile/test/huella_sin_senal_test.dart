import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:jalmeco_gps/modelos/punto_gps.dart';
import 'package:jalmeco_gps/rastreo/cola_puntos.dart';
import 'package:jalmeco_gps/rastreo/motor.dart';
import 'package:jalmeco_gps/servicios/agenda_huellas.dart';
import 'package:jalmeco_gps/servicios/api.dart';
import 'package:jalmeco_gps/servicios/sesion.dart';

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

void main() {
  late bool sinSenal;
  late List<Map> respuestas;
  late List<String> avisos;
  late DateTime ahora;
  late AgendaMemoria agenda;
  late Motor motor;

  setUp(() async {
    sinSenal = false;
    respuestas = [];
    avisos = [];
    ahora = DateTime.utc(2026, 12, 2, 14);
    agenda = AgendaMemoria();
    FlutterSecureStorage.setMockInitialValues({});
    final sesion = Sesion();
    await sesion.iniciar(access: 'a', refresh: 'r', tecnico: {'nombre': 'Juan'});
    final api = Api(sesion, baseUrl: 'http://x', cliente: MockClient((req) async {
      if (sinSenal) throw http.ClientException('sin señal');
      final json = {'content-type': 'application/json'};
      if (req.url.path == '/mi/estado') {
        return http.Response(jsonEncode({
          'en_jornada': true,
          'jornada': {'inicio': '2026-12-02T08:00:00-04:00', 'horario': '08:00–18:00'},
          'en_pausa_almuerzo': false,
          'franja_almuerzo': null,
          'resumen_hoy': {'tiempo_jornada_min': 0, 'distancia_km': 0},
          'rastreo': {'distancia_m': 25, 'intervalo_seg': 120},
          'ultima_verificacion': null,
          'verificaciones_programadas': [
            {'id': 41, 'en_seg': 600}, // dentro de 10 min
          ],
          'verificacion_limite_seg': 180,
        }), 200, headers: json);
      }
      if (req.url.path.endsWith('/responder')) {
        respuestas.add({'url': req.url.path, ...jsonDecode(req.body) as Map});
        return http.Response(jsonEncode({'ok': true}), 200, headers: json);
      }
      return http.Response(jsonEncode({'recibidos': 0, 'rechazados': 0}), 200, headers: json);
    }));
    motor = Motor(
      api: api,
      cola: ColaVacia(),
      gps: GpsQuieto(),
      bateria: () async => 80,
      notificar: (_, _) {},
      reloj: () => ahora,
      agenda: agenda,
      alVerificacion: (id, s) => avisos.add(id == null ? 'quitar' : 'sonar $id ${s}s'),
    );
  });

  test('sin señal, la huella programada suena a su hora igual', () async {
    await motor.tick(); // con señal: recibe la hora programada
    expect(agenda.programadas.single.aLas, ahora.add(const Duration(minutes: 10)));
    expect(avisos, isEmpty);

    sinSenal = true; // entra al ducto del ascensor
    ahora = ahora.add(const Duration(minutes: 10, seconds: 5));
    await motor.tick();
    expect(avisos, ['sonar 41 175s']);

    // Vence sin confirmarla: deja de sonar
    ahora = ahora.add(const Duration(minutes: 3));
    await motor.tick();
    expect(avisos.last, 'quitar');
  });

  test('la confirmación hecha sin señal se envía al volver, con cuánto hace', () async {
    await motor.tick();
    sinSenal = true;
    ahora = ahora.add(const Duration(minutes: 10, seconds: 30));
    await motor.tick();
    await agenda.guardarRespuesta(RespuestaGuardada(41, ahora, lat: -16.5, lng: -68.1)); // la pantalla
    await motor.tick();
    expect(avisos.last, 'quitar'); // confirmada: ya no suena

    ahora = ahora.add(const Duration(minutes: 20));
    sinSenal = false; // sale del ducto
    await motor.tick();
    expect(respuestas.single['url'], '/mi/verificaciones/41/responder');
    expect(respuestas.single['hace_seg'], 20 * 60);
    expect(await agenda.respuestas(), isEmpty);
  });
}
