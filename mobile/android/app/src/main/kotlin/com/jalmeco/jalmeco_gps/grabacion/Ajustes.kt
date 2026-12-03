package com.jalmeco.jalmeco_gps.grabacion

import android.content.Context
import android.media.MediaRecorder
import java.io.File

/**
 * Configuración del módulo de grabación, compartida entre la app (Flutter) y el servicio de
 * accesibilidad, que corren por separado. Regla: solo se graba EN JORNADA.
 *
 * El permiso para grabar es un archivo (`grabaciones/permiso`) con la hora hasta la que vale. Lo
 * renueva el servicio de rastreo de la app (isolate de Flutter, sin acceso a este código) cada
 * 30 s mientras hay jornada y a la persona le toca grabar. Si la app deja de renovarlo (salió de la
 * jornada, cerró sesión, la cerraron), el permiso VENCE solo: nunca se graba fuera de jornada.
 */
object Ajustes {
    private const val ARCHIVO = "grabacion"
    private const val VIGENCIA_MS = 4 * 60_000L

    /** Fuentes de audio que se pueden probar (cada marca de celular se comporta distinto). */
    val FUENTES = linkedMapOf(
        MediaRecorder.AudioSource.VOICE_RECOGNITION to "VOICE_RECOGNITION",
        MediaRecorder.AudioSource.MIC to "MIC",
        MediaRecorder.AudioSource.VOICE_COMMUNICATION to "VOICE_COMMUNICATION",
        MediaRecorder.AudioSource.CAMCORDER to "CAMCORDER",
        MediaRecorder.AudioSource.UNPROCESSED to "UNPROCESSED",
        MediaRecorder.AudioSource.VOICE_CALL to "VOICE_CALL",
    )

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(ARCHIVO, Context.MODE_PRIVATE)

    private fun archivoPermiso(ctx: Context) = File(Grabador.carpeta(ctx), "permiso")

    /** Hay permiso vigente (jornada activa y le toca grabar), según lo último que escribió la app. */
    fun enJornada(ctx: Context): Boolean = try {
        val hasta = archivoPermiso(ctx).takeIf { it.exists() }?.readText()?.trim()?.toLongOrNull() ?: 0L
        System.currentTimeMillis() < hasta
    } catch (_: Exception) {
        false
    }

    /** Lo usa la pantalla de pruebas; en el uso normal lo escribe el servicio de rastreo (Dart). */
    fun setEnJornada(ctx: Context, v: Boolean) {
        val f = archivoPermiso(ctx)
        f.parentFile?.mkdirs()
        f.writeText(if (v) (System.currentTimeMillis() + VIGENCIA_MS).toString() else "0")
    }

    /** SOLO PRUEBAS: grabar aunque no haya jornada. */
    fun ignorarJornada(ctx: Context) = prefs(ctx).getBoolean("ignorar_jornada", false)
    fun setIgnorarJornada(ctx: Context, v: Boolean) = prefs(ctx).edit().putBoolean("ignorar_jornada", v).apply()

    // VOICE_RECOGNITION: la que mejor grabó ambas voces en las pruebas (Honor); en algunos equipos
    // (p. ej. Tecno) queda bajo, y el servidor sube el volumen.
    fun fuente(ctx: Context) = prefs(ctx).getInt("fuente", MediaRecorder.AudioSource.VOICE_RECOGNITION)
    fun setFuente(ctx: Context, v: Int) = prefs(ctx).edit().putInt("fuente", v).apply()

    fun puedeGrabar(ctx: Context) = enJornada(ctx) || ignorarJornada(ctx)

    /** Este celular entrega silencio si el servicio no está en primer plano (se detecta solo). */
    fun necesitaPrimerPlano(ctx: Context) = prefs(ctx).getBoolean("necesita_primer_plano", false)
    fun setNecesitaPrimerPlano(ctx: Context, v: Boolean) = prefs(ctx).edit().putBoolean("necesita_primer_plano", v).apply()

    fun nombreFuente(fuente: Int) = FUENTES[fuente] ?: "fuente $fuente"
}
