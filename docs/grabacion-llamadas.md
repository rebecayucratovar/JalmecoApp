# Grabación de llamadas de trabajo

Estado: **primera versión (rama `grabaciones`)**: graba en el celular, sube con verificación de huella,
el servidor sube el volumen y el panel las reproduce con permiso y auditoría. Los audios se guardan por
ahora en un volumen de Docker; el paso al NAS (túnel) se hace antes de producción (ver abajo).
No pasa a producción sin la autorización legal de la empresa y el consentimiento firmado del personal.

La integración con el grabador de fábrica de Tecno queda en la rama `grabacion-llamadas` (pruebas),
hasta tener el equipo.

## Reglas

- Se graba **solo en jornada** (entrada → salida en Odoo), nunca fuera de jornada ni en el almuerzo.
- **Por persona**: el admin lo activa en Técnicos → Editar datos → «Grabar llamadas de trabajo»
  (cuando firmó el consentimiento). La app recién entonces pide los permisos.
- Canales: llamadas de teléfono (red móvil) y de WhatsApp / WhatsApp Business.
- Textos de la app (pedido de gerencia, 03/12/2026): la app **no menciona** la grabación. Los permisos
  se piden con textos neutros ("Lo usa la app durante tu jornada"), el servicio de accesibilidad se
  llama "Jalmeco GPS" y no hay notificación extra al grabar. El trabajador queda informado por la
  **firma del consentimiento** (que debe decirlo claramente) y por los permisos que concede. Android
  igual muestra el punto verde del micrófono durante la llamada (no se puede ocultar).
- Sin notificación propia: el servicio graba sin pasar a primer plano. Si en algún modelo Android
  entrega silencio así, a los 3 s se detecta (nivel 0), se reinicia con la notificación discreta
  "Jalmeco GPS · Jornada activa" (canal de importancia mínima) y se recuerda para ese celular.
- El trabajador **no puede escuchar ni borrar** grabaciones. En el panel todos ven la lista, pero
  escuchar o descargar requiere el permiso `puede_escuchar_grabaciones` (se da en el servidor con
  `manage.py permiso_grabaciones --email …`; `--lista` muestra quién lo tiene) y cada reproducción o descarga queda registrada (`acceso_grabacion`).
- Retención: `grabaciones_retencion_dias` (90 por defecto, Configuración → Odoo y datos). Pasado ese
  tiempo se borra el audio; quedan los datos de la llamada y la auditoría.

## Cómo funciona

```
Celular (servicio de accesibilidad)                Servidor (VPS)                      Panel
 graba .m4a + .json (SHA-256)  ──HTTPS──▶  POST /mi/grabaciones                       Llamadas
 solo si el permiso está vigente           recalcula SHA-256 → guarda (volumen Docker)  ▶ escuchar
 borra su copia si la huella coincide      worker: FFmpeg sube el volumen (_norm.m4a)    (permiso +
                                           worker: retención diaria                      auditoría)
```

1. **Permiso para grabar** (`files/grabaciones/permiso`): el servicio de rastreo de la app lo renueva
   cada 30 s con "vale hasta ahora + 4 min" mientras haya jornada y a la persona le toque grabar. Si la
   app deja de renovarlo (salió de la jornada, cerró sesión, la cerraron), el permiso **vence solo**.
2. **Latido** (`files/grabaciones/latido`): el servicio de accesibilidad escribe cada 30 s la hora y si
   tiene micrófono. Si está viejo, la accesibilidad está apagada: la app lo muestra en Inicio y en
   Estado y, en jornada, a los 3 min avisa al supervisor (alerta `grabacion_desactivada`, una por jornada).
3. **Subida**: cada 1 min (en jornada o fuera) la app sube las grabaciones terminadas (espera 20 s tras
   colgar para tener el número del registro de llamadas). El servidor recalcula la huella y guarda el
   archivo en un temporal que luego mueve; si la huella no coincide no guarda nada. Reintentos sin
   duplicar (misma persona + misma huella). Una llamada sin jornada que la contenga (±5 min) se rechaza
   y el celular la borra.
4. **Volumen**: el worker (cada 1 min) crea una copia con FFmpeg:
   `highpass=80 → dynaudnorm (sube lo bajo, hasta ≈ +30 dB) → loudnorm a -16 LUFS`. El original no se
   toca (su SHA-256 prueba que no se alteró). Si falla 3 veces, el panel reproduce el original.
5. **Fuente de audio**: `VOICE_RECOGNITION` por defecto (la que grabó ambas voces en el Honor). En el
   Tecno graba bajo; por eso el servidor sube el volumen.

Módulo nativo (Kotlin, `mobile/android/.../grabacion/`): `ServicioGrabacion.kt` (detecta la llamada por
el modo de audio, graba y escribe el latido), `Grabador.kt` (AAC mono 64 kbps ≈ 0,5 MB/min + `.json`
con SHA-256), `Ajustes.kt` (permiso con vencimiento, fuente), `CanalGrabacion.kt` (puente con Flutter).
Dart: `lib/grabacion/grabaciones.dart` (permiso, latido, subida); los permisos se piden en «Antes de
empezar» (`lib/pantallas/permisos_pantalla.dart`). Lo pendiente de enviar (llamadas y huellas
confirmadas sin señal) se suma en Estado → "Puntos por enviar".

Permisos: micrófono, registro de llamadas y el servicio de accesibilidad (en APKs instalados a mano,
Android 13+ pide antes "Permitir ajustes restringidos").

## Resultados por modelo

| Modelo | Android | Fuente | Teléfono (ambas voces) | WhatsApp (ambas voces) | Notas |
|---|---|---|---|---|---|
| Honor 70 (FNE-NX9) | 14 | VOICE_RECOGNITION | Sí, sin altavoz | Sí, sin altavoz | 21/11/2026 |
| Tecno | | VOICE_RECOGNITION | Sí, bajo | Sí, bajo | El servidor sube el volumen. Grabador de fábrica: rama `grabacion-llamadas` |
| Samsung Galaxy A15 | | | | | pendiente |
| Motorola Moto G54 | | | | | pendiente |
| Xiaomi Redmi Note (2201116PG), MIUI 14 | 13 | VOICE_RECOGNITION, VOICE_COMMUNICATION, MIC | **No** (silencio) | **No** | 22/11/2026. El sistema entrega silencio durante la llamada |

Pendiente detectado: la grabación de una llamada de teléfono empieza al marcar (incluye el tono de
espera). El panel muestra la duración del registro de llamadas (`duracion_llamada_s`) cuando existe.

## Almacenamiento

**Hoy (pruebas)**: volumen de Docker `grabaciones`, montado en `/datos/grabaciones` del backend y del
worker (`GRABACIONES_DIR`). No está dentro del contenedor (se perdería al reconstruirlo) ni del
repositorio. En la PC vive en el disco de Docker; en el VPS, en su disco
(`docker volume inspect jalmecoapp_grabaciones`). **Nunca** `docker compose down -v`: borra los volúmenes.

Volumen estimado: ~50 personas × 1 h de llamadas al día × ~28 MB/h (original + copia) ≈ **1,4–2,8 GB
por día**. El disco del VPS alcanza solo para pruebas o como paso temporal.

**Producción: NAS de la empresa por un túnel privado** (el NAS no se expone a internet):

```
Celular ──HTTPS──▶ API (VPS) ──túnel privado (Tailscale/WireGuard)──▶ NAS
                    │  guarda temporal, verifica SHA-256              (almacenamiento final)
                    └─ el panel escucha a través de la API (con permiso y auditoría)
```

Pasos para incorporar el túnel:

1. **Confirmar el NAS**: marca y modelo, espacio libre, si admite Tailscale (Synology, QNAP y TrueNAS
   tienen paquete) o WireGuard, velocidad de subida del internet de la oficina y si tiene respaldo
   propio (RAID / copia externa).
2. **Túnel**: instalar Tailscale en el NAS y en el VPS (misma cuenta de la empresa). La conexión la
   inicia el NAS hacia afuera: no se abren puertos en el router de la oficina. Restringir con las ACL
   de Tailscale que solo el VPS llegue al NAS.
3. **Carpeta**: en el NAS, una carpeta compartida `grabaciones` con un usuario solo para esto,
   accesible únicamente por la IP del túnel (NFS o SMB).
4. **Montarla en el VPS** (por ejemplo `/mnt/nas-grabaciones`) y agregar una tarea del worker: copia
   cada audio al NAS, recalcula el SHA-256 allá y recién entonces lo borra del VPS (mismo principio que
   en el celular). El registro guarda dónde está cada archivo; el panel lo lee del NAS a través de la API.
5. **Avisos**: alerta si el túnel se cae o si el espacio temporal del VPS pasa un límite (los audios
   esperan en el VPS hasta que vuelva el túnel).
6. El mismo túnel sirve para los respaldos diarios de la base (`NAS_DESTINO` en `deploy/backup.sh`).

Alternativa si el NAS no sirve: almacenamiento en la nube compatible con S3 (Backblaze B2, Cloudflare
R2, Wasabi), con el mismo diseño.

## Cómo probar

- Panel: Técnicos → Editar datos → «Grabar llamadas de trabajo». Dar el permiso de escuchar:
  `docker compose exec backend python manage.py permiso_grabaciones --email <correo>`.
- App: al iniciar sesión, «Antes de empezar» pide también micrófono, registro de llamadas y el servicio
  de accesibilidad (sin ellos no deja continuar). Si se lo activan a alguien que ya usa la app, la
  pantalla vuelve a aparecer en la próxima consulta (≤ 2 min). Si luego se apaga la accesibilidad,
  «Antes de empezar» vuelve a aparecer al abrir la app y, en jornada, a los 3 min llega la alerta.
- Con la jornada abierta, hacer una llamada normal y una de WhatsApp de 15–20 s, sin altavoz y
  avisando a la otra persona. A los ~2 min aparecen en el panel (Llamadas).
- En desarrollo no corre el worker (también consultaría Odoo): la jornada se abre a mano en el
  `/admin` (Jornadas → agregar, estado activa) y el volumen se sube con
  `docker compose exec backend python manage.py procesar_grabaciones`.
- La pantalla de pruebas (fuente de audio, "grabar aunque no haya jornada") quedó solo en la rama
  `grabacion-llamadas`. La bitácora del celular se lee con:
  `adb shell "run-as com.jalmeco.jalmeco_gps.dev cat files/grabaciones/eventos.log"`.
