---
title: Mo Reader — base de conocimiento para agentes
aliases:
  - Mo Reader AI knowledge base
  - Google Drive backup playbook
  - Omarchy launcher troubleshooting
audience: agentes de IA y mantenedores
language: es
status: maintained
last_reviewed: 2026-11-21
canonical_files:
  - src/services/drive-auth.ts
  - src/services/drive-backup.ts
  - src/components/DriveBackupPanel.tsx
  - src/components/AiSettingsModal.tsx
  - src/main.tsx
  - scripts/mo-reader-web
  - docs/BACKUP_CLOUD.md
---

# Mo Reader — base de conocimiento para agentes

> **English abstract.** Mo Reader is a browser-only offline PWA. This document is
> the operational knowledge base for (1) the optional Google Drive backup/restore
> integration, (2) the Google Cloud OAuth setup and its 2026 pitfalls, and (3) the
> Omarchy/Hyprland desktop launcher. Read the relevant section before changing
> those areas. Symptoms → cause → action tables are authoritative.

## 0. Cómo usar este documento

- **Antes de tocar** `drive-*`, `DriveBackupPanel`, `AiSettingsModal` o
  `scripts/mo-reader-web`, lee la sección correspondiente.
- Las tablas **Síntoma → Causa → Acción** son la referencia principal. No
  improvises un flujo OAuth alternativo sin actualizar este documento.
- Los términos **MUST / NEVER** son invariantes. Romperlos puede perder datos o
  invalidar los backups ya subidos.
- Si un comportamiento de Google contradice su documentación, gana el
  comportamiento observado; anótalo aquí con fecha.

### Árbol de decisión rápido

| Pregunta | Sección |
|---|---|
| ¿La app no abre en Omarchy o enfoca otra ventana? | [§9](#9-omarchy--hyprland-lanzador) |
| ¿Falla conectar Google Drive? | [§8](#8-playbook-de-errores) |
| ¿Falla la subida o la restauración? | [§8](#8-playbook-de-errores) |
| ¿Hay que añadir un permiso, cambiar retención o proveedor? | [§11](#11-recetas-de-cambio) |
| ¿Google cambió una regla? | [§6](#6-google-cloud-setup-playbook), [§8](#8-playbook-de-errores), [§13](#13-cronología-de-incidentes) |

## 1. El sistema en una página

- **Qué es**: PWA de lectura de chino, offline-first, sin backend.
- **Dónde corre**: Chrome/Chromium/Brave en `http://localhost:5173/` (escritorio,
  vía `scripts/mo-reader-web`) y en Android sirviendo `dist/` con SimpleHTTP en
  `http://localhost:PUERTO/`.
- **Datos**: IndexedDB (palabras, SRS, progreso, traducciones, ajustes) + OPFS
  (ZIP temporal). Todo es **por origen**; cambiar host o puerto crea una base
  vacía.
- **Backup**: ZIP generado en streaming con `fflate` (`src/services/backup-archive.ts`),
  manifiesto JSON + audios. Esquema actual: **v16**. `readerState` incluye
  progreso, preferencias, última sesión y `favoriteSessions` (opcional).
- **Restauración**: `restoreEnrichmentBackup(file)` valida el manifiesto y
  **fusiona** con lo local; gana el dato más reciente. No es un reemplazo ciego.
- **Nube (opcional)**: el ZIP se sube a **Mi unidad → Mo Reader** con OAuth
  `drive.file`. El transporte es Google Drive; el formato sigue siendo un ZIP
  normal.
- **Servidor**: no existe. `vite preview` solo sirve archivos estáticos; no hay
  proceso que pueda escribir en `~/outbox`. rclone no forma parte del diseño.

## 2. Mapa de archivos

| Archivo | Responsabilidad |
|---|---|
| `src/services/backup-archive.ts` | ZIP en streaming, sinks OPFS/Blob, lectura/importación de audios. |
| `src/services/async.ts` | `withTimeout` para que ninguna API del navegador bloquee la app. |
| `src/services/library-catalog.ts` | Catálogo recordado de sesiones y rutas (sin handles) para abrir la biblioteca sin recorrerla. |
| `src/services/library-navigation.ts` | Memoria local de la última carpeta y las ramas expandidas del árbol. |
| `src/services/favorite-sessions.ts` | Favoritos de sesión en `localStorage`, evento de cambio y fusión al restaurar. |
| `src/domain/session-display.ts` | Detecta y oculta el sufijo `衍生` de las sesiones derivadas. |
| `src/domain/library-tree.ts` | Árbol de carpetas, breadcrumbs y búsqueda recursiva por nombre. |
| `src/services/filesystem.ts` | Recorrido tolerante de carpetas, handles directos y timeouts de File System Access. |
| `src/services/enrichment-backup.ts` | `createEnrichmentBackup`, `restoreEnrichmentBackup`, `verifyEnrichmentBackup`, manifiesto y fusión. |
| `src/services/backup-status.ts` | `lastBackupAt` y contador de cambios sin respaldar. |
| `src/domain/sentence-units.ts` | Reconstruye oraciones desde timestamps, normaliza, cuenta apariciones y calcula límites de audio. |
| `src/domain/word-references.ts` | Modelo del banco de oraciones, fusión de fuentes y palabras. |
| `src/services/session-reference-search.ts` | Búsqueda progresiva y cancelable en las sesiones cargadas. |
| `src/services/word-references-storage.ts` | Banco persistente en IndexedDB, índice por palabra y fusión. |
| `src/services/session-sentence-index.ts` | Caché de oraciones por sesión con firma de archivo. |
| `src/services/reference-audio-generation.ts` | TTS de una oración, validación, SHA-256 y bloqueo por oración. |
| `src/services/reference-audio-storage.ts` | Audios TTS y limpieza de huérfanos. |
| `src/services/drive-auth.ts` | Ajustes OAuth, PKCE, canje, refresh, `driveFetch`, desconexión. |
| `src/services/drive-backup.ts` | Carpeta de Drive, subida reanudable/multipart, listado, descarga, retención. |
| `src/components/DriveBackupPanel.tsx` | UI de conexión, subida, lista y restauración desde la nube. |
| `src/components/AiSettingsModal.tsx` | Integra el panel y sube automáticamente al exportar. |
| `src/main.tsx` | `completeDriveAuthorization()` al arrancar. |
| `scripts/mo-reader-web` | Arranca/compila el servidor y abre/enfoca la ventana webapp. |
| `tests/drive-auth.test.ts` | PKCE (vector RFC 7636), URL de autorización, `client_secret`. |
| `tests/drive-backup.test.ts` | Nombres, `Range`, retención por dispositivo. |
| `docs/BACKUP_CLOUD.md` | Guía de usuario del backup en Drive. |

### Claves de `localStorage`

| Clave | Contenido |
|---|---|
| `mo-reader-pwa:favorite-sessions:v1` | `{ [sessionId]: addedAt }` con las sesiones marcadas con ★; va en `readerState.favoriteSessions`. |
| `mo-reader-pwa:drive-settings:v1` | `{ clientId, clientSecret, deviceName, autoUpload }` |
| `mo-reader-pwa:drive-tokens:v1` | `{ accessToken, accessTokenExpiresAt, refreshToken, folderId }` |
| `mo-reader-pwa:drive-pending:v1` | `{ clientId, clientSecret, verifier, state, redirectUri, createdAt }` |
| `mo-reader-pwa:drive-auth-error:v1` | Último error de autorización, para mostrarlo en Ajustes. |

## 3. Invariantes (NO romper)

1. **Origen canónico**: `http://localhost:5173/`. No cambiar host ni puerto de la
   biblioteca real: los datos y el token viven por origen. Para pruebas,
   `npm run dev` (5174) o un perfil aparte.
2. **Scope mínimo**: solo `https://www.googleapis.com/auth/drive.file`.
   **NEVER** añadir `drive`, `drive.readonly` ni `drive.metadata.readonly`:
   convierten la app en sensible/restrecha y exigen verificación.
3. **El backup es un ZIP estándar**. No introducir un formato propietario ni
   cifrado opaco: es la vía de escape si Google falla.
4. **Restaurar fusiona**, no reemplaza. No cambiar a "borrar y escribir" sin
   revisar `restoreEnrichmentBackup`.
5. **El Client secret lo introduce el usuario** y se guarda en `localStorage`.
   **NEVER** escribirlo en el repo, en logs, en capturas ni en el manifiesto del
   backup. En apps instaladas Google no lo considera confidencial, pero no debe
   versionarse.
6. **`access_type=offline` + `prompt=consent`** son obligatorios para obtener
   refresh token. No usar `access_type=online`.
7. **Retención**: 10 más recientes + el más reciente de cada dispositivo. Solo se
   borran archivos con prefijo `mo-reader-backup-` dentro de la carpeta.
8. **Subida con RAM acotada**: chunks de 8 MiB; nunca materializar el ZIP entero
   en un `ArrayBuffer`.
9. **La nube no es la fuente de verdad**: IndexedDB manda; la nube es transporte.
   Mantener siempre la restauración desde archivo funcionando.
10. **Lanzador**: identificar la ventana por **clase de webapp + título**, nunca
    por el texto suelto `Mo Reader` (colisiona con títulos de terminales).
11. **Idioma de UI y docs**: español. Los strings de error de Google se muestran
    tal cual dentro del mensaje.

## 4. Flujo de backup (local → nube)

```text
Ajustes → Datos y backup
  ├─ Exportar backup
  │    createEnrichmentBackup(dictionary)
  │      → manifiesto JSON (schema v15) + audios
  │      → ZIP en OPFS (createPersistentSink)
  │      → descarga vía <a download>
  │      → si Drive conectado y autoUpload: uploadDriveBackup(blob)
  │      → cleanup() del ZIP temporal
  ├─ Subir backup ahora (sin descargar copia local)
  └─ Restaurar (lista de Drive)
       downloadDriveBackup(file) → File
       restoreEnrichmentBackup(file) → fusión newest-wins
       onDataRestored() → refresca palabras/SRS/preferencias
```

- `createEnrichmentBackup` exige un diccionario completo (≥ 7 000 entradas).
- v16 añade `sentences` al manifiesto, `word-references.json` al ZIP y
  `reference-audio/<clave>.mp3`. La restauración fusiona por `id`, verifica
  tamaño y SHA-256 de cada TTS y limpia la caché de oraciones por sesión.
- El banco solo guarda oraciones de palabras consultadas. No se indexa toda la
  biblioteca en el JSON.
- Marca el backup como completo (`markBackupComplete`) al terminar el ZIP, antes
  de subirlo. Si la subida falla, el ZIP local sigue siendo válido.
- En Android conviene **Subir backup ahora** para no llenar Descargas.

## 5. OAuth de Google Drive

### Flujo

```text
1. Usuario pulsa Conectar
   → beginDriveAuthorization()
     - valida clientId + clientSecret
     - genera verifier (32 bytes) y state
     - guarda pending { verifier, state, redirectUri, clientId, clientSecret }
     - location.assign(accounts.google.com/o/oauth2/v2/auth?...)
2. Google redirige a http://localhost:PUERTO/?code=...&state=...
   → main.tsx llama completeDriveAuthorization()
     - valida state y antigüedad (<15 min)
     - limpia la URL (history.replaceState)
     - POST oauth2.googleapis.com/token con client_secret + code_verifier
     - guarda { accessToken, expiresAt, refreshToken, folderId:null }
3. Llamadas a Drive
   → getDriveAccessToken(): refresh si faltan <60 s
   → driveFetch(): Bearer + reintento único en 401
```

### Parámetros que importan

| Parámetro | Valor | Motivo |
|---|---|---|
| `redirect_uri` | `location.origin + '/'` | Loopback de escritorio; Google acepta cualquier puerto de `localhost` en clientes Desktop. |
| `scope` | `.../auth/drive.file` | Solo archivos creados por la app. |
| `access_type` | `offline` | Necesario para refresh token. |
| `prompt` | `consent` | Fuerza emisión de refresh token. |
| `code_challenge_method` | `S256` | PKCE obligatorio. |
| `client_secret` | secreto del cliente Desktop | **Google lo exige en 2026** aunque la doc lo marque opcional. |

### Hechos verificados (2026-11-21)

- `https://oauth2.googleapis.com/token` responde con
  `access-control-allow-origin: <origen>`, así que el canje funciona desde el
  navegador.
- El preflight del endpoint de subida permite `authorization`, `content-type`,
  `x-upload-content-type`, `x-upload-content-length`, `PUT`.
- `Location` de la sesión reanudable no se pudo verificar sin un token real; si
  el navegador no lo expone, `drive-backup.ts` cae a **multipart**.
- El class de la ventana app es `brave-localhost__-Default` (host, sin puerto).
  El flag `--class` se ignora al delegar en el navegador ya abierto.

## 6. Google Cloud setup playbook

### Ruta A (recomendada): modo Personal

Ideal para una sola cuenta. Sin Branding, sin publicación, sin verificación, sin
caducidad de token a 7 días.

1. `https://console.cloud.google.com/auth/overview/personal`
2. Crear proyecto Personal (`personal-mode-app`), tipo **Desktop app**.
3. Copiar **Client ID** y **Client secret** (el diálogo no vuelve a mostrar el
   secret completo).
4. En ese proyecto: **APIs y servicios → Biblioteca → Google Drive API →
   Habilitar**.
5. Opcional pero recomendado: **Data Access → Add or remove scopes** →
   `https://www.googleapis.com/auth/drive.file` → **Add to table** → **Update**.

Restricción: solo la cuenta que creó la app puede autorizarla. Otra cuenta
recibe `client_user_mismatch`. No se puede convertir a/desde External.

### Ruta B: app External publicada

Necesaria para varias cuentas o si ya existe el proyecto.

1. **Branding**: nombre, correo de asistencia, **Application home page**,
   **Application privacy policy link** y **Authorized domains**.
2. **Data Access**: `drive.file` (no sensible).
3. **Audience → Publish app → Confirm**.
4. **Clients → Create client → Desktop app** → copiar ID + secret.

> **2026**: `Publish app` permanece deshabilitado si faltan homepage, privacy
> policy o authorized domain, **incluso para apps de uso propio**. No es un bug
> de la consola: es una regla nueva. No perder tiempo rellenando campos
> opcionales; usar modo Personal.

### Estados esperados

| Dónde | Correcto |
|---|---|
| Audience | `In production` (External) o sin estado de publicación (Personal). |
| Data Access | `drive.file` bajo **Non-sensitive scopes**. |
| Clients | Tipo **Desktop app**; existe un Client secret. |
| Consent | Scope único «ver, editar, crear y borrar solo los archivos que usa con esta app». |

### Si se perdió el Client secret

- **Clients → cliente → Add secret / Reset secret**, o
- crear otro cliente **Desktop app** en el mismo proyecto (no hace falta
  re-habilitar la API ni repetir permisos).

## 7. Uso de la API de Drive

Carpeta: se busca/crea `Mo Reader` en la raíz de Mi unidad. El `folderId` se
cachea en `drive-tokens`; si Drive responde 404 se invalida y se recrea.

| Operación | Endpoint / detalle |
|---|---|
| Buscar carpeta | `GET /drive/v3/files?q=name='Mo Reader' and mimeType='...folder' and trashed=false` |
| Crear carpeta | `POST /drive/v3/files` |
| Listar backups | `GET /drive/v3/files?q='<folder>' in parents and name contains 'mo-reader-backup-'`, `orderBy=createdTime desc` |
| Subir (inicio) | `POST /upload/drive/v3/files?uploadType=resumable` |
| Subir (chunks) | `PUT <session>` con `Content-Range`, chunks 8 MiB, `308` = continuar |
| Subir (fallback) | `POST ...?uploadType=multipart` con `multipart/related` y `Blob` compuesto |
| Descargar | `GET /drive/v3/files/{id}?alt=media` (stream a `Blob`) |
| Borrar | `DELETE /drive/v3/files/{id}` |

- `appProperties`: `moReader=backup`, `device`, `createdAt`, `words`,
  `dictionaryWords`, `audio`, `reviews`. Valores ≤ 124 bytes (`appProperty()`).
- Nombre: `mo-reader-backup-YYYY-MM-DD-HH-mm-ss.zip`.
- Reanudación: si falta `Range`, se asume que el chunk se aceptó; al final se
  comprueba `size` contra el tamaño real y se borra el archivo si no coincide.
- Retención: `selectExpiredBackups()` — 10 más recientes + último de cada
  dispositivo.

## 8. Playbook de errores

### Conexión / OAuth

| Síntoma | Causa | Acción |
|---|---|---|
| `client_secret is missing` | Google exige el secret en clientes Desktop (2026), aunque la doc lo llame opcional. | Pegar el secret en Ajustes. Si se perdió: Add secret / nuevo cliente Desktop. Ya implementado en `buildTokenRequest()`. |
| `Publish app` deshabilitado / pide Branding | Regla 2026: homepage + privacy + authorized domain para External. | Usar **modo Personal**; o rellenar Branding con URLs reales y su dominio. |
| `redirect_uri_mismatch` | Cliente tipo **Web application**, o redirect no registrado. | Crear cliente **Desktop app**. |
| `invalid_client` | Client ID y secret de clientes distintos, o cliente borrado. | Revisar que ambos sean del mismo cliente. Volver a pegar. |
| `invalid_grant` | Refresh token caducado/revocado; app en Testing (7 días). | Reconectar. En External, publicar a Production; en Personal no aplica. |
| `access_denied` | Consentimiento cancelado o Workspace bloquea apps externas. | Reintentar; cuenta personal o permitir el Client ID en el admin. |
| `disallowed_useragent` | Webview embebida. | Abrir en Chrome/Chromium (la ventana `--app` de Omarchy es válida). |
| `accessNotConfigured` / 403 API | Drive API no habilitada **en el proyecto del Client ID**. | Habilitar Google Drive API en ese proyecto. |
| `storageQuotaExceeded` | Drive lleno. | Liberar espacio o bajar retención. |
| `client_user_mismatch` | Cuenta distinta de la creadora en modo Personal. | Usar la cuenta creadora o crear un proyecto External. |
| Panel dice «La autorización caducó o fue revocada» | 400/401 al refrescar; tokens borrados. | **Conectar** de nuevo. |
| Tras el redirect no pasa nada | `state` no coincide, pendiente caducada (>15 min) o bloqueo del navegador. | Reintentar; revisar `mo-reader-pwa:drive-auth-error:v1`. |

### Subida / descarga

| Síntoma | Causa | Acción |
|---|---|---|
| «La subida no terminó» | Red inestable o 5xx repetidos. | Reintentar; es reanudable. |
| «Google Drive guardó un archivo incompleto» | Se perdió un chunk; `size` no coincide. | El archivo corrupto se borra; reintentar. |
| Lista vacía tras subir | Carpeta borrada/renombrada; caché de `folderId`. | `listDriveBackups()` invalida y recrea en 404. Si se renombró, se crea una carpeta nueva. |
| «No se pudo leer la lista» | Token inválido o red. | Reconectar / comprobar internet. |
| ZIP no aparece en la app de Drive | Está en **Mi unidad → Mo Reader**, no en «Compartidos». | Refrescar Drive. |
| Restaurar falla por espacio | 2 GB de cuota local; el ZIP pesa cientos de MB. | Liberar espacio; borrar descargas viejas. |

## 9. Omarchy / Hyprland: lanzador

### Incidente

Al abrir **Mo Reader** desde el menú, se enfocaba la terminal de OpenCode en
lugar de abrir la app.

**Causa raíz**: `scripts/mo-reader-web` usaba

```bash
omarchy-launch-or-focus-webapp "Mo Reader" "$URL" --window-size=1000,800
```

`omarchy-launch-or-focus` busca `\bMo Reader\b` (case-insensitive) en `class` **o
`title`** de todas las ventanas. La sesión de OpenCode se titulaba
`OC | MO Reader backup synchronization`, así que coincidía y se enfocaba antes
que la webapp.

### Arreglo

`scripts/mo-reader-web` ahora:

1. Busca una ventana cuya **clase** sea de webapp en localhost
   (`(^|[-_])(localhost|127\.0\.0\.1)__`) **y** cuyo título contenga
   `mo reader`.
2. La enfoca con el dispatcher Lua o el clásico:
   `hyprctl dispatch "hl.dsp.focus({ window = \"address:...\" })"` y fallback
   `hyprctl dispatch focuswindow`.
3. Si no existe, abre con `omarchy-launch-webapp "$URL" --window-size=1000,800`;
   después `omarchy-launch-browser` y `xdg-open`.

### Verificación

```bash
# La ventana debe ser la de Brave/Chromium, no foot/opencode
hyprctl clients -j | jq -r '.[] | select((.class // "") | test("localhost__";"i")) | [.class,.title] | @tsv'

# Ejecutar el lanzador y comprobar el foco
hyprctl activewindow -j | jq -r '[.class,.title]|@tsv'
./scripts/mo-reader-web
```

Notas de esta versión de Omarchy:

- El dispatcher es Lua: `closewindow address:...` falla con
  `')' expected near 'address'`. Usar
  `hyprctl dispatch "hl.dsp.window.close({ window = \"address:...\" })"`.
- `--class=MoReader` no sirve al delegar en un navegador ya abierto; la clase
  real la deriva Chromium del host (`brave-localhost__-Default`).
- El `.desktop` apunta a `~/.local/bin/mo-reader-web`, symlink al script del
  repo: los cambios no requieren reinstalar.

## 10. Protocolo de verificación

### Automático

```bash
npm run check   # vitest + tsc -b + vite build + precache
```

Resultado esperado (2026-11-21): **44 archivos, 222 tests**, build correcto,
service worker con ~20 recursos.

### Manual (escritorio)

1. `./scripts/mo-reader-web` → abre/enfoca la ventana.
2. Ajustes → Datos y backup → Backup en la nube.
3. Sin conectar: pegar Client ID vacío → mensaje de validación.
4. Conectar → consentimiento → «Google Drive conectado».
5. **Subir backup ahora** → progreso %, mensaje con nombre y tamaño.
6. **Actualizar lista** → aparece el ZIP con fecha y dispositivo.
7. Restaurar en el otro dispositivo → resumen de palabras/audios.
8. Comprobar que el footer no deja errores y que `lastBackupAt` cambia.

### Manual (Android)

1. Copiar `dist/` nuevo al teléfono.
2. Servir con SimpleHTTP en el **mismo puerto** de siempre.
3. Pegar el **mismo** Client ID + secret (modo Personal: misma cuenta).
4. Subir/restaurar y verificar que el origen no cambió.

### Smoke test sin interfaz

Se usó Chromium headless + CDP (`--remote-debugging-port`) para: cargar la
build, abrir Ajustes, comprobar el panel, validar Client ID vacío y simular un
refresh token inválido. Si se repite, usar un puerto de preview distinto (p. ej.
4199) y un `--user-data-dir` temporal para no tocar los datos reales.

## 11. Recetas de cambio

### Añadir un permiso de Google

1. Añadir solo si es imprescindible; preferir `drive.file`.
2. Registrar el scope en Data Access (Personal o External).
3. Actualizar `DRIVE_SCOPE` y este documento.
4. Revisar si el scope es sensible → puede exigir verificación.

### Cambiar la retención

- La lógica vive en `selectExpiredBackups(files, keep = 10)`.
- Mantener la excepción «último de cada dispositivo».
- Actualizar el texto del panel y `docs/BACKUP_CLOUD.md`.
- Tests en `tests/drive-backup.test.ts`.

### Cambiar el esquema del backup

- `BACKUP_VERSION` está en `src/services/enrichment-backup.ts`.
- Subir versión solo si cambia el manifiesto; mantener lectura de versiones
  antiguas.
- Probar restaurar un ZIP v15 con la versión nueva.
- No romper `verifyEnrichmentBackup`.

### Añadir otro proveedor (WebDAV, carpeta local)

- Reutilizar `createEnrichmentBackup` / `restoreEnrichmentBackup` y el panel.
- No duplicar el formato ZIP.
- Mantener Google Drive como opción, no como dependencia.
- Documentar credenciales y almacenamiento local.

### Cambiar el host/puerto

**NO** para la biblioteca real. Cambiar el origen invalida IndexedDB, OPFS,
`localStorage` y el token. Solo para pruebas, con perfil de navegador aparte.

### Actualizar la app en Android

```bash
npm run build
# copiar dist/ al teléfono y servir en el mismo puerto
```

## 12. Seguridad y salida de emergencia

- El refresh token y el Client secret viven en `localStorage` del origen. Quien
  ejecute código en ese origen ya puede leer IndexedDB; no añade una superficie
  nueva relevante.
- **Desconectar** olvida el token local; **no** llama a la revocación de Google
  (podría invalidar los tokens de los demás dispositivos). Revocación total:
  `myaccount.google.com/permissions`.
- El ZIP nunca incluye API keys.
- Si la integración se rompe definitivamente:
  1. Descargar el ZIP desde la app de Drive o con rclone.
  2. **Restaurar backup → seleccionar archivo**.
  3. Seguir usando exportaciones locales periódicas.

### Migrar todo a otro ordenador

Qué viaja por git y qué no:

| Elemento | ¿En git? | Cómo se recupera |
|---|---|---|
| Código, tests, docs, KB, scripts | Sí | `git clone` |
| `dist/` compilado | No | `npm ci && npm run build` |
| IndexedDB (palabras, SRS, progreso, traducciones) | No | Backup ZIP |
| Audios TTS | No | Backup ZIP |
| Backups ZIP | No | Google Drive o copia manual |
| Client ID / Client secret | No, a propósito | Gestor de contraseñas / consola de Google |
| Refresh token | No | Se genera al conectar en cada dispositivo |
| `sessions/`, `node_modules/`, `backups/` | No | Copiar aparte / reinstalar |

Runbook:

```bash
# 1. Código
git clone https://github.com/CGAlei/mo-reader-pwa.git
cd mo-reader-pwa
npm ci
npm run build
./scripts/install-desktop-shortcut.sh

# 2. Verificación
npm run check
./scripts/mo-reader-web
```

3. **Datos** (no vienen en el clon): Ajustes → Datos y backup → Backup en la
   nube → pegar Client ID + Client secret → **Conectar** → **Restaurar** el
   backup más reciente. La restauración fusiona (newest-wins); no hay que borrar
   nada antes.
4. **Sin nube**: copiar el ZIP al equipo nuevo y usar **Restaurar backup →
   seleccionar archivo**.
5. **Android**: copiar `dist/` y servir en el mismo puerto; mismo Client ID y
   secret; restaurar desde la nube.
6. **Origen**: `http://localhost:5173/` también en el equipo nuevo. Otro puerto
   crea una base vacía y no verá el token anterior.

Comprobación mínima tras migrar: palabras de diccionario, palabras en la
colección, audios, repasos SRS, abrir una sesión y reproducir audio. Si el backup
más reciente estuviera dañado, restaurar el anterior de la lista: por eso se
conservan 10.

## 13. Cronología de incidentes

| Fecha | Síntoma | Causa | Resolución |
|---|---|---|---|
| 2026-11-21 | `Publish app` deshabilitado; exige Branding | Regla 2026 para apps External (homepage/privacy/domain) | Crear app en **modo Personal** |
| 2026-11-21 | `client_secret is missing` al conectar | Google exige el secret en Desktop aunque la doc diga opcional | Añadir campo Client secret y enviarlo en canje + refresh |
| 2026-11-21 | Abrir Mo Reader enfocaba OpenCode | Patrón `\bMo Reader\b` coincidía con el título de la terminal | Enfocar por clase de webapp + título |
| 2024–2026 | Backups manuales, sin sincronía | No había backend ni carpeta compartida | Integración Drive dentro de la PWA |

## 14. Trabajo futuro / preguntas abiertas

- **Sincronización automática al arrancar**: no implementada a propósito. Bajar
  200 MB y fusionar en cada inicio es arriesgado; la restauración es explícita.
- **Modo de dos vías real**: hoy es snapshot + merge newest-wins. No hay merge
  incremental por registro entre dispositivos.
- **Proveedor no-Google**: WebDAV/Nextcloud o carpeta local vía File System
  Access API como segunda salida.
- **`Location` en CORS**: confirmar con un token real si Google expone la sesión
  reanudable; el fallback multipart ya cubre el caso negativo.
- **Verificación de marca**: no necesaria en modo Personal. Si algún día se
  publica la app para terceros, habrá que pasar por verificación.

## 15. Glosario

| Término | Significado |
|---|---|
| **PKCE** | Proof Key for Code Exchange; verifier + challenge S256. |
| **Loopback** | Redirect a `http://localhost:PUERTO`; permitido en clientes Desktop. |
| **Personal mode** | Tipo de audiencia de Google Auth Platform: solo la cuenta creadora. |
| **`drive.file`** | Scope que solo da acceso a archivos creados por la app. |
| **Refresh token** | Credencial de larga duración para renovar el access token. |
| **Snapshot** | ZIP completo del estado; no es un delta. |
| **newest-wins** | Regla de fusión al restaurar: gana el dato más reciente. |
| **OPFS** | Origin Private File System; almacenamiento temporal del ZIP. |