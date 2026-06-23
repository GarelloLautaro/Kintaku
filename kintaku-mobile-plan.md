# Kintaku Mobile — Plan de proyecto

App PDF→EPUB potenciada con la API de Claude, versión Android para la Play Store.
Proyecto separado del desktop (`D:\kintaku`), misma base tecnológica: **Tauri 2 + Vite**.

---

## Stack

- **Frontend:** HTML + CSS + JS vanilla (igual que desktop)
- **Backend:** Rust vía Tauri 2
- **Target:** Android (`.aab` para Play Store)
- **API:** Claude (Anthropic) — modelo `claude-sonnet-4-6`

---

## Qué se reutiliza del desktop (`D:\kintaku`)

| Archivo | Estado | Notas |
|---|---|---|
| `src-tauri/src/lib.rs` | ✅ copiar directo | `call_claude`, `save_api_key`, `get_api_key_status` no cambian |
| `src/api.js` | ✅ copiar directo | Las llamadas a Claude son idénticas |
| `src/pdf-extractor.js` | ⚠️ adaptar | Lógica pura reutilizable; acceso a archivos cambia en Android |
| `src/epub-builder.js` | ⚠️ adaptar | Igual que arriba |
| `src/epub-viewer.js` | ⚠️ adaptar | Adaptar navegación para touch |
| `src/index.html` + `styles.css` | ❌ rebuild | UI nueva desde cero, mobile-first |

---

## Prerrequisitos — Fase 0

Antes de crear el proyecto, verificar que el entorno está listo.

### Software a instalar
- [ ] [Android Studio](https://developer.android.com/studio) (incluye Android SDK)
- [ ] Android NDK (instalar desde Android Studio → SDK Manager → SDK Tools → NDK)
- [ ] JDK 17+ (puede instalarse desde Android Studio o por separado)

### Targets Rust para Android
```powershell
rustup target add aarch64-linux-android
rustup target add armv7-linux-androideabi
rustup target add x86_64-linux-android
rustup target add i686-linux-android
```

### Variables de entorno requeridas
Agregar en las variables de sistema de Windows:
```
ANDROID_HOME = C:\Users\<usuario>\AppData\Local\Android\Sdk
NDK_HOME     = C:\Users\<usuario>\AppData\Local\Android\Sdk\ndk\<version>
JAVA_HOME    = C:\Program Files\Android\Android Studio\jbr
```

### Verificar el entorno
```powershell
npm run tauri android init
```
Si esto termina sin errores, el entorno está ok.

---

## Fase 1 — Scaffolding

```powershell
# Desde D:\
npm create tauri-app@latest kintaku-mobile
cd kintaku-mobile
```

Opciones recomendadas al crear:
- Framework: Vanilla
- Package manager: npm

Luego:
```powershell
# Inicializar proyecto Android
npm run tauri android init

# Copiar backend Rust del desktop
# src-tauri/src/lib.rs  ←  copiar de D:\kintaku\src-tauri\src\lib.rs
# src-tauri/Cargo.toml  ←  copiar dependencias de D:\kintaku\src-tauri\Cargo.toml
```

Verificar que levanta en emulador:
```powershell
npm run tauri android dev
```

---

## Fase 2 — File handling Android

Android usa SAF (Storage Access Framework) — el acceso a archivos es diferente al desktop.

- Agregar `tauri-plugin-dialog` para el file picker nativo
- Agregar permisos en `src-tauri/gen/android/app/src/main/AndroidManifest.xml`:
  ```xml
  <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" />
  <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" />
  ```
- Adaptar `pdf-extractor.js` y `epub-builder.js` para usar rutas Android (`content://` URIs)

---

## Fase 3 — UI mobile

Diseño desde cero, mobile-first. Principios:

- Pantalla principal: botón grande "Seleccionar PDF" → progreso → resultado descargable
- Sin titlebar personalizado — navegación nativa Android
- Botones con mínimo 48dp de área táctil
- Sin hover states (touch no tiene hover)
- Colores y tipografía: mantener identidad visual de Kintaku desktop

Pantallas mínimas:
1. **Home** — selección de archivo + opciones (Con IA / Sin IA)
2. **Progreso** — barra de progreso + logs
3. **Resultado** — visor EPUB + botón compartir/guardar
4. **Configuración** — ingreso de API key

---

## Fase 4 — Modelo de API key

**Decisión pendiente antes de implementar:**

| Opción | Pros | Contras |
|---|---|---|
| **A — Key propia del usuario** | Simple, sin costo extra, sin servidor | Fricción para el usuario, Play Store puede pedir explicación |
| **B — Backend propio (proxy)** | UX fluida, el usuario no necesita nada externo | Requiere servidor, costo por llamada |

Recomendación inicial: empezar con **Opción A** para validar la app, luego evaluar Opción B si hay usuarios reales.

---

## Fase 5 — Build y firma

```powershell
npm run tauri android build
```
Genera el `.aab` en `src-tauri/gen/android/app/build/outputs/bundle/`.

### Firma del AAB (crítico)
```powershell
keytool -genkey -v -keystore kintaku-release.keystore -alias kintaku -keyalg RSA -keysize 2048 -validity 10000
```
**Guardar el `.keystore` y la contraseña en un lugar seguro.**
Sin esto no es posible actualizar la app en la Play Store nunca más.

### Publicación
1. Crear cuenta en [Google Play Console](https://play.google.com/console) — $25 pago único
2. Crear nueva app → subir el `.aab`
3. Completar ficha: descripción, screenshots (mínimo 2), ícono 512×512
4. Política de privacidad obligatoria (la app accede a archivos del usuario)
5. Revisar en track interno → alpha → producción

---

## Estructura de carpetas objetivo

```
kintaku-mobile/
├── src/
│   ├── index.html          ← UI mobile nueva
│   ├── styles.css          ← Mobile-first
│   ├── main.js             ← Lógica principal adaptada
│   ├── api.js              ← Copiado del desktop
│   ├── pdf-extractor.js    ← Adaptado para Android
│   ├── epub-builder.js     ← Adaptado para Android
│   └── epub-viewer.js      ← Adaptado para touch
├── src-tauri/
│   ├── src/
│   │   ├── lib.rs          ← Copiado del desktop
│   │   └── main.rs
│   ├── gen/
│   │   └── android/        ← Proyecto Android generado por Tauri
│   ├── Cargo.toml
│   └── tauri.conf.json
└── package.json
```

---

## Orden de trabajo recomendado

1. ☐ Completar Fase 0 — entorno Android listo
2. ☐ Scaffolding + verificar que corre en emulador (Fase 1)
3. ☐ Copiar backend Rust y verificar que `call_claude` funciona en Android
4. ☐ File picker nativo funcionando con un PDF real (Fase 2)
5. ☐ Decidir modelo de API key (Fase 4)
6. ☐ UI mobile completa (Fase 3)
7. ☐ Build firmado + publicación (Fase 5)
