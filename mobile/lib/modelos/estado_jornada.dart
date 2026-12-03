import 'rastreo.dart';

/// Lo que se muestra en el Inicio.
enum FaseJornada { activa, almuerzo, fuera }

class UltimaVerificacion {
  const UltimaVerificacion({
    required this.id,
    this.segundosRestantes,
    required this.solicitadaEn,
    this.respondidaEn,
    required this.resultado,
  });

  final int id;
  final int? segundosRestantes; // solo si está pendiente y vigente (lo calcula el servidor)
  final DateTime solicitadaEn;
  final DateTime? respondidaEn;
  final String resultado; // pendiente | exito | no_realizada

  /// Hay que pedir la huella ahora.
  bool get pendiente => resultado == 'pendiente' && (segundosRestantes ?? 0) > 0;

  factory UltimaVerificacion.fromJson(Map<String, dynamic> j) => UltimaVerificacion(
        id: (j['id'] as num).toInt(),
        segundosRestantes: (j['segundos_restantes'] as num?)?.toInt(),
        solicitadaEn: DateTime.parse(j['solicitada_en'] as String),
        respondidaEn: j['respondida_en'] == null ? null : DateTime.parse(j['respondida_en'] as String),
        resultado: j['resultado'] as String,
      );
}

/// Respuesta de GET /mi/estado (ver docs/contrato-api.md).
class EstadoJornada {
  const EstadoJornada({
    required this.enJornada,
    this.inicioJornada,
    this.horario,
    required this.enPausaAlmuerzo,
    this.almuerzoInicio,
    this.almuerzoFin,
    required this.tiempoJornadaMin,
    required this.distanciaKm,
    required this.rastreo,
    this.ultimaVerificacion,
    this.grabarLlamadas = false,
    this.programadas = const [],
    this.limiteVerificacion = const Duration(minutes: 3),
  });

  final bool enJornada;
  final DateTime? inicioJornada; // marca de ingreso en Odoo
  final String? horario; // "08:00–18:00"
  final bool enPausaAlmuerzo;
  final String? almuerzoInicio; // "12:00"
  final String? almuerzoFin; // "13:00"
  final int tiempoJornadaMin;
  final double distanciaKm;
  final Rastreo rastreo;
  final UltimaVerificacion? ultimaVerificacion;

  /// A esta persona le toca grabar las llamadas de trabajo (solo en jornada). Lo activa el admin.
  final bool grabarLlamadas;

  /// Huellas que todavía no llegaron: (id, en cuántos segundos). La app las hace sonar a esa hora
  /// aunque no tenga señal.
  final List<({int id, int enSeg})> programadas;
  final Duration limiteVerificacion;

  FaseJornada get fase {
    if (!enJornada) return FaseJornada.fuera;
    return enPausaAlmuerzo ? FaseJornada.almuerzo : FaseJornada.activa;
  }

  factory EstadoJornada.fromJson(Map<String, dynamic> j) {
    final jornada = j['jornada'] as Map<String, dynamic>?;
    final almuerzo = j['franja_almuerzo'] as Map<String, dynamic>?;
    final resumen = j['resumen_hoy'] as Map<String, dynamic>;
    final verif = j['ultima_verificacion'] as Map<String, dynamic>?;
    return EstadoJornada(
      enJornada: j['en_jornada'] as bool,
      inicioJornada: jornada == null ? null : DateTime.parse(jornada['inicio'] as String),
      horario: jornada?['horario'] as String?,
      enPausaAlmuerzo: j['en_pausa_almuerzo'] as bool,
      almuerzoInicio: almuerzo?['inicio'] as String?,
      almuerzoFin: almuerzo?['fin'] as String?,
      tiempoJornadaMin: (resumen['tiempo_jornada_min'] as num).toInt(),
      distanciaKm: (resumen['distancia_km'] as num).toDouble(),
      rastreo: Rastreo.fromJson(j['rastreo'] as Map<String, dynamic>),
      ultimaVerificacion: verif == null ? null : UltimaVerificacion.fromJson(verif),
      grabarLlamadas: j['grabar_llamadas'] == true, // falta en servidores viejos
      programadas: [
        for (final p in (j['verificaciones_programadas'] as List? ?? const []).cast<Map>())
          (id: (p['id'] as num).toInt(), enSeg: (p['en_seg'] as num).toInt()),
      ],
      limiteVerificacion: Duration(seconds: (j['verificacion_limite_seg'] as num?)?.toInt() ?? 180),
    );
  }
}
