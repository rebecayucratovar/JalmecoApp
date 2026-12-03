import 'dart:convert';
import 'dart:io';

import 'package:path_provider/path_provider.dart';

/// Verificación de huella que hay que responder ahora.
class VerificacionPendiente {
  const VerificacionPendiente(this.id, this.venceEn);

  final int id;
  final DateTime venceEn; // reloj del celular
}

/// Huella programada por el servidor para más tarde (hora del reloj del celular).
class HuellaProgramada {
  const HuellaProgramada(this.id, this.aLas);

  final int id;
  final DateTime aLas;
}

/// Confirmación hecha SIN SEÑAL: se envía al volver la conexión.
class RespuestaGuardada {
  const RespuestaGuardada(this.id, this.confirmada, {this.lat, this.lng});

  final int id;
  final DateTime confirmada;
  final double? lat;
  final double? lng;
}

/// Las huellas del día que el servidor ya sorteó (para hacerlas sonar aunque no haya señal) y las
/// confirmaciones que esperan señal para enviarse. La comparten el servicio de rastreo y la app.
abstract class AgendaHuellas {
  /// Reemplaza las programadas por las que mandó el servidor; conserva la que está sonando ahora.
  Future<void> guardarProgramadas(List<HuellaProgramada> programadas, Duration limite, DateTime ahora);

  /// La programada que debe sonar ahora (llegó su hora, no venció y no se confirmó).
  Future<VerificacionPendiente?> pendienteAhora(DateTime ahora);

  Future<void> guardarRespuesta(RespuestaGuardada r);
  Future<List<RespuestaGuardada>> respuestas();
  Future<void> quitarRespuesta(int id);
}

/// En memoria (pruebas) y base del archivo.
class AgendaMemoria implements AgendaHuellas {
  List<HuellaProgramada> programadas = [];
  Duration limite = const Duration(minutes: 3);
  List<RespuestaGuardada> guardadas = [];

  @override
  Future<void> guardarProgramadas(List<HuellaProgramada> nuevas, Duration limite, DateTime ahora) async {
    final sonando = programadas.where((p) => !p.aLas.isAfter(ahora) && ahora.isBefore(p.aLas.add(this.limite)));
    final ids = {for (final p in nuevas) p.id};
    programadas = [...sonando.where((p) => !ids.contains(p.id)), ...nuevas];
    this.limite = limite;
    await _guardar();
  }

  @override
  Future<VerificacionPendiente?> pendienteAhora(DateTime ahora) async {
    await _cargar();
    final confirmadas = {for (final r in guardadas) r.id};
    for (final p in programadas) {
      final vence = p.aLas.add(limite);
      if (!p.aLas.isAfter(ahora) && ahora.isBefore(vence) && !confirmadas.contains(p.id)) {
        return VerificacionPendiente(p.id, vence);
      }
    }
    return null;
  }

  @override
  Future<void> guardarRespuesta(RespuestaGuardada r) async {
    await _cargar();
    guardadas = [...guardadas.where((x) => x.id != r.id), r];
    await _guardar();
  }

  @override
  Future<List<RespuestaGuardada>> respuestas() async {
    await _cargar();
    return List.of(guardadas);
  }

  @override
  Future<void> quitarRespuesta(int id) async {
    await _cargar();
    guardadas = guardadas.where((r) => r.id != id).toList();
    await _guardar();
  }

  Future<void> _cargar() async {}
  Future<void> _guardar() async {}
}

/// En un archivo de la carpeta privada de la app (`huellas.json`): lo leen el servicio de rastreo
/// y la pantalla, que corren en isolates distintos.
class AgendaArchivo extends AgendaMemoria {
  File? _archivo;

  Future<File> _ruta() async =>
      _archivo ??= File('${(await getApplicationSupportDirectory()).path}/huellas.json');

  @override
  Future<void> _cargar() async {
    try {
      final f = await _ruta();
      if (!await f.exists()) return;
      final j = jsonDecode(await f.readAsString()) as Map<String, dynamic>;
      limite = Duration(seconds: (j['limite_seg'] as num?)?.toInt() ?? 180);
      programadas = [
        for (final p in (j['programadas'] as List? ?? const []).cast<Map>())
          HuellaProgramada((p['id'] as num).toInt(), DateTime.fromMillisecondsSinceEpoch((p['a_las'] as num).toInt())),
      ];
      guardadas = [
        for (final r in (j['respuestas'] as List? ?? const []).cast<Map>())
          RespuestaGuardada(
            (r['id'] as num).toInt(),
            DateTime.fromMillisecondsSinceEpoch((r['confirmada'] as num).toInt()),
            lat: (r['lat'] as num?)?.toDouble(),
            lng: (r['lng'] as num?)?.toDouble(),
          ),
      ];
    } catch (_) {
      // Archivo dañado: se empieza de cero (el servidor vuelve a mandar las programadas)
    }
  }

  @override
  Future<void> guardarProgramadas(List<HuellaProgramada> nuevas, Duration limite, DateTime ahora) async {
    await _cargar(); // las respuestas pudo agregarlas la otra parte de la app
    await super.guardarProgramadas(nuevas, limite, ahora);
  }

  @override
  Future<void> _guardar() async {
    try {
      final f = await _ruta();
      final tmp = File('${f.path}.tmp');
      await tmp.writeAsString(jsonEncode({
        'limite_seg': limite.inSeconds,
        'programadas': [for (final p in programadas) {'id': p.id, 'a_las': p.aLas.millisecondsSinceEpoch}],
        'respuestas': [
          for (final r in guardadas)
            {'id': r.id, 'confirmada': r.confirmada.millisecondsSinceEpoch, 'lat': r.lat, 'lng': r.lng},
        ],
      }), flush: true);
      await tmp.rename(f.path); // nunca queda un archivo a medias
    } catch (_) {}
  }
}
