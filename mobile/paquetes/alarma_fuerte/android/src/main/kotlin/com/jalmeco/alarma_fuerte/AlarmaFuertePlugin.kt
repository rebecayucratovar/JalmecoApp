package com.jalmeco.alarma_fuerte

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Handler
import android.os.Looper
import io.flutter.embedding.engine.plugins.FlutterPlugin
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel

/**
 * Canal "jalmeco/alarma_fuerte". Se registra en cada motor de Flutter (la app y el servicio de
 * rastreo); el sonido es uno solo por proceso ([Alarma]), así que lo puede detener cualquiera.
 */
class AlarmaFuertePlugin : FlutterPlugin, MethodChannel.MethodCallHandler {
    private var canal: MethodChannel? = null
    private lateinit var ctx: Context

    override fun onAttachedToEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        ctx = binding.applicationContext
        canal = MethodChannel(binding.binaryMessenger, "jalmeco/alarma_fuerte").also { it.setMethodCallHandler(this) }
    }

    override fun onDetachedFromEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        canal?.setMethodCallHandler(null)
        canal = null
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "sonar" -> result.success(Alarma.sonar(ctx, call.argument<Int>("segundos") ?: 180))
            "detener" -> {
                Alarma.detener(ctx)
                result.success(null)
            }
            else -> result.notImplemented()
        }
    }
}

/**
 * Suena como el despertador: canal de ALARMA (Android no lo silencia en vibración), volumen de
 * alarma al máximo mientras suena y, al terminar, el volumen vuelve a como estaba.
 */
object Alarma {
    private val handler = Handler(Looper.getMainLooper())
    private var reproductor: MediaPlayer? = null
    private var volumenPrevio: Int? = null
    private var parar: Runnable? = null

    @Synchronized
    fun sonar(ctx: Context, segundos: Int): Boolean {
        if (reproductor != null) return true
        val audio = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val tono = RingtoneManager.getActualDefaultRingtoneUri(ctx, RingtoneManager.TYPE_ALARM)
            ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
            ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
            ?: return false
        volumenPrevio = audio.getStreamVolume(AudioManager.STREAM_ALARM)
        try {
            audio.setStreamVolume(AudioManager.STREAM_ALARM, audio.getStreamMaxVolume(AudioManager.STREAM_ALARM), 0)
        } catch (_: Exception) {
            // Con "No molestar" total Android no deja cambiar el volumen: suena con el que tenga
        }
        return try {
            reproductor = MediaPlayer().apply {
                setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()
                )
                setDataSource(ctx, tono)
                isLooping = true
                prepare()
                start()
            }
            parar = Runnable { detener(ctx) }.also { handler.postDelayed(it, segundos.coerceIn(5, 600) * 1000L) }
            true
        } catch (_: Exception) {
            detener(ctx)
            false
        }
    }

    @Synchronized
    fun detener(ctx: Context) {
        parar?.let { handler.removeCallbacks(it) }
        parar = null
        reproductor?.run {
            try {
                stop()
            } catch (_: Exception) {
            }
            release()
        }
        reproductor = null
        volumenPrevio?.let {
            try {
                (ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager)
                    .setStreamVolume(AudioManager.STREAM_ALARM, it, 0)
            } catch (_: Exception) {
            }
        }
        volumenPrevio = null
    }
}
