import 'package:flutter/material.dart';

import '../tema.dart';

/// Una tarjeta con título y pasos.
class CajaPasos extends StatelessWidget {
  const CajaPasos({super.key, required this.titulo, required this.children});

  final String titulo;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(color: Colores.superficie, borderRadius: BorderRadius.circular(18)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(titulo, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
          const SizedBox(height: 12),
          ...children,
        ]),
      );
}

/// Un paso de configuración con su estado (listo / pendiente) y el botón que lo resuelve.
class PasoPermiso extends StatelessWidget {
  const PasoPermiso({
    super.key,
    required this.numero,
    required this.titulo,
    required this.texto,
    required this.listo,
    this.boton,
    this.alTocar,
    this.extra,
  });

  final int numero;
  final String titulo;
  final String texto;
  final bool listo;
  final String? boton; // sin botón = paso manual (solo instrucciones)
  final VoidCallback? alTocar;
  final Widget? extra;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            CircleAvatar(radius: 13, backgroundColor: Colores.fondo, child: Text('$numero', style: const TextStyle(fontSize: 13))),
            const SizedBox(width: 10),
            Expanded(child: Text(titulo, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600))),
            Icon(listo ? Icons.check_circle : Icons.radio_button_unchecked,
                color: listo ? Colores.exito : Colores.textoSuave, size: 22),
          ]),
          const SizedBox(height: 4),
          Text(texto, style: const TextStyle(fontSize: 13, color: Colores.textoSuave, height: 1.4)),
          if (!listo && boton != null) ...[
            const SizedBox(height: 8),
            FilledButton(
              onPressed: alTocar,
              style: FilledButton.styleFrom(backgroundColor: Colores.marino, minimumSize: const Size.fromHeight(46)),
              child: Text(boton!),
            ),
            if (extra != null) extra!,
          ],
        ]),
      );
}
