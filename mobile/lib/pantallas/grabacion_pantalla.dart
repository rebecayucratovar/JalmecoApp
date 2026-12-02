import 'dart:async';

import 'package:flutter/material.dart';

import '../grabacion/grabacion_nativa.dart';
import '../tema.dart';
import '../widgets/pasos_grabacion.dart';

/// Activar la grabación de llamadas de trabajo (solo a quien el administrador se la activó).
/// La persona NO puede escuchar ni borrar las grabaciones: se suben solas al servidor.
class GrabacionPantalla extends StatefulWidget {
  const GrabacionPantalla({super.key});

  @override
  State<GrabacionPantalla> createState() => _GrabacionPantallaState();
}

class _GrabacionPantallaState extends State<GrabacionPantalla> with WidgetsBindingObserver {
  EstadoGrabacion? _estado;
  String? _error;
  Timer? _refresco;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _cargar();
    _refresco = Timer.periodic(const Duration(seconds: 3), (_) => _cargar());
  }

  @override
  void dispose() {
    _refresco?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _cargar(); // al volver de Ajustes
  }

  Future<void> _cargar() async {
    try {
      final e = await GrabacionNativa.estado();
      if (!mounted) return;
      setState(() {
        _estado = e;
        _error = null;
      });
    } catch (e) {
      if (mounted) setState(() => _error = 'No se pudo leer el estado de la grabación.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final e = _estado;
    return Scaffold(
      appBar: AppBar(title: const Text('Grabación de llamadas'), backgroundColor: Colores.fondo),
      backgroundColor: Colores.fondo,
      body: e == null
          ? Center(child: Text(_error ?? 'Cargando…'))
          : ListView(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
              children: [
                _Resumen(listo: e.listo && e.servicioConectado),
                const SizedBox(height: 16),
                CajaPasos(titulo: 'Permisos · ${e.pasosListos} de 3 listos', children: [
                  PasoPermiso(
                    numero: 1,
                    titulo: 'Micrófono',
                    texto: 'Para grabar el audio de la llamada.',
                    listo: e.microfono,
                    boton: 'Permitir',
                    alTocar: () => GrabacionNativa.pedirPermiso('microfono').then((_) => _cargar()),
                  ),
                  PasoPermiso(
                    numero: 2,
                    titulo: 'Registro de llamadas',
                    texto: 'Para guardar el número y si la llamada fue entrante o saliente.',
                    listo: e.registro,
                    boton: 'Permitir',
                    alTocar: () => GrabacionNativa.pedirPermiso('registro').then((_) => _cargar()),
                  ),
                  PasoPermiso(
                    numero: 3,
                    titulo: 'Servicio de accesibilidad',
                    texto: 'Ajustes → Accesibilidad → «Grabación de llamadas de trabajo» → Activar.\n'
                        'Si dice «ajuste restringido»: Ajustes → Apps → Jalmeco GPS → ⋮ → '
                        'Permitir ajustes restringidos, y vuelve a intentarlo.',
                    listo: e.accesibilidad,
                    boton: 'Abrir accesibilidad',
                    alTocar: GrabacionNativa.abrirAccesibilidad,
                    extra: TextButton(
                        onPressed: GrabacionNativa.abrirAjustesApp, child: const Text('Abrir ajustes de la app')),
                  ),
                ]),
                const SizedBox(height: 16),
                CajaPasos(titulo: 'Que no se detenga', children: [
                  Text(
                    e.marcaAgresiva
                        ? 'En este celular el ahorro de batería puede cerrar la app y apagar la grabación. '
                            'Haz también estos pasos.'
                        : 'Recomendado: así el ahorro de batería no detiene la grabación.',
                    style: const TextStyle(fontSize: 13, color: Colores.textoSuave, height: 1.4),
                  ),
                  const SizedBox(height: 12),
                  PasoPermiso(
                    numero: 4,
                    titulo: 'Ahorro de batería: Sin restricciones',
                    texto: 'En la pantalla que se abre, elige «Sin restricciones».',
                    listo: e.bateriaSinRestricciones,
                    boton: 'Abrir ahorro de batería',
                    alTocar: GrabacionNativa.abrirAhorroBateria,
                  ),
                  if (e.marcaAgresiva)
                    PasoPermiso(
                      numero: 5,
                      titulo: 'Inicio automático',
                      texto: 'Busca «Jalmeco GPS» en la lista y actívalo. (El celular no informa si ya está '
                          'activo: revísalo tú.)',
                      listo: false,
                      boton: 'Abrir inicio automático',
                      alTocar: GrabacionNativa.abrirInicioAutomatico,
                    ),
                ]),
                const SizedBox(height: 16),
                const _Reglas(),
              ],
            ),
    );
  }
}

class _Resumen extends StatelessWidget {
  const _Resumen({required this.listo});

  final bool listo;

  @override
  Widget build(BuildContext context) {
    final color = listo ? Colores.exito : Colores.aviso;
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.1),
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: color.withValues(alpha: 0.4)),
      ),
      child: Row(children: [
        Icon(listo ? Icons.mic : Icons.mic_off, color: color, size: 28),
        const SizedBox(width: 12),
        Expanded(
          child: Text(
            listo
                ? 'Grabación activa. Se graban tus llamadas solo durante la jornada.'
                : 'Falta activar la grabación. Completa los pasos de abajo.',
            style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600, height: 1.35),
          ),
        ),
      ]),
    );
  }
}

class _Reglas extends StatelessWidget {
  const _Reglas();

  @override
  Widget build(BuildContext context) => const CajaPasos(titulo: 'Cómo funciona', children: [
        Text(
          '• Se graban las llamadas de teléfono y de WhatsApp solo entre tu entrada y tu salida '
          '(no en el almuerzo ni fuera de jornada).\n'
          '• Mientras se graba verás el aviso «Grabando llamada como respaldo».\n'
          '• Las grabaciones se envían solas a la empresa y se borran de tu celular.\n'
          '• Solo personal autorizado puede escucharlas, y queda registrado quién lo hizo.',
          style: TextStyle(fontSize: 14, height: 1.5),
        ),
      ]);
}
