package com.jalmeco.jalmeco_gps.grabacion

import android.Manifest
import android.accessibilityservice.AccessibilityService
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.CallLog
import android.view.accessibility.AccessibilityEvent
import org.json.JSONObject
import java.io.File

/**
 * Servicio de accesibilidad que graba las llamadas de trabajo (teléfono y WhatsApp), SOLO en jornada.
 *
 * Cómo detecta una llamada: por el MODO DE AUDIO del celular, que no necesita permisos y es igual
 * en todas las marcas:
 *  - MODE_IN_CALL          → llamada de teléfono (red móvil)
 *  - MODE_IN_COMMUNICATION → llamada por internet (WhatsApp u otra app; se sabe cuál por la última
 *                            pantalla abierta, que informa la accesibilidad)
 *  - MODE_NORMAL           → terminó la llamada
 * Android solo deja grabar audio durante una llamada a un servicio de accesibilidad activo.
 */
class ServicioGrabacion : AccessibilityService() {
    private lateinit var audio: AudioManager
    private lateinit var grabador: Grabador
    private val handler = Handler(Looper.getMainLooper())
    private var modoActual = AudioManager.MODE_NORMAL
    private var ultimoPaquete: String? = null
    private var escucha: AudioManager.OnModeChangedListener? = null

    // Respaldo del aviso de cambio de modo (algunas marcas no lo envían): se revisa cada segundo
    private var vueltas = 0
    private val sondeo = object : Runnable {
        override fun run() {
            revisarModo(audio.mode)
            if (vueltas++ % 30 == 0) latido()
            handler.postDelayed(this, 1000)
        }
    }

    /**
     * Cada 30 s deja la hora y si tiene micrófono en `grabaciones/latido`. El servicio de rastreo lo
     * lee: si el latido es viejo, la accesibilidad está apagada (o Android cerró el servicio).
     */
    private fun latido() {
        try {
            val mic = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
            val f = File(Grabador.carpeta(this), "latido")
            f.parentFile?.mkdirs()
            f.writeText(JSONObject().put("t", System.currentTimeMillis()).put("microfono", mic).toString())
        } catch (_: Exception) {
        }
    }

    override fun onServiceConnected() {
        audio = getSystemService(AUDIO_SERVICE) as AudioManager
        grabador = Grabador(this)
        conectado = true
        crearCanal()
        if (Build.VERSION.SDK_INT >= 31) {
            val l = AudioManager.OnModeChangedListener { m -> handler.post { revisarModo(m) } }
            audio.addOnModeChangedListener(mainExecutor, l)
            escucha = l
        }
        handler.post(sondeo)
        Registro.anotar(this, "Servicio de grabación conectado (${Build.MANUFACTURER} ${Build.MODEL}, Android ${Build.VERSION.RELEASE})")
    }

    override fun onAccessibilityEvent(evento: AccessibilityEvent?) {
        if (evento?.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        val p = evento.packageName?.toString() ?: return
        if (p != packageName && p != "com.android.systemui") ultimoPaquete = p
    }

    override fun onInterrupt() = Unit

    override fun onDestroy() {
        if (Build.VERSION.SDK_INT >= 31) escucha?.let { audio.removeOnModeChangedListener(it) }
        handler.removeCallbacksAndMessages(null)
        if (::grabador.isInitialized) terminar()
        conectado = false
        File(Grabador.carpeta(this), "latido").delete()
        Registro.anotar(this, "Servicio de grabación detenido")
        super.onDestroy()
    }

    private fun revisarModo(modo: Int) {
        if (modo == modoActual) return
        val anterior = modoActual
        modoActual = modo
        Registro.anotar(this, "Modo de audio: ${nombreModo(anterior)} → ${nombreModo(modo)}")
        when (modo) {
            AudioManager.MODE_IN_CALL -> empezar("telefono", null)
            AudioManager.MODE_IN_COMMUNICATION -> {
                val p = ultimoPaquete
                empezar(if (p == "com.whatsapp" || p == "com.whatsapp.w4b") "whatsapp" else "voip", p)
            }
            // "Timbrando" o "normal": no hay llamada en curso. Si estaba grabando, la llamada terminó
            // (p. ej. colgó y enseguida entra otra llamada que timbra: esa se graba recién al contestar)
            else -> terminar()
        }
    }

    private fun empezar(canal: String, paquete: String?) {
        if (grabador.grabando) return // p. ej. cambio de modo dentro de la misma llamada
        if (!Ajustes.puedeGrabar(this)) {
            Registro.anotar(this, "Llamada ($canal) fuera de jornada: no se graba")
            return
        }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            Registro.anotar(this, "✖ Falta el permiso de micrófono")
            return
        }
        // Sin notificación extra (pedido de gerencia): el servicio de accesibilidad puede usar el micrófono.
        // Si en este celular Android entrega silencio sin un servicio en primer plano, se usa la
        // notificación discreta de siempre ("Jalmeco GPS · Jornada activa") y se recuerda para la próxima.
        if (Ajustes.necesitaPrimerPlano(this)) primerPlano()
        if (!grabador.iniciar(canal, paquete, Ajustes.fuente(this))) return
        if (!Ajustes.necesitaPrimerPlano(this)) {
            grabador.amplitud() // la primera lectura siempre es 0: pone el contador en cero
            handler.postDelayed({ revisarSilencio(canal, paquete) }, 3000)
        }
    }

    /** A los 3 s: si llega silencio absoluto, Android bloquea el micrófono sin primer plano. */
    private fun revisarSilencio(canal: String, paquete: String?) {
        if (!grabador.grabando || grabador.canal != canal) return
        val nivel = grabador.amplitud()
        if (nivel > 0) {
            Registro.anotar(this, "Micrófono con audio sin notificación (nivel $nivel)")
            return
        }
        Registro.anotar(this, "⚠ Silencio sin primer plano: se usa la notificación de la jornada desde ahora")
        Ajustes.setNecesitaPrimerPlano(this, true)
        grabador.descartar()
        primerPlano()
        grabador.iniciar(canal, paquete, Ajustes.fuente(this))
    }

    private fun primerPlano() {
        try {
            val aviso = notificacion()
            if (Build.VERSION.SDK_INT >= 30) {
                startForeground(ID_AVISO, aviso, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            } else {
                startForeground(ID_AVISO, aviso)
            }
        } catch (e: Exception) {
            Registro.anotar(this, "⚠ No se pudo pasar a primer plano: ${e.javaClass.simpleName} ${e.message ?: ""}")
        }
    }

    private fun terminar() {
        val canal = grabador.canal
        val archivo = grabador.detener()
        try {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } catch (_: Exception) {
        }
        // El registro de llamadas se escribe unos segundos después de colgar
        if (archivo != null && canal == "telefono") handler.postDelayed({ completarConRegistro(archivo) }, 3000)
    }

    /** Agrega número, dirección (entrante/saliente) y duración según el registro de llamadas. */
    private fun completarConRegistro(audio: File) {
        val json = File(audio.path + ".json")
        if (!json.exists()) return
        if (checkSelfPermission(Manifest.permission.READ_CALL_LOG) != PackageManager.PERMISSION_GRANTED) {
            Registro.anotar(this, "Sin permiso de registro de llamadas: se guarda sin número")
            return
        }
        try {
            val meta = JSONObject(json.readText())
            val desde = meta.getLong("inicio") - 120_000
            contentResolver.query(
                CallLog.Calls.CONTENT_URI,
                arrayOf(CallLog.Calls.NUMBER, CallLog.Calls.TYPE, CallLog.Calls.DURATION),
                "${CallLog.Calls.DATE} >= ?",
                arrayOf(desde.toString()),
                "${CallLog.Calls.DATE} DESC",
            )?.use { c ->
                if (c.moveToFirst()) {
                    meta.put("numero", c.getString(0) ?: "")
                    meta.put("direccion", when (c.getInt(1)) {
                        CallLog.Calls.INCOMING_TYPE -> "entrante"
                        CallLog.Calls.OUTGOING_TYPE -> "saliente"
                        CallLog.Calls.MISSED_TYPE -> "perdida"
                        CallLog.Calls.REJECTED_TYPE -> "rechazada"
                        else -> "otra"
                    })
                    meta.put("duracion_llamada_s", c.getLong(2))
                    json.writeText(meta.toString())
                }
            }
        } catch (e: Exception) {
            Registro.anotar(this, "⚠ No se pudo leer el registro de llamadas: ${e.message}")
        }
    }

    private fun crearCanal() {
        val nm = getSystemService(NotificationManager::class.java)
        nm.deleteNotificationChannel("grabacion") // canal anterior (versiones de prueba)
        // Mínima importancia: sin sonido, sin ícono en la barra; solo si este celular la necesita
        val canal = NotificationChannel(CANAL, "Servicio de la app", NotificationManager.IMPORTANCE_MIN).apply {
            description = "Mantiene la app activa durante tu jornada"
            setShowBadge(false)
        }
        nm.createNotificationChannel(canal)
    }

    /** Igual que la del seguimiento: no menciona la grabación. */
    private fun notificacion(): Notification =
        Notification.Builder(this, CANAL)
            .setSmallIcon(applicationInfo.icon)
            .setContentTitle("Jalmeco GPS")
            .setContentText("Jornada activa")
            .setOngoing(true)
            .build()

    companion object {
        private const val CANAL = "servicio_jornada"
        private const val ID_AVISO = 7101

        /** El sistema conectó el servicio (la accesibilidad está activa y funcionando). */
        @Volatile
        var conectado = false
            private set

        fun nombreModo(m: Int) = when (m) {
            AudioManager.MODE_NORMAL -> "normal"
            AudioManager.MODE_RINGTONE -> "timbrando"
            AudioManager.MODE_IN_CALL -> "llamada"
            AudioManager.MODE_IN_COMMUNICATION -> "llamada por internet"
            4 -> "filtrando llamada"
            else -> "modo $m"
        }
    }
}
