import 'package:flutter/services.dart';

/// Tono de alarma que suena FUERTE aunque el celular esté en vibración (como el despertador):
/// usa el canal de alarma de Android y sube su volumen al máximo mientras suena; al parar lo
/// devuelve como estaba. Funciona también desde el servicio en segundo plano (es un plugin).
class AlarmaFuerte {
  static const _canal = MethodChannel('jalmeco/alarma_fuerte');

  /// Empieza a sonar (en bucle) y se detiene sola a los [segundos]. Devuelve false si no pudo.
  static Future<bool> sonar({required int segundos}) async {
    try {
      return await _canal.invokeMethod<bool>('sonar', {'segundos': segundos}) ?? false;
    } catch (_) {
      return false;
    }
  }

  static Future<void> detener() async {
    try {
      await _canal.invokeMethod('detener');
    } catch (_) {}
  }
}
