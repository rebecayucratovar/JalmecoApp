import 'dart:convert';
import 'dart:io';

import 'package:path_provider/path_provider.dart';

import '../servicios/api.dart';

/// Lo que el servicio de rastreo necesita de la grabación de llamadas (en las pruebas, uno falso).
abstract class GestorGrabaciones {
  /// Autoriza (o no) al módulo nativo a grabar. Se renueva en cada tick: si se deja de llamar,
  /// el permiso vence solo a los pocos minutos.
  Future<void> permitir(bool si);

  /// El servicio de accesibilidad está corriendo y tiene micrófono (su latido es reciente).
  Future<bool> servicioActivo();

  /// Grabaciones guardadas en el celular, aún sin subir.
  Future<int> pendientes();

  /// Sube las grabaciones terminadas. Devuelve cuántas subió (y borró del celular).
  Future<int> subir(Api api);
}

/// Grabaciones en el almacenamiento privado de la app (`files/grabaciones`, el mismo que usa el
/// módulo nativo): `AAAAMMDD_HHMMSS_canal.m4a` + `.m4a.json` con los datos y la huella SHA-256.
class GrabacionesArchivos implements GestorGrabaciones {
  GrabacionesArchivos(this.carpeta, {DateTime Function()? reloj}) : _reloj = reloj ?? DateTime.now;

  static Future<GrabacionesArchivos> abrir() async =>
      GrabacionesArchivos(Directory('${(await getApplicationSupportDirectory()).path}/grabaciones'));

  static const vigencia = Duration(minutes: 4);
  static const latidoViejo = Duration(seconds: 90);

  /// El registro de llamadas (número, entrante/saliente) se escribe unos segundos después de colgar.
  static const esperaTrasColgar = Duration(seconds: 20);

  /// Audio sin su .json pasado este tiempo: la grabación se cortó (el celular se apagó) y no sirve.
  static const cortadaDespues = Duration(hours: 6);
  static const maxIntentos = 5;
  static const canales = {'telefono', 'whatsapp', 'voip'};

  final Directory carpeta;
  final DateTime Function() _reloj;
  bool _subiendo = false;

  File get _permiso => File('${carpeta.path}/permiso');
  File get _latido => File('${carpeta.path}/latido');

  @override
  Future<void> permitir(bool si) async {
    try {
      await carpeta.create(recursive: true);
      await _permiso.writeAsString(si ? '${_reloj().add(vigencia).millisecondsSinceEpoch}' : '0', flush: true);
    } catch (_) {
      // Sin espacio, etc.: el permiso anterior vence solo
    }
  }

  @override
  Future<bool> servicioActivo() async {
    try {
      if (!await _latido.exists()) return false;
      final datos = jsonDecode(await _latido.readAsString()) as Map<String, dynamic>;
      final t = DateTime.fromMillisecondsSinceEpoch((datos['t'] as num).toInt());
      return _reloj().difference(t) < latidoViejo && datos['microfono'] == true;
    } catch (_) {
      return false;
    }
  }

  Future<List<File>> _audios() async {
    if (!await carpeta.exists()) return [];
    final audios = await carpeta.list().where((f) => f is File && f.path.endsWith('.m4a')).cast<File>().toList();
    audios.sort((a, b) => a.path.compareTo(b.path)); // por nombre = por hora: las más viejas primero
    return audios;
  }

  @override
  Future<int> pendientes() async {
    var n = 0;
    for (final a in await _audios()) {
      final meta = await _meta(a);
      if (meta != null && canales.contains(meta['canal'])) n++;
    }
    return n;
  }

  Future<Map<String, dynamic>?> _meta(File audio) async {
    final json = File('${audio.path}.json');
    if (!await json.exists()) return null;
    try {
      return jsonDecode(await json.readAsString()) as Map<String, dynamic>;
    } catch (_) {
      return null;
    }
  }

  Future<void> _borrar(File audio) async {
    for (final f in [audio, File('${audio.path}.json')]) {
      try {
        await f.delete();
      } catch (_) {}
    }
  }

  @override
  Future<int> subir(Api api) async {
    if (_subiendo) return 0;
    _subiendo = true;
    var subidas = 0;
    try {
      for (final audio in await _audios()) {
        final meta = await _meta(audio);
        if (meta == null) {
          // Se está grabando ahora, o se cortó hace rato (sin .json el archivo no se puede abrir)
          if (_reloj().difference(await audio.lastModified()) > cortadaDespues) await _borrar(audio);
          continue;
        }
        if (!canales.contains(meta['canal'])) continue; // "prueba" (pantalla de desarrollo)
        final fin = DateTime.fromMillisecondsSinceEpoch((meta['fin'] as num).toInt());
        if (_reloj().difference(fin) < esperaTrasColgar) continue;
        final intentos = (meta['intentos'] as num?)?.toInt() ?? 0;
        if (intentos >= maxIntentos) continue; // el servidor la rechazó varias veces: queda guardada

        try {
          final r = await api.subirArchivo('mi/grabaciones', audio, _campos(meta)) as Map<String, dynamic>;
          // El servidor recalculó la huella: recién si coincide se borra la copia del celular
          if (r['sha256'] == meta['sha256']) {
            await _borrar(audio);
            subidas++;
          }
        } on ApiError catch (e) {
          if (e.sinConexion || e.status == 401 || (e.status ?? 0) >= 500 || e.status == 413) break; // luego
          if (e.codigo == 'FUERA_DE_JORNADA') {
            await _borrar(audio); // no debía grabarse: no se guarda
          } else if (e.codigo != 'HUELLA_NO_COINCIDE') {
            // Datos que el servidor no acepta: se reintenta unas veces y luego se deja de insistir
            meta['intentos'] = intentos + 1;
            await File('${audio.path}.json').writeAsString(jsonEncode(meta));
          }
          // HUELLA_NO_COINCIDE: llegó cortado; se reintenta en la próxima vuelta
        }
      }
    } finally {
      _subiendo = false;
    }
    return subidas;
  }

  static Map<String, String> _campos(Map<String, dynamic> m) => {
        'sha256': m['sha256'] as String,
        'canal': m['canal'] as String,
        'inicio': '${m['inicio']}',
        'fin': '${m['fin']}',
        if (m['direccion'] != null) 'direccion': '${m['direccion']}',
        if (m['numero'] != null) 'numero': '${m['numero']}',
        if (m['duracion_llamada_s'] != null) 'duracion_llamada_s': '${m['duracion_llamada_s']}',
        if (m['fuente'] != null) 'fuente': '${m['fuente']}',
        if (m['equipo'] != null) 'equipo': '${m['equipo']}',
      };
}
