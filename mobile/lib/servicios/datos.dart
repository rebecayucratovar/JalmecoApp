import 'dart:async';

import 'package:flutter/foundation.dart';

import '../modelos/estado_jornada.dart';
import '../modelos/perfil.dart';
import '../rastreo/motor.dart';
import 'agenda_huellas.dart';
import 'api.dart';

export 'agenda_huellas.dart' show VerificacionPendiente;

/// Estado de la jornada y perfil del técnico para las pantallas.
///
/// Consulta GET /mi/estado cada 30 s mientras la app está al frente (la jornada la abre o
/// cierra Odoo, así que la app debe enterarse sola). Sin conexión conserva lo último recibido.
class Datos extends ChangeNotifier {
  Datos(this.api, {this.intervalo = const Duration(seconds: 30), this.leerBateria, AgendaHuellas? agenda})
      : agenda = agenda ?? AgendaMemoria();

  final Api api;
  final Duration intervalo;
  final Future<int?> Function()? leerBateria;

  /// Huellas programadas y confirmaciones sin señal (las comparte con el servicio de rastreo).
  final AgendaHuellas agenda;

  EstadoJornada? estado;
  Perfil? perfil;
  bool enLinea = true;
  DateTime? actualizadoEn; // última respuesta correcta del servidor
  String? error; // mensaje si la última consulta falló
  EstadoRastreo? rastreo; // lo informa el servicio de rastreo (puntos por enviar, GPS)
  VerificacionPendiente? verificacion;
  int? bateria;

  Timer? _timer;
  bool _consultando = false;
  bool _cerrado = false;

  /// Empieza (o reanuda) el sondeo.
  void iniciar() {
    _timer?.cancel();
    _timer = Timer.periodic(intervalo, (_) => actualizar());
    actualizar();
    if (perfil == null) cargarPerfil();
  }

  /// Pausa el sondeo (app en segundo plano: ahorra batería y datos).
  void pausar() {
    _timer?.cancel();
    _timer = null;
  }

  Future<void> actualizar() async {
    if (_consultando) return;
    _consultando = true;
    try {
      final j = await api.get('mi/estado') as Map<String, dynamic>;
      estado = EstadoJornada.fromJson(j);
      // El admin activó o quitó la grabación de llamadas: la pantalla de permisos lo sigue
      if ((api.sesion.tecnico?['grabar_llamadas'] == true) != estado!.grabarLlamadas) {
        api.sesion.actualizarTecnico({'grabar_llamadas': estado!.grabarLlamadas});
      }
      await _actualizarVerificacion();
      bateria = await _bateria();
      enLinea = true;
      actualizadoEn = DateTime.now();
      error = null;
    } on ApiError catch (e) {
      enLinea = !e.sinConexion;
      error = e.mensaje;
      // Sin señal: la huella programada para ahora se pide igual (se envía al volver la conexión)
      if (e.sinConexion) {
        final local = await agenda.pendienteAhora(DateTime.now());
        if (local != null && verificacion?.id != local.id) verificacion = local;
      }
    } finally {
      _consultando = false;
    }
    _avisar();
  }

  Future<void> _actualizarVerificacion() async {
    final v = estado?.ultimaVerificacion;
    final confirmadas = {for (final r in await agenda.respuestas()) r.id};
    if (v == null || !v.pendiente || confirmadas.contains(v.id)) {
      verificacion = null;
    } else if (verificacion?.id != v.id) {
      // El plazo lo da el servidor en segundos: no depende de que el reloj del celular esté bien.
      verificacion = VerificacionPendiente(v.id, DateTime.now().add(Duration(seconds: v.segundosRestantes!)));
    }
  }

  /// La pantalla de verificación la respondió (o venció): no volver a pedirla.
  void verificacionTerminada() {
    verificacion = null;
    _avisar();
  }

  Future<int?> _bateria() async {
    try {
      return await leerBateria?.call();
    } catch (_) {
      return null;
    }
  }

  /// Datos que envía el servicio de rastreo (ver EstadoRastreo.aMapa).
  void recibirDelServicio(Object datos) {
    final r = EstadoRastreo.deMapa(datos);
    if (r == null) return;
    rastreo = r;
    _avisar();
  }

  Future<void> cargarPerfil() async {
    try {
      perfil = Perfil.fromJson(await api.get('mi/perfil') as Map<String, dynamic>);
      _avisar();
    } on ApiError catch (_) {
      // Se reintenta al volver a abrir el Perfil.
    }
  }

  void _avisar() {
    if (!_cerrado) notifyListeners();
  }

  @override
  void dispose() {
    _cerrado = true;
    _timer?.cancel();
    super.dispose();
  }
}
