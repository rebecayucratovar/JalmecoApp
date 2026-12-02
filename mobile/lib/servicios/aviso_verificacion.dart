import 'package:alarma_fuerte/alarma_fuerte.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';

/// "Confirma tu identidad" como ALARMA: el tono lo pone [AlarmaFuerte] (canal de alarma, volumen al
/// máximo, suena aunque el celular esté en vibración: en mantenimiento hay mucho ruido) y la
/// notificación vibra fuerte y se muestra en pantalla completa aunque el celular esté bloqueado.
/// Al tocarla se abre la app, que muestra la verificación. Se quita sola al vencer el plazo.
/// Si la alarma fuerte no puede sonar, la notificación usa su propio tono (canal anterior).
class AvisoVerificacion {
  static const _id = 7001;
  static final _plugin = FlutterLocalNotificationsPlugin();
  static bool _listo = false;

  static Future<void> _iniciar() async {
    if (_listo) return;
    await _plugin.initialize(
      settings: const InitializationSettings(android: AndroidInitializationSettings('@mipmap/ic_launcher')),
    );
    _listo = true;
  }

  static Future<void> mostrar(int segundosRestantes) async {
    try {
      await _iniciar();
      final minutos = (segundosRestantes / 60).ceil();
      final conTono = await AlarmaFuerte.sonar(segundos: segundosRestantes);
      await _plugin.show(
        id: _id,
        title: 'Confirma tu identidad',
        body: 'Toca para verificar con tu huella. Tienes $minutos min.',
        notificationDetails: NotificationDetails(
          android: AndroidNotificationDetails(
            // Android no deja cambiar el sonido de un canal ya creado: canal sin sonido cuando suena
            // la alarma fuerte; si no, el anterior con el tono de alarma de la notificación.
            conTono ? 'verificacion_huella' : 'verificacion_alarma',
            'Verificación de identidad',
            channelDescription: 'Alarma para confirmar tu identidad con la huella durante la jornada.',
            importance: Importance.max,
            priority: Priority.max,
            category: AndroidNotificationCategory.alarm,
            playSound: !conTono,
            sound: conTono ? null : const UriAndroidNotificationSound('content://settings/system/alarm_alert'),
            audioAttributesUsage: AudioAttributesUsage.alarm,
            enableVibration: true,
            vibrationPattern: Int64List.fromList([0, 900, 500, 900, 500, 900]),
            // FLAG_INSISTENT (4): el sonido se repite hasta que la toque o venza
            additionalFlags: Int32List.fromList([4]),
            fullScreenIntent: true, // pantalla completa con el celular bloqueado
            visibility: NotificationVisibility.public,
            // Desaparece sola cuando vence el plazo
            timeoutAfter: segundosRestantes * 1000,
          ),
        ),
      );
    } catch (e) {
      debugPrint('No se pudo mostrar el aviso de verificación: $e');
    }
  }

  static Future<void> quitar() async {
    await AlarmaFuerte.detener();
    try {
      await _iniciar();
      await _plugin.cancel(id: _id);
    } catch (_) {}
  }
}

/// Notificación de ALTA prioridad "Activa tu ubicación": suena una vez y queda fija mientras la
/// ubicación esté apagada en jornada. Si no la activa en unos minutos, se avisa al supervisor.
class AvisoUbicacion {
  static const _id = 7002;

  static Future<void> mostrar() async {
    try {
      await AvisoVerificacion._iniciar();
      await AvisoVerificacion._plugin.show(
        id: _id,
        title: 'Activa tu ubicación',
        body: 'Tu jornada empezó y la ubicación del celular está apagada. Actívala para no generar '
            'un aviso a tu supervisor.',
        notificationDetails: const NotificationDetails(
          android: AndroidNotificationDetails(
            'ubicacion',
            'Ubicación apagada',
            channelDescription: 'Aviso cuando la ubicación está apagada durante la jornada.',
            importance: Importance.max,
            priority: Priority.high,
            category: AndroidNotificationCategory.reminder,
            ongoing: true, // no se puede descartar: se quita sola al activar la ubicación
            onlyAlertOnce: true,
          ),
        ),
      );
    } catch (e) {
      debugPrint('No se pudo mostrar el aviso de ubicación: $e');
    }
  }

  static Future<void> quitar() async {
    try {
      await AvisoVerificacion._iniciar();
      await AvisoVerificacion._plugin.cancel(id: _id);
    } catch (_) {}
  }
}
