# Preparar una computadora para trabajar en Jalmeco GPS

Guía para dejar una PC con Windows 10/11 lista para probar, modificar y compilar todo: backend (Django
en Docker), panel (React) y app (Flutter, Android). Recomendado: 16 GB de RAM y la virtualización
activada en la BIOS (la necesita Docker).

## 1. Programas

| Programa | Versión | Para qué |
|---|---|---|
| [Git](https://git-scm.com/download/win) | la última | Bajar y subir el código |
| [Docker Desktop](https://www.docker.com/products/docker-desktop/) (con WSL 2) | la última | Backend + base de datos (no hace falta instalar Python ni PostgreSQL) |
| [Node.js](https://nodejs.org/) | 22 LTS (22.12 o más) | Panel web |
| [Flutter](https://docs.flutter.dev/get-started/install/windows/mobile) | **3.32.8** (stable) | App móvil |
| [Android Studio](https://developer.android.com/studio) | la última | SDK de Android, herramientas y Java 17 (vienen incluidos) |
| [Visual Studio Code](https://code.visualstudio.com/) | la última | Editor |

Después de instalar Flutter y Android Studio:

```
flutter doctor                     # muestra lo que falta
flutter doctor --android-licenses  # aceptar las licencias de Android (responder "y")
```

En Android Studio → SDK Manager: Android SDK Platform (la última), Build-Tools, Platform-Tools y
Command-line Tools. `flutter doctor` debe quedar sin errores en Flutter y Android toolchain.

Extensiones de VS Code: **Flutter** (instala también Dart). Opcionales: Python, ESLint, Tailwind CSS
IntelliSense.

Si `flutter --version` no muestra 3.32.8: `flutter downgrade` o descargar esa versión desde el
archivo de versiones de Flutter. Con otra versión puede compilar distinto.

## 2. El código

Pedir acceso al repositorio de GitHub (lo da la dueña del repositorio) y luego:

```
git clone https://github.com/rebecayucratovar/JalmecoApp.git
cd JalmecoApp
```

Las mejoras se trabajan en una **rama propia**, nunca directo en `main`: al llegar a `main` se despliega
en producción.

## 3. Archivos secretos (no están en GitHub)

Se pasan en privado (en persona o por un medio seguro), **nunca** por GitHub ni por chat:

| Archivo | Quién lo necesita |
|---|---|
| `backend/.env` | Todos. Se arma copiando `backend/.env.example` (ver abajo) |
| `mobile/android/key.properties` + el archivo `.jks` de la empresa | Solo quien compile el **APK de producción**. Sin ellos la app compila igual, firmada con una llave de prueba (sirve para probar, no para instalar a los trabajadores) |

Para desarrollo **no hace falta** la clave de Odoo: sin `ODOO_*` en el `.env`, la sincronización
simplemente no corre. Mejor así: dos computadoras consultando Odoo a la vez pueden hacer que Odoo.sh
bloquee el acceso (ya pasó una vez).

## 4. Backend (API + base de datos)

```
copy backend\.env.example backend\.env
docker compose up -d --build
docker compose exec backend python manage.py migrate
docker compose exec backend python manage.py crear_admin --email tu@correo.com --nombre "Tu nombre"
docker compose exec backend python manage.py datos_demo     # personal y recorridos de prueba (opcional)
```

La API queda en `http://localhost:8000/api/v1`.

- **El worker no se enciende en desarrollo** (consultaría Odoo y mandaría correos reales). Para probar
  huellas, alertas y el volumen de las llamadas con el celular, usar solo la versión local:
  `docker compose exec -d backend python manage.py worker --solo-local`.
- **Nunca** `docker compose down -v`: borra la base de datos y las grabaciones.

## 5. Panel web

```
cd web-admin
npm ci
npm run dev
```

Abrir `http://localhost:5173` y entrar con el administrador creado arriba.

## 6. App móvil (con un celular Android)

En el celular: Ajustes → Acerca del teléfono → tocar 7 veces «Número de compilación» → Opciones de
desarrollador → activar **Depuración USB**. Conectarlo por cable y aceptar el aviso.

```
cd mobile
flutter pub get
adb devices        # debe aparecer el celular como "device"
```

La app de desarrollo se instala aparte como **«Jalmeco GPS (dev)»** (no pisa la de producción). Para que
llegue al backend de la computadora hay dos formas:

- **Por el cable** (funciona aunque el celular esté en otro WiFi):
  ```
  adb reverse tcp:8000 tcp:8000
  flutter run --dart-define=API_URL=http://127.0.0.1:8000/api/v1
  ```
- **Por el WiFi** (celular y PC en la misma red): agregar la IP de la PC (`ipconfig`) a `ALLOWED_HOSTS`
  en `backend/.env`, reiniciar el backend (`docker compose up -d backend`) y
  ```
  flutter run --dart-define=API_URL=http://<IP-de-la-PC>:8000/api/v1
  ```

Personal para entrar a la app: crearlo con `datos_demo` o en el panel (Técnicos) y generarle el PIN.
Como en desarrollo no se lee la asistencia de Odoo, la jornada se abre y se cierra a mano (el número es
el id del técnico, se ve en la dirección de su ficha en el panel):

```
docker compose exec backend python manage.py abrir_jornada <id>
docker compose exec backend python manage.py cerrar_jornada <id>
```

## 7. Pruebas antes de subir cambios

```
docker compose exec backend python manage.py test   # backend
cd web-admin && npm test && npm run build             # panel (build revisa los tipos)
cd mobile && flutter analyze && flutter test          # app
```

GitHub corre las mismas pruebas en cada rama.

## 8. APK de producción

Necesita `mobile/android/key.properties` y el `.jks` de la empresa (sección 3).

1. Subir la versión en `mobile/pubspec.yaml` (`version: 1.1.0+2` → `1.1.1+3`: el número después del `+`
   siempre debe subir, si no Android no deja actualizar).
2. Compilar (ya apunta a `https://apigps.jalmeco.pro`):
   ```
   cd mobile
   flutter build apk --release
   ```
3. El APK queda en `mobile/build/app/outputs/flutter-apk/app-release.apk`.

Instalarlo a los trabajadores recién cuando el backend con los mismos cambios ya esté en el servidor.

## Más información

- `CLAUDE.md`: qué es el sistema, reglas de negocio y decisiones.
- `docs/contrato-api.md`: todos los endpoints (mantenerlo al día con cada cambio).
- `docs/despliegue.md`: el servidor (VPS) y el panel en Hostinger.
- `docs/grabacion-llamadas.md`: grabación de llamadas y el túnel al NAS.
