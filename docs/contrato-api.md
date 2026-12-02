# Contrato de la API — Jalmeco GPS

Define los endpoints que conectan el **backend** (Django) con la **app móvil** y el
**panel web**. Es el acuerdo para que los 3 trabajen en paralelo.

## Convenciones

- **Base URL:** `/api/v1`
- **Autenticación:** JWT. Enviar en cada petición protegida el encabezado
  `Authorization: Bearer <access_token>`.
- **Formato:** JSON. Fechas en ISO 8601 con zona horaria (ej. `2026-11-07T11:30:00-04:00`).
- **Coordenadas:** decimales `lat` y `lng` (no WKB). El backend las convierte a/desde PostGIS.
- **Errores:** `{ "error": "mensaje legible", "codigo": "CODIGO_OPCIONAL" }` con el código HTTP
  correspondiente (400, 401, 403, 404, 422…).

---

## 1. Autenticación

### POST /auth/admin/login
Login del administrador (panel web).
```
→ { "email": "carla@jalmeco.com.bo", "password": "••••••" }
← { "access": "jwt…", "refresh": "jwt…", "admin": { "id": 1, "nombre": "Carla Rojas", "email": "…", "puede_escuchar_grabaciones": false } }
```

### POST /auth/tecnico/login
Login del técnico (app móvil).
```
→ { "usuario": "jmartinez", "pin": "292317" }
← { "access": "jwt…", "refresh": "jwt…", "tecnico": { …resumen técnico… } }
```
- `usuario` acepta el **usuario de Odoo o el código JAL-XXXX** (sin distinguir mayúsculas).
  Si la persona no tiene usuario en Odoo, su usuario es el código.
- Un técnico "Sin PIN" (el admin aún no lo generó) no puede entrar → 401.

### POST /auth/refresh
```
→ { "refresh": "jwt…" }   ← { "access": "jwt…" }
```
- Access dura 60 min y refresh 30 días (configurable). Credenciales o tokens inválidos → 401.
- Límite de intentos: 10 por hora **por persona** (usuario y código cuentan juntos) y 60 por
  minuto por IP → 429 `DEMASIADOS_INTENTOS`.

---

## 2. Objetos reutilizados

**TecnicoResumen** (para mapa, lista y fichas):
```
{
  "id": 12, "codigo": "JAL-1047", "nombre": "Marco Antonio Condori",
  "cargo": "Supervisor de campo", "foto_url": "…",
  "estado_actual": "en_trayecto",      // fuera_jornada | en_trayecto | en_parada | sin_conexion | ubicacion_apagada
  "ultima_lat": -16.5412, "ultima_lng": -68.0790, "ultima_bateria": 91,
  "ultima_velocidad": 28.4,             // km/h, del último punto
  "ultima_actualizacion": "2026-11-07T11:30:05-04:00",
  "celular_modelo": "Motorola G54", "celular_numero": "+591 720 11873"
}
```
- `celular_modelo` / `celular_numero`: celular **asignado** por la empresa (los carga el admin).
  El equipo **detectado** por la app (`equipo_modelo`) se ve en el detalle del técnico.

---

## 3. Endpoints de la APP MÓVIL (rol técnico)

### GET /mi/estado
Estado de la jornada actual (para la pantalla Inicio).
```
← {
    "en_jornada": true,
    "jornada": { "inicio": "2026-11-07T08:02:00-04:00", "horario": "08:00–18:00" },
    "en_pausa_almuerzo": false,
    "franja_almuerzo": null,          // sin franja fija (siempre null; se mantiene por compatibilidad)
    "resumen_hoy": { "tiempo_jornada_min": 263, "distancia_km": 37.4 },
    "rastreo": { "distancia_m": 25, "intervalo_seg": 120 },
    "grabar_llamadas": true,       // graba llamadas solo si esto es true Y hay jornada activa
    "ultima_verificacion": { "id": 88, "segundos_restantes": null,
                             "solicitada_en": "…11:30…", "respondida_en": "…11:31…",
                             "resultado": "exito" }        // o null; pendiente | exito | no_realizada
  }
```
- `jornada` es `null` si no hay jornada activa. `horario` sale de la configuración (horario laboral).
- `en_pausa_almuerzo` / `franja_almuerzo`: siempre `false` / `null`. Ya no hay franja fija: el
  almuerzo es el hueco entre la salida y la entrada marcadas en Odoo (fuera de jornada). Se
  mantienen por compatibilidad con las apps ya instaladas.
- `resumen_hoy.tiempo_jornada_min`: minutos de las jornadas de hoy (la activa cuenta hasta ahora).
- `resumen_hoy.distancia_km`: kilómetros **recorridos** hoy (suma de tramos entre puntos
  consecutivos; ignora puntos con precisión peor que 50 m). No es la distancia en línea recta.
- `rastreo`: cómo debe capturar la app (configurable en el panel). Un punto cada vez que se
  mueve `distancia_m` metros **o** cada `intervalo_seg` segundos si está quieto (para que el
  panel sepa que sigue conectado). La app lo relee en cada sondeo.
- `ultima_verificacion.segundos_restantes`: solo si está `pendiente` y vigente. La app arma la
  cuenta regresiva con este número (no con su reloj) y muestra el aviso "Confirma tu identidad".
  Las vencidas se cierran como `no_realizada` con alerta (worker cada minuto:
  `cerrar_verificaciones_vencidas`; mi/estado también lo hace para quien consulta).

### POST /mi/ubicaciones
Enviar puntos GPS (en lote; soporta los acumulados offline).
```
→ { "puntos": [
     { "lat": -16.5412, "lng": -68.0790, "precision_m": 8.0, "velocidad": 12.5,
       "bateria": 90, "registrado_en": "2026-11-07T11:30:00-04:00" }, … ] }
← { "recibidos": 12, "rechazados": 0 }   // rechazados: fuera de jornada
```
- `velocidad` en **km/h** (geolocator entrega m/s: la app multiplica × 3.6).
- Máximo 1000 puntos por lote. Cada punto se valida por separado: uno malo no invalida el lote.
- Cada punto se liga a la jornada que contiene su `registrado_en`, **aunque esa jornada ya se
  haya cerrado** (puntos offline que llegan al reconectar). Se rechaza si no cae en ninguna
  jornada, si tiene datos inválidos o si está más de 5 min en el futuro.
- Solo los puntos de la jornada **activa** actualizan la última posición/estado (mapa en vivo).

### PUT /mi/dispositivo
Equipo detectado por la app (`device_info_plus` + Android ID). Llamar al iniciar sesión y al
abrir la app.
```
→ { "equipo_id": "9774d56d682e549c", "equipo_modelo": "samsung SM-A155F" }
← { "ok": true, "cambio_equipo": false }
```
- Primera vez (sin equipo registrado): se guarda, sin alerta.
- Si ya había otro `equipo_id` → se registra el nuevo y se crea la alerta **`cambio_equipo`**
  (crítica): cambio de celular o intento de usar otro equipo para evadir el GPS.
- El IMEI no se usa (Android 10+ no lo permite).

### POST /mi/seguimiento-detenido
La app avisa que va a dejar de rastrear. Solo crea alerta si hay jornada activa.
```
→ { "motivo": "cerro_sesion" }   // cerro_sesion | permiso_revocado | gps_apagado | grabacion_apagada
← { "ok": true, "alerta_creada": true }
```
- En jornada: alerta **`seguimiento_detenido`** crítica. `gps_apagado`: la app lo envía recién si la
  ubicación sigue apagada **5 min** después de avisarle al trabajador con una notificación.
- Fuera de jornada, `cerro_sesion`: la misma alerta como **advertencia** ("no registrará su próxima
  jornada"), una cada 12 h. `gps_apagado` y `permiso_revocado` fuera de jornada: sin alerta.
- `preaviso: true` (solo `gps_apagado`, en jornada): sin alerta; el panel muestra al técnico como
  `ubicacion_apagada` al instante. Vuelve a su estado normal con el próximo punto GPS.
- Al cerrar sesión, llamarlo **antes** de borrar el token.
- `grabacion_apagada`: la grabación de llamadas lleva 3 min desactivada en jornada (accesibilidad
  apagada o sin micrófono) y a la persona le toca grabar → alerta **`grabacion_desactivada`**
  (advertencia), una por jornada.

El login del técnico (`tecnico` en la respuesta) incluye `grabar_llamadas`: la app pide esos permisos en
«Antes de empezar» junto con los de ubicación.

### POST /mi/grabaciones  (multipart)
Sube una grabación de llamada. Solo se graba en jornada; el celular borra su copia **solo** si la
huella de la respuesta coincide con la suya.
```
→ archivo (.m4a), sha256, canal (telefono | whatsapp | voip), inicio, fin (ms desde 1970),
  direccion? (entrante | saliente), numero?, duracion_llamada_s?, fuente?, equipo?, equipo_id?
← 201 { "id": 12, "sha256": "…", "duplicada": false }   // 200 + duplicada: true si ya estaba
```
- El servidor recalcula el SHA-256: distinto → 400 `HUELLA_NO_COINCIDE` (no guarda nada; reintentar).
- Sin jornada que contenga la llamada (±5 min) → 422 `FUERA_DE_JORNADA` (el celular la borra).
- Máximo 80 MB. El worker crea una copia con el volumen normalizado (FFmpeg); el original no se toca.

### GET /mi/verificacion-pendiente
¿Hay una verificación de huella vigente? (la app también la recibe por notificación).
```
← { "pendiente": true, "verificacion_id": 88, "solicitada_en": "…11:30:00…",
    "vence_en": "…11:33:00…", "limite_min": 3 }          // o { "pendiente": false }
```

### POST /mi/verificaciones/{id}/responder
Resultado tras pasar la huella en el celular (`local_auth` en modo **solo biometría**).
```
→ { "resultado": "exito", "lat": -16.5412, "lng": -68.0790 }   ← { "ok": true }
```
- `lat`/`lng` opcionales: dónde estaba al confirmar (se ve en el panel).
- Solo se envía `exito`. Si no responde a tiempo, el worker la marca `no_realizada` y alerta.
- 409 `YA_RESPONDIDA` si ya fue respondida · 409 `VERIFICACION_VENCIDA` si pasó el límite ·
  404 si no es suya.

### GET /mi/perfil
Datos del técnico y políticas (pantalla Perfil).
```
← { "tecnico": { "id": 1, "codigo": "JAL-1047", "usuario": "jmartinez", "nombre": "…",
                 "cargo": "…", "foto_url": null, "celular_modelo": "Samsung A15",
                 "celular_numero": "+591 712 34567", "equipo_modelo": "samsung SM-A155F" },
    "politicas": { "horario": "08:00–18:00", "franja_almuerzo": null,
                   "retencion_meses": 12, "verificaciones_por_dia": 2,
                   "rastreo": { "distancia_m": 25, "intervalo_seg": 120 } } }
```

---

## 4. Endpoints del PANEL ADMIN (rol administrador)

### GET /mapa-en-vivo
Todo el personal activo (el panel lo consulta cada ~10 s).
```
← { "actualizado_en": "…", "tecnicos": [ TecnicoResumen + { "jornada_inicio": "…" | null }, … ] }
```
- En jornada: con su última posición, batería y velocidad.
- Fuera de jornada: `estado_actual: "fuera_jornada"` y **sin** `ultima_lat/lng/bateria/velocidad/
  actualizacion` (null): fuera de la jornada no se muestra dónde estuvo (privacidad).

### GET /dashboard
Resumen de Inicio (el panel lo consulta cada 30 s; las últimas alertas salen de `/alertas/resumen`
y el mapa chico de `/mapa-en-vivo`).
```
← { "actualizado_en": "…",
    "personal": { "activos": 48, "en_jornada": 12, "en_trayecto": 7, "en_parada": 4,
                  "sin_conexion": 1, "ubicacion_apagada": 0, "trabajaron_hoy": 14, "sin_pin": 3 },
    "alertas": { "nuevas": 2, "criticas": 1, "hoy": 5 },
    "verificaciones_hoy": { "pedidas": 10, "exito": 8, "no_realizadas": 1, "pendientes": 1 },
    "sin_conexion_min": 30,          // umbral de la alerta (para el texto de la tarjeta)
    "horas_campo": [ { "fecha": "2026-11-05", "horas": 80.5, "personas": 10 }, … ] }   // 7 días, sin almuerzo
```

### GET /tecnicos  ·  GET /tecnicos/{id}  ·  POST /tecnicos  ·  PUT /tecnicos/{id}
Lista (todo el personal, activos e inactivos), ficha, alta y edición.
```
← GET /tecnicos      { "tecnicos": [ TecnicoAdmin, … ] }
← GET /tecnicos/{id}  TecnicoAdmin
   TecnicoAdmin = TecnicoResumen + { jornada_inicio, usuario, usuario_de_odoo, activo, tiene_pin, pin_generado_en,
                  equipo_modelo, equipo_registrado_en, odoo_employee_id, creado_en, grabar_llamadas }
→ POST / PUT { "nombre", "codigo"?, "usuario"?, "cargo"?, "celular_modelo"?, "celular_numero"?, "activo"?,
               "grabar_llamadas"? }
← 201 / 200 TecnicoAdmin
```
- Fuera de jornada: sin ubicación (igual que en /mapa-en-vivo).
- PUT cambia solo los campos enviados. No hay borrado: se desactiva (`activo: false`, no puede entrar).
- `usuario` vacío = el código. Ni el usuario ni el código pueden repetirse entre personas (tampoco
  cruzados), porque el login acepta cualquiera de los dos.
- `celular_numero` se guarda como `+591 7XXXXXXX` (acepta "712 45830", "59171245830"…).
- Si la persona viene de Odoo (`odoo_employee_id`), nombre y cargo se cambian en Odoo → 400. El
  usuario también, si es el de Odoo (`usuario_de_odoo: true`); si fue generado, se puede cambiar.

### GET /odoo/empleados  ·  POST /tecnicos/importar-odoo
Empleados activos de Odoo para elegir a quién importar, e importación de los elegidos.
```
GET /odoo/empleados
← { "empleados": [ { "odoo_id": 71, "nombre": "DAVID HUAJLLIRE LAIME", "cargo": "Instalador Mecánico",
                     "departamento": "MANTENIMIENTO", "empresa": "JALMECO LTDA",
                     "usuario_odoo": null,          // login de Odoo, si tiene
                     "tecnico_id": null }, … ] }    // ya importado → id en Jalmeco GPS
POST /tecnicos/importar-odoo  → { "odoo_ids": [71, 73] }      (1–300)
← { "importados": 2, "actualizados": 0, "vinculados": 0, "nombres": ["DAVID HUAJLLIRE LAIME", …] }
```
- Nombre completo (nombres + apellidos), cargo y usuario de Odoo; sin usuario en Odoo →
  `nombre.apellido` (sin repetir). Quedan "Sin PIN".
- `vinculados`: ya estaban cargados a mano con el mismo nombre; se enlazan en vez de duplicarse.
- Después trae sus asistencias recientes: quien ya marcó entrada aparece en jornada.
- Si Odoo falla → 502 `ODOO_ERROR` con el motivo.

### POST /tecnicos/{id}/pin
Genera o reinicia el PIN (se muestra una sola vez). Guarda `pin_generado_en`.
```
← { "pin": "292317", "generado_en": "…" }
```
- En la lista/detalle: `tiene_pin` (false = "Sin PIN") y `pin_generado_en`.
- PIN al azar sin patrones fáciles (111111, 123456…). Al reiniciarlo, las sesiones abiertas con el
  PIN anterior dejan de valer: la app recibe 401 `SESION_REVOCADA` y vuelve al login.

### GET /tecnicos/{id}/recorrido?fecha=YYYY-MM-DD
El recorrido de un día (por defecto hoy, hora de La Paz) — mapa, línea de tiempo y reproducción.
```
← {
    "fecha": "2026-11-11",
    "jornadas": [ { "id": 6, "inicio": "…", "fin": "…" | null, "estado": "cerrada",
                    "cierre_automatico": false }, … ],   // true = no marcó salida
    "resumen": { "en_jornada_min": 482, "en_paradas_min": 95, "paradas": 2, "distancia_km": 14.8,
                 "puntos": 412 },
    "puntos":  [ { "lat": …, "lng": …, "hora": "…", "velocidad": 28.4, "bateria": 81 }, … ],
    "paradas": [ { "lat": …, "lng": …, "inicio": "…", "fin": "…", "duracion_min": 14,
                   // solo si hay lugares autorizados cargados:
                   "lugar": { "id": 5, "nombre": "Torre Girasoles", "tipo": "cliente_mantenimiento" } | null,
                   "cercano": { "id": 9, "nombre": "…", "distancia_m": 640 } | null,   // si está fuera (≤ 3 km)
                   "justificada": { "id": 3, "nota": "…", "por": "Ana", "en": "…" } | null }, … ],
    "pausas":  []   // ya no hay franjas fijas: el panel reconoce el almuerzo entre dos jornadas
  }
```
- `jornadas` es una lista: puede marcar entrada y salida más de una vez en el día.
- Las paradas se calculan al consultar: puntos seguidos a ≤ 100 m durante ≥ 5 min.
- Se descartan lecturas falsas del GPS (precisión peor que 100 m, "picos" que se alejan y
  vuelven, saltos de más de 180 km/h, duplicados). Un hueco de más de 20 min sin puntos corta el
  trayecto: no se dibuja ni se suma distancia a través de él (p. ej. el almuerzo).
- La distancia no cuenta el "temblor" del GPS dentro de las paradas.
- `en_jornada_min` suma el tiempo de las jornadas (el almuerzo marcado queda entre dos jornadas
  y no cuenta). Dirección de las paradas y "en sucursal": Fase 2.
- El panel arma la línea de tiempo en "pasos" (parada / tramo A → B) a partir de esto: al elegir un
  tramo se resalta solo ese pedazo del recorrido.

### GET /tecnicos/{id}/dias?mes=YYYY-MM
Días del mes con jornada (por defecto el mes actual), para el calendario del recorrido: los días
que no vienen se muestran tachados ("sin jornada").
```
← { "mes": "2026-11",
    "dias": [ { "fecha": "2026-11-10", "ubicaciones": 412 },   // fecha de la ENTRADA, hora de La Paz
              { "fecha": "2026-11-28", "ubicaciones": 0 } ] }  // jornada sin puntos (app cerrada…)
```
- `mes` inválido → 400 `DATOS_INVALIDOS`.

### GET /lugares  ·  POST /lugares  ·  PATCH /lugares/{id}  ·  DELETE /lugares/{id}
Lugares autorizados: una parada dentro del radio de un lugar activo y ubicado es "autorizada".
```
GET ← { "conteo": { "total": 640, "activos": 630, "ubicados": 590, "por_ubicar": 25, "sin_ubicacion": 15 },
        "lugares": [ { "id": 5, "nombre": "Torre Girasoles", "tipo": "cliente_mantenimiento", "ciudad": "La Paz",
                       "direccion": "Av. Arce 2000", "lat": -16.51, "lng": -68.12, "radio_m": 150, "activo": true,
                       "ubicacion": "ok",             // ok | pendiente (enlace corto por abrir) | sin_datos
                       "enlace_mapa": "https://maps.app.goo.gl/…", "origen": "odoo", "odoo_partner_id": 812,
                       "actualizado_en": "…" }, … ] }
POST/PATCH → { "nombre", "tipo", "ciudad", "direccion", "radio_m" (30–2000), "activo",
               "lat"/"lng" (null = sin ubicación)  ó  "enlace": "-16.5, -68.1" | enlace de Google Maps (también corto) }
```
- Tipos: `cliente_mantenimiento`, `cliente_instalacion`, `oficina`, `almacen`, `proveedor`, `otro`.
- Coordenadas fuera de Bolivia → 400. Sin ciudad, se deduce de las coordenadas.
- DELETE de un lugar de Odoo → 400 `LUGAR_DE_ODOO` (se desactiva; si no, se volvería a importar).

### POST /lugares/importar-odoo
Trae ya los clientes de mantenimiento e instalación de Odoo, de todas las ciudades (solo lectura de
`res.partner`; el worker lo repite cada 12 h). No pisa la ubicación corregida a mano, el radio, el tipo
ni "activo". Los enlaces cortos de Google Maps los abre el worker de a 10 por minuto.
```
← { "creados": 12, "actualizados": 620, "ubicados": 590, "por_ubicar": 25, "sin_ubicacion": 15 }
```
Error de Odoo → 502 `ODOO_ERROR`.

### GET /revision?desde=AAAA-MM-DD&hasta=AAAA-MM-DD
Ranking de paradas fuera de lugares autorizados (por defecto los últimos 7 días; máx. 31). Cuenta las
paradas de al menos `minimo_min` minutos.
```
← { "desde": "2026-11-23", "hasta": "2026-11-29", "minimo_min": 30, "lugares_ubicados": 590,
    "ranking": [ { "tecnico": { "id": 12, "nombre": "…", "cargo": "…", "codigo": "JAL-1021", "activo": true },
                   "paradas": 7, "minutos": 494, "pendientes": 5, "minutos_pendientes": 380 }, … ] }
```
- Ordenado por `minutos_pendientes` (sin justificar). `lugares_ubicados: 0` → no hay con qué comparar.

### GET /revision/tecnicos/{id}?desde=&hasta=
```
← { "desde": "…", "hasta": "…", "minimo_min": 30, "tecnico": { "id": 12, "nombre": "…", "cargo": "…" },
    "paradas": [ { "fecha": "2026-11-23", "inicio": "…", "fin": "…", "duracion_min": 88, "lat": …, "lng": …,
                   "cercano": { "id": 9, "nombre": "…", "distancia_m": 1300 } | null,
                   "justificada": { "id": 3, "nota": "Compra de repuestos", "por": "Ana", "en": "…" } | null }, … ] }
```

### POST /revision/justificar  ·  DELETE /revision/justificaciones/{id}
```
POST → { "tecnico": 12, "inicio": "…", "fin": "…", "lat": …, "lng": …, "nota": "Compra de repuestos" }
← 201 { "id": 3, "nota": "…", "por": "Ana", "en": "…" }
```
- Las paradas se recalculan al consultar: la justificación vale para la parada de esa persona que
  empiece ±5 min de `inicio`. "Agregar lugar" (POST /lugares) en cambio autoriza todas las paradas ahí.

### GET /tecnicos/{id}/historial
Lista de jornadas pasadas con resumen (fecha, horas en campo, distancia…).

### GET /tecnicos/{id}/verificaciones?fecha=YYYY-MM-DD
Verificaciones de huella del día.
```
← { "realizadas": 1, "total": 2, "items": [
     { "solicitada_en": "…11:30…", "respondida_en": "…11:31…", "resultado": "exito",
       "lat": -16.54, "lng": -68.07 }, … ] }
```

### GET /alertas
Bandeja de alertas con filtros (por defecto, los últimos 7 días; máx. 500).
```
GET /alertas?estado=nueva&tipo=sin_conexion&tecnico=12&desde=AAAA-MM-DD&hasta=AAAA-MM-DD
← { "desde": "2026-11-05", "hasta": "2026-11-11", "limitado": false,
    "conteo": { "todas": 23, "nuevas": 10, "atendidas": 13 },   // sin aplicar `estado` (pestañas)
    "alertas": [
     { "id": 5, "tecnico": { "id": 12, "nombre": "…", "codigo": "JAL-1047", "cargo": "…",
                             "celular_numero": "+591 …", "en_jornada": true },
       "tipo": "sin_conexion", "mensaje": "Sin datos del celular desde las 16:15.",
       "nivel": "advertencia", "creada_en": "…", "estado": "nueva",
       "atendida_por": null, "atendida_en": null }, … ] }
```
- Sin ubicación del técnico (el botón 📍 abre `/mapa?tecnico=12` si `en_jornada`).

Tipos: `sin_conexion`, `bateria_baja`, `verificacion_no_realizada`, `cambio_equipo`,
`seguimiento_detenido`, `salida_no_marcada`, `parada_fuera`. `sin_conexion`, `bateria_baja`,
`salida_no_marcada` y `parada_fuera` las crea el worker (parada fuera: quieto `parada_fuera_min` minutos
donde no hay un lugar autorizado, una por parada; sin lugares cargados no se crea) (sin conexión: una por cada corte, sin contar el almuerzo; batería baja: una por
jornada; salida no marcada: al cerrar sola una jornada abierta pasado el fin del horario + 2 h). En el MVP el aviso al admin es por **correo** (SMS/WhatsApp: Fase 2).

### POST /alertas/correo-prueba
Envía un correo de prueba a quienes reciben las alertas (máx. 5 por hora).
```
← { "ok": true, "destinatarios": ["carla@jalmeco.com.bo"] }
← { "ok": false, "mensaje": "Falta configurar EMAIL_* en backend/.env." | "No se pudo enviar: …" }
```

### GET /alertas/resumen
Para la campana y el menú (el panel lo consulta cada 30 s): todas las nuevas, de cualquier fecha.
```
← { "nuevas": 8, "criticas": 2, "ultimas": [ Alerta, … ] }   // las 5 más recientes
```

### POST /alertas/{id}/atender  ·  POST /alertas/atender-todas
Marca una como atendida (← la alerta) o varias: `{ "ids": [1, 2] }`; sin `ids`, todas las nuevas
(← `{ "atendidas": 2 }`). Guarda quién y cuándo.

### GET /grabaciones?desde=&hasta=&buscar=&canal=&pagina=
Llamadas grabadas (máx. 31 días; 50 por página, las más nuevas primero). `buscar`: palabras del nombre, usuario o
código de la persona (sin importar tildes) o 3+ dígitos del número; `tecnico={id}` también filtra. Todos los administradores ven
la lista; escuchar pide permiso.
```
← { "desde": "…", "hasta": "…", "total": 37, "pagina": 1, "por_pagina": 50, "puede_escuchar": true,
    "grabaciones": [ { "id": 12, "tecnico": { "id": 3, "nombre": "…", "cargo": "…" },
                       "canal": "telefono", "direccion": "saliente" | null, "numero": "+59171234567" | null,
                       "inicio": "…", "fin": "…", "duracion_s": 95, "duracion_llamada_s": 88 | null,
                       "estado": "recibida" | "lista" | "error" | "borrada", "tamano": 812345,
                       "equipo": "…", "fuente": "VOICE_RECOGNITION", "recibida_en": "…", "accesos": 2 }, … ] }
```

### GET /grabaciones/{id}/audio[?descargar=1&original=1]
El audio (`audio/mp4`), con el volumen normalizado si ya está listo. Requiere
`puede_escuchar_grabaciones` (si no → 403 `SIN_PERMISO`); cada pedido queda en `acceso_grabacion`.
Audio borrado por la retención → 410 `BORRADA`.

### GET /grabaciones/{id}/accesos
```
← { "accesos": [ { "accion": "escuchar" | "descargar", "por": "Ana", "en": "…", "ip": "…" }, … ] }
```

### GET /config  ·  PUT /config
Configuración del sistema (pantalla Configuración). `PUT` acepta solo los campos que cambian.
```
← { "horario_inicio": "08:00", "horario_fin": "18:00",
    "cierre_auto_horas": 4,           // 1–8: cerrar sola la jornada sin salida, N h tras el horario
    "verificaciones_por_dia": 2,      // 1–4: MÁXIMO por persona y día (a cada una le tocan al azar 0–máximo)
    "verificacion_limite_min": 3,     // 1–15
    "gps_distancia_m": 25,            // 5–500
    "gps_intervalo_seg": 120,         // 30–900
    "sin_conexion_min": 30,           // 3–120
    "bateria_baja_pct": 15,           // 5–50
    "parada_fuera_min": 30,           // 0 (sin alerta) o 10–240; la Revisión usa este mínimo (20 si es 0)
    "alertas_correos": "a@x.com, b@x.com",   // vacío = administradores activos
    "alertas_destinatarios": ["a@x.com", "b@x.com"],   // solo lectura: a quién llegan hoy
    "correo_activo": false,           // solo lectura: hay SMTP en backend/.env
    "retencion_meses": 12,            // 1–36
    "grabaciones_retencion_dias": 90, // 7–730: audios de llamadas
    "odoo_sync_min": 2,               // 1–10 (el panel ofrece 1, 2, 5 y 10)
    "espejo_odoo_min": 8 }            // 5–60
```
- El horario debe terminar después de empezar. Los correos se aceptan separados por coma, punto y coma o líneas
  y se guardan normalizados (máx. 10).

### GET /odoo/estado  ·  POST /odoo/probar
Estado de la integración (nunca devuelve la clave API) y prueba de conexión (solo lectura).
```
← { "url": "https://jalmeco.odoo.com", "db": "…", "usuario": null,
    "faltan": ["ODOO_USUARIO", "ODOO_API_KEY"],   // variables vacías en backend/.env
    "ultima_sync_ok": "…16:31…",
    "historial": [
      { "id": 1, "fecha": "…16:30…", "tipo": "asistencia", "resultado": "ok", "registros": 2, "mensaje": null },
      { "id": 2, "fecha": "…15:45…", "tipo": "asistencia", "resultado": "error", "registros": 0,
        "mensaje": "Tiempo de espera agotado" } ] }     // las últimas 20

POST /odoo/probar  ← { "ok": true, "version": "17.0+e", "mensaje": "Conectado como …" }
                   ← { "ok": false, "mensaje": "Usuario o clave API incorrectos…" }
```

### POST /odoo/sincronizar
Trae ya la asistencia y los datos del personal importado (sin esperar al worker).
```
← { "ok": true, "jornadas": 3, "empleados": 0 }      // cuántas cambiaron
← { "ok": false, "mensaje": "…" }
```
- Si Odoo se cae, el historial guarda el error una vez por hora (no una fila por minuto).
- El historial solo guarda corridas **con registros** o **con error**; las vacías solo pisan
  `ultima_sync_ok`. La sincronización manual llegará con la sincronización del worker.

### GET /mi-cuenta  ·  PUT /mi-cuenta  ·  POST /mi-cuenta/password
```
GET/PUT /mi-cuenta  → { nombre?, email?, password_actual? }   ← { "id": 1, "nombre": "…", "email": "…" }
   (cambiar el email exige password_actual → 400 si falta o no es correcta; máx. 10 intentos por hora)
POST /mi-cuenta/password  → { "actual": "…", "nueva": "…" }   ← { "access": "…", "refresh": "…" }
```
- La nueva contraseña pasa los validadores de Django (8+ caracteres, no común, no solo números,
  no parecida al correo). Máx. 10 intentos por hora.
- Al cambiarla, los tokens emitidos antes dejan de valer (401 `SESION_REVOCADA`) en todos los
  equipos; la respuesta trae tokens nuevos para seguir en el actual.

---

## 5. Notas

- El **mapa en vivo** usa los campos `ultima_*` del técnico (rápido); el **recorrido** lee las
  `ubicacion` de la jornada (más pesado, solo al abrir el detalle).
- El backend **rechaza** puntos fuera de jornada (por eso `rechazados`). Al marcar la salida al
  almuerzo la jornada se cierra: lo que llegue de ese hueco queda fuera.
  Los puntos offline de una jornada ya cerrada se guardan igual si su hora cae dentro de ella.
- Las verificaciones y el espejo a Odoo los dispara el **worker**, no son endpoints del panel.
- El panel refresca el mapa por **sondeo** (`GET /mapa-en-vivo` cada ~10 s).
- Cada endpoint valida el rol: un técnico solo accede a `/mi/*`; el admin a lo demás.
