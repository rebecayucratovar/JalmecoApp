-- =====================================================================
--  Jalmeco GPS — Esquema de base de datos
--  PostgreSQL + PostGIS  ·  Sistema de seguimiento de personal en campo
--  Zona horaria de referencia: America/La_Paz
--
--  Uso: crear una base vacía y ejecutar este script completo.
--  (La tabla "tecnico" representa a TODO el personal con celular de la empresa.)
-- =====================================================================

-- Extensión geográfica: necesaria para los puntos GPS y los cálculos de distancia.
CREATE EXTENSION IF NOT EXISTS postgis;

-- ---------------------------------------------------------------------
--  administrador — usuarios del panel web
-- ---------------------------------------------------------------------
CREATE TABLE administrador (
    id             INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nombre         VARCHAR(120)  NOT NULL,
    email          VARCHAR(160)  NOT NULL UNIQUE,
    password_hash  VARCHAR(255)  NOT NULL,
    activo         BOOLEAN       NOT NULL DEFAULT TRUE,
    creado_en      TIMESTAMPTZ   NOT NULL DEFAULT now(),
    password_cambiado_en TIMESTAMPTZ,          -- sesiones anteriores dejan de valer
    puede_escuchar_grabaciones BOOLEAN NOT NULL DEFAULT FALSE  -- permiso aparte (se da en /admin)
);

-- ---------------------------------------------------------------------
--  tecnico — personal con app móvil (login con usuario/código + PIN)
-- ---------------------------------------------------------------------
CREATE TABLE tecnico (
    id                   INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    odoo_employee_id     INT          UNIQUE,         -- vínculo con hr.employee
    codigo               VARCHAR(20)  UNIQUE,         -- JAL-XXXX (de Odoo)
    nombre               VARCHAR(160) NOT NULL,
    cargo                VARCHAR(120),                -- de Odoo
    foto_url             TEXT,
    celular_modelo       VARCHAR(80),                 -- celular ASIGNADO (lo carga el admin)
    celular_numero       VARCHAR(20),                 -- +591, del Excel
    equipo_id            VARCHAR(64),                 -- equipo DETECTADO por la app (Android ID)
    equipo_modelo        VARCHAR(80),                 -- ej. "samsung SM-A155F"
    equipo_registrado_en TIMESTAMPTZ,                 -- si cambia → alerta cambio_equipo
    usuario              VARCHAR(120) NOT NULL UNIQUE, -- login (usuario de Odoo, nombre.apellido o JAL-XXXX)
    usuario_de_odoo      BOOLEAN      NOT NULL DEFAULT FALSE, -- el usuario vino de Odoo (no se edita aquí)
    pin_hash             VARCHAR(255),                -- PIN de 6 dígitos cifrado (NULL = "Sin PIN")
    pin_generado_en      TIMESTAMPTZ,
    activo               BOOLEAN      NOT NULL DEFAULT TRUE,
    grabar_llamadas      BOOLEAN      NOT NULL DEFAULT FALSE,  -- graba llamadas de trabajo (con consentimiento)
    -- Último estado (denormalizado, para que el mapa en vivo cargue rápido)
    estado_actual        VARCHAR(20)  NOT NULL DEFAULT 'fuera_jornada'
                         CHECK (estado_actual IN
                           ('fuera_jornada','en_trayecto','en_parada','sin_conexion',
                            'ubicacion_apagada')),
    ultima_lat           DOUBLE PRECISION,
    ultima_lng           DOUBLE PRECISION,
    ultima_bateria       SMALLINT     CHECK (ultima_bateria BETWEEN 0 AND 100),
    ultima_velocidad     REAL,                        -- km/h
    ultima_actualizacion TIMESTAMPTZ,
    creado_en            TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
--  jornada — de la entrada a la salida (según la asistencia de Odoo)
-- ---------------------------------------------------------------------
CREATE TABLE jornada (
    id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tecnico_id          INT          NOT NULL REFERENCES tecnico(id) ON DELETE CASCADE,
    odoo_attendance_id  BIGINT,                           -- vínculo con hr.attendance
    inicio              TIMESTAMPTZ  NOT NULL,             -- marca de entrada
    fin                 TIMESTAMPTZ,                       -- marca de salida (NULL si sigue)
    ubicacion_inicio    geography(Point, 4326),
    ubicacion_fin       geography(Point, 4326),
    estado              VARCHAR(10)  NOT NULL DEFAULT 'activa'
                        CHECK (estado IN ('activa','cerrada'))
);

-- ---------------------------------------------------------------------
--  ubicacion — cada punto GPS (la tabla que más crece)
-- ---------------------------------------------------------------------
CREATE TABLE ubicacion (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tecnico_id    INT          NOT NULL REFERENCES tecnico(id) ON DELETE CASCADE,
    jornada_id    BIGINT       REFERENCES jornada(id) ON DELETE CASCADE,
    punto         geography(Point, 4326) NOT NULL,        -- lat/lng
    precision_m   REAL,                                   -- exactitud en metros
    velocidad     REAL,                                   -- km/h
    bateria       SMALLINT     CHECK (bateria BETWEEN 0 AND 100),
    registrado_en TIMESTAMPTZ  NOT NULL,                  -- cuándo lo capturó el celular
    recibido_en   TIMESTAMPTZ  NOT NULL DEFAULT now()     -- cuándo llegó al servidor
);

-- ---------------------------------------------------------------------
--  parada — paradas calculadas (para la línea de tiempo del recorrido)
-- ---------------------------------------------------------------------
CREATE TABLE parada (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    jornada_id    BIGINT       NOT NULL REFERENCES jornada(id) ON DELETE CASCADE,
    punto         geography(Point, 4326) NOT NULL,
    inicio        TIMESTAMPTZ  NOT NULL,
    fin           TIMESTAMPTZ,
    duracion_min  INT,
    direccion     TEXT                                    -- dirección aproximada
);

-- ---------------------------------------------------------------------
--  alerta
-- ---------------------------------------------------------------------
CREATE TABLE alerta (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tecnico_id    INT          NOT NULL REFERENCES tecnico(id) ON DELETE CASCADE,
    tipo          VARCHAR(30)  NOT NULL
                  CHECK (tipo IN ('sin_conexion','bateria_baja','verificacion_no_realizada',
                                  'cambio_equipo','seguimiento_detenido',
                                  'salida_no_marcada','parada_fuera',
                                  'grabacion_desactivada')),
    mensaje       TEXT,
    nivel         VARCHAR(12)  NOT NULL DEFAULT 'advertencia'
                  CHECK (nivel IN ('info','advertencia','critico')),
    creada_en     TIMESTAMPTZ  NOT NULL DEFAULT now(),
    estado        VARCHAR(10)  NOT NULL DEFAULT 'nueva'
                  CHECK (estado IN ('nueva','atendida')),
    atendida_por  INT          REFERENCES administrador(id) ON DELETE SET NULL,
    atendida_en   TIMESTAMPTZ,
    notificada_en TIMESTAMPTZ                -- aviso por correo (NULL = falta enviar)
);

-- ---------------------------------------------------------------------
--  verificacion — verificación de identidad por huella
-- ---------------------------------------------------------------------
CREATE TABLE verificacion (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tecnico_id    INT          NOT NULL REFERENCES tecnico(id) ON DELETE CASCADE,
    jornada_id    BIGINT       REFERENCES jornada(id) ON DELETE CASCADE,
    solicitada_en TIMESTAMPTZ  NOT NULL DEFAULT now(),
    respondida_en TIMESTAMPTZ,
    resultado     VARCHAR(15)  NOT NULL DEFAULT 'pendiente'
                  CHECK (resultado IN ('pendiente','exito','no_realizada')),
    punto         geography(Point, 4326)                  -- dónde estaba al confirmar
);

-- ---------------------------------------------------------------------
--  configuracion — parámetros globales del sistema (una sola fila)
-- ---------------------------------------------------------------------
CREATE TABLE configuracion (
    id                       INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    retencion_meses          INT NOT NULL DEFAULT 12,   -- borrar datos más viejos
    grabaciones_retencion_dias INT NOT NULL DEFAULT 90 -- audios de llamadas
                             CHECK (grabaciones_retencion_dias BETWEEN 7 AND 730),
    verificaciones_por_dia   INT NOT NULL DEFAULT 2,    -- MÁXIMO de huellas por persona y día (al azar 0–N)
    verificacion_limite_min  INT NOT NULL DEFAULT 3,    -- minutos para responder
    odoo_sync_min            INT NOT NULL DEFAULT 2     -- cada cuánto leer asistencia (1–10 min)
                             CHECK (odoo_sync_min BETWEEN 1 AND 10),
    espejo_odoo_min          INT NOT NULL DEFAULT 8,    -- subir última ubicación a Odoo
    horario_inicio           TIME NOT NULL DEFAULT '08:00', -- horario laboral esperado
    horario_fin              TIME NOT NULL DEFAULT '18:00', -- (almuerzo = hueco entre salida y entrada en Odoo)
    gps_distancia_m          INT NOT NULL DEFAULT 25    -- un punto cada N metros recorridos…
                             CHECK (gps_distancia_m BETWEEN 5 AND 500),
    gps_intervalo_seg        INT NOT NULL DEFAULT 120   -- …o cada N segundos si está quieto
                             CHECK (gps_intervalo_seg BETWEEN 30 AND 900),
    cierre_auto_horas        INT NOT NULL DEFAULT 4     -- cerrar la jornada sin salida N h después del horario
                             CHECK (cierre_auto_horas BETWEEN 1 AND 8),
    sin_conexion_min         INT NOT NULL DEFAULT 30    -- alerta si no llegan datos en N min
                             CHECK (sin_conexion_min BETWEEN 3 AND 120),
    bateria_baja_pct         INT NOT NULL DEFAULT 15    -- alerta al bajar de N % (1 por jornada)
                             CHECK (bateria_baja_pct BETWEEN 5 AND 50),
    parada_fuera_min         INT NOT NULL DEFAULT 30    -- quieto N min fuera de un lugar autorizado; 0 = sin alerta
                             CHECK (parada_fuera_min = 0 OR parada_fuera_min BETWEEN 10 AND 240),
    alertas_correos          TEXT NOT NULL DEFAULT '',  -- destinatarios (coma); vacío = admins activos
    odoo_ultima_sync_ok      TIMESTAMPTZ                -- última sincronización correcta (se pisa)
);

-- ---------------------------------------------------------------------
--  sincronizacion_odoo — historial (solo corridas con registros o con error)
-- ---------------------------------------------------------------------
CREATE TABLE sincronizacion_odoo (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    fecha      TIMESTAMPTZ NOT NULL DEFAULT now(),
    tipo       VARCHAR(15) NOT NULL CHECK (tipo IN ('asistencia','empleados','lugares','espejo')),
    resultado  VARCHAR(10) NOT NULL CHECK (resultado IN ('ok','error')),
    registros  INT         NOT NULL DEFAULT 0,
    mensaje    TEXT                                     -- detalle del error
);

-- ---------------------------------------------------------------------
--  lugar — lugares autorizados (clientes de Odoo, oficina, almacén, proveedores…)
-- ---------------------------------------------------------------------
CREATE TABLE lugar (
    id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nombre           VARCHAR(200) NOT NULL,
    tipo             VARCHAR(30)  NOT NULL DEFAULT 'otro'
                     CHECK (tipo IN ('cliente_mantenimiento','cliente_instalacion','oficina','almacen','proveedor','otro')),
    ciudad           VARCHAR(60)  NOT NULL DEFAULT '',
    direccion        VARCHAR(300) NOT NULL DEFAULT '',
    punto            GEOGRAPHY(Point, 4326),            -- NULL = sin ubicación
    radio_m          SMALLINT     NOT NULL DEFAULT 150 CHECK (radio_m BETWEEN 30 AND 2000),
    activo           BOOLEAN      NOT NULL DEFAULT TRUE,
    ubicacion        VARCHAR(12)  NOT NULL DEFAULT 'sin_datos' CHECK (ubicacion IN ('ok','pendiente','sin_datos')),
    enlace_mapa      TEXT         NOT NULL DEFAULT '',  -- enlace de Google Maps de Odoo
    intentos_ubicar  SMALLINT     NOT NULL DEFAULT 0,
    odoo_partner_id  INT UNIQUE,                        -- res.partner (clientes importados)
    creado_en        TIMESTAMPTZ  NOT NULL DEFAULT now(),
    actualizado_en   TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
--  parada_revisada — paradas fuera de lugar marcadas como justificadas
-- ---------------------------------------------------------------------
CREATE TABLE parada_revisada (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tecnico_id      INT         NOT NULL REFERENCES tecnico(id) ON DELETE CASCADE,
    inicio          TIMESTAMPTZ NOT NULL,              -- la parada se identifica por persona + inicio
    fin             TIMESTAMPTZ NOT NULL,
    punto           GEOGRAPHY(Point, 4326) NOT NULL,
    nota            VARCHAR(300) NOT NULL DEFAULT '',
    revisada_por_id INT REFERENCES administrador(id) ON DELETE SET NULL,
    revisada_en     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
--  grabacion — llamadas de trabajo (solo en jornada). El audio vive en GRABACIONES_DIR
-- ---------------------------------------------------------------------
CREATE TABLE grabacion (
    id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tecnico_id         INT          NOT NULL REFERENCES tecnico(id) ON DELETE RESTRICT,
    jornada_id         BIGINT       REFERENCES jornada(id) ON DELETE SET NULL,
    canal              VARCHAR(10)  NOT NULL CHECK (canal IN ('telefono','whatsapp','voip')),
    direccion          VARCHAR(10)  NOT NULL DEFAULT '',  -- entrante | saliente | ''
    numero             VARCHAR(40)  NOT NULL DEFAULT '',
    inicio             TIMESTAMPTZ  NOT NULL,
    fin                TIMESTAMPTZ  NOT NULL,
    duracion_s         INT          NOT NULL,
    duracion_llamada_s INT,                               -- del registro de llamadas (teléfono)
    tamano             BIGINT       NOT NULL,
    sha256             CHAR(64)     NOT NULL,             -- huella del ORIGINAL (no se altera)
    equipo_id          VARCHAR(64)  NOT NULL DEFAULT '',
    equipo             VARCHAR(120) NOT NULL DEFAULT '',
    fuente             VARCHAR(40)  NOT NULL DEFAULT '',  -- fuente de audio de Android
    archivo            VARCHAR(300) NOT NULL,             -- original, relativo a GRABACIONES_DIR
    archivo_procesado  VARCHAR(300) NOT NULL DEFAULT '',  -- con el volumen normalizado (FFmpeg)
    estado             VARCHAR(10)  NOT NULL DEFAULT 'recibida' CHECK (estado IN ('recibida','lista','error','borrada')),
    intentos           SMALLINT     NOT NULL DEFAULT 0,
    error              TEXT         NOT NULL DEFAULT '',
    recibida_en        TIMESTAMPTZ  NOT NULL DEFAULT now(),
    procesada_en       TIMESTAMPTZ,
    borrada_en         TIMESTAMPTZ,                       -- pasó la retención: queda el registro
    UNIQUE (tecnico_id, sha256)                           -- reintentos del celular sin duplicar
);

-- ---------------------------------------------------------------------
--  acceso_grabacion — auditoría: quién escuchó o descargó cada grabación
-- ---------------------------------------------------------------------
CREATE TABLE acceso_grabacion (
    id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    grabacion_id     BIGINT      NOT NULL REFERENCES grabacion(id) ON DELETE CASCADE,
    administrador_id INT         REFERENCES administrador(id) ON DELETE SET NULL,
    accion           VARCHAR(10) NOT NULL CHECK (accion IN ('escuchar','descargar')),
    ip               INET,
    en               TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- =====================================================================
--  ÍNDICES
-- =====================================================================
CREATE INDEX idx_ubicacion_tecnico_fecha ON ubicacion (tecnico_id, registrado_en);
CREATE INDEX idx_ubicacion_jornada       ON ubicacion (jornada_id);
CREATE INDEX idx_ubicacion_punto         ON ubicacion USING GIST (punto);   -- espacial
CREATE INDEX idx_jornada_tecnico         ON jornada (tecnico_id, inicio);
CREATE INDEX idx_jornada_activa          ON jornada (tecnico_id) WHERE estado = 'activa';
CREATE INDEX idx_parada_jornada          ON parada (jornada_id);
CREATE INDEX idx_alerta_estado           ON alerta (estado, creada_en);
CREATE INDEX idx_alerta_tecnico          ON alerta (tecnico_id);
CREATE INDEX idx_verificacion_tecnico    ON verificacion (tecnico_id, solicitada_en);
CREATE INDEX idx_verificacion_jornada    ON verificacion (jornada_id);
CREATE INDEX idx_sincronizacion_fecha    ON sincronizacion_odoo (fecha);

-- =====================================================================
--  DATOS INICIALES
-- =====================================================================
INSERT INTO configuracion DEFAULT VALUES;

-- Fin del script.
