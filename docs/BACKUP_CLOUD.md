# Backup en Google Drive

Mo Reader puede subir sus backups ZIP a una carpeta privada de Google Drive y
restaurarlos desde cualquier dispositivo donde abras la app: el equipo de
escritorio y el móvil Android. No hace falta servidor, rclone ni sincronizar
carpetas a mano.

## Cómo funciona

- La app crea el ZIP en el dispositivo (igual que **Exportar backup**) y lo sube
  por HTTPS a la carpeta **Mo Reader** de tu Drive.
- Usa el scope `https://www.googleapis.com/auth/drive.file`: la app solo puede
  ver y modificar los archivos que ella misma creó. No puede leer el resto de tu
  Drive. Los archivos sí aparecen con normalidad en la app de Drive del móvil.
- Se conservan los **10 backups más recientes** y, además, el último de cada
  dispositivo. Así un equipo que sube mucho no deja al otro sin copia.
- Restaurar **fusiona** con lo que ya hay en el dispositivo y gana el dato más
  reciente. Nunca borra contenido local más nuevo por restaurar un ZIP antiguo.
- El refresh token se guarda en el almacenamiento local de este origen
  (`localStorage`), junto con el Client secret del cliente Desktop. Es el mismo
  origen que ya contiene IndexedDB con palabras, audios y progreso. **Desconectar
  Google Drive** solo olvida el token de ese dispositivo; para revocar el acceso
  por completo usa [la cuenta de Google](https://myaccount.google.com/permissions).

## Crear el Client ID (una sola vez)

### Opción recomendada: modo Personal

Desde 2026 Google mantiene deshabilitado **Publish app** en apps **Externas**
hasta que rellenas página web, política de privacidad y dominio autorizado,
aunque sea una app solo para ti. El **modo Personal** evita todo eso y además no
caduca el token a los 7 días.

1. Abre la página de alta de
   [modo Personal](https://console.cloud.google.com/auth/overview/personal).
2. Crea el proyecto Personal (`personal-mode-app` por defecto), elige
   **Desktop app** como tipo de aplicación y pulsa **Continue**.
3. Copia el **Client ID** y el **Client secret**. La app necesita ambos: Google
   exige el secret al canjear el código aunque su documentación lo marque como
   opcional. Guárdalo ahora; el diálogo no vuelve a mostrarlo completo.
4. En ese proyecto nuevo, habilita la **Google Drive API**:
   **APIs y servicios → Biblioteca → Google Drive API → Habilitar**.
5. Recomendado: **Google Auth Platform → Data Access → Add or remove scopes**,
   añade `https://www.googleapis.com/auth/drive.file` → **Add to table** →
   **Update**.

Solo la cuenta de Google que creó la app puede autorizarla (`client_user_mismatch`
en cualquier otra). Es lo esperado si usas la misma cuenta en el equipo y en
Android.

### Alternativa: app Externa publicada

Úsala solo si ya tienes un proyecto Externo o quieres que otras cuentas accedan:

1. **Branding**: nombre, correo de asistencia, **Application home page**,
   **Application privacy policy link** y **Authorized domains**. Sin estos
   campos el botón **Publish app** queda deshabilitado.
2. **Data Access**: añade `https://www.googleapis.com/auth/drive.file` como
   permiso no sensible.
3. **Audience → Publish app → Confirm**. La verificación no es necesaria para
   `drive.file`.
4. **Clients → Create client → Desktop app** y copia el Client ID y el Client
   secret.

No hay que registrar URLs de redirección.

## Conectar cada dispositivo

En **Ajustes → Datos y backup → Backup en la nube**:

1. Pega el Client ID y el Client secret.
2. Pulsa **Conectar con Google Drive** y acepta el consentimiento en la ventana
   de Google.
3. Pon un nombre reconocible al dispositivo (`Linux`, `Android`, `Tablet`…).
4. Deja activado **Subir automáticamente al exportar** si quieres que cada
   **Exportar backup** suba también el ZIP.

El mismo Client ID sirve en todos los dispositivos. El escritorio abre
`http://localhost:5173/` y Android sirve la app en `http://localhost:PUERTO/`;
Google acepta ambos como bucle local sin configurar el puerto.

Mantén siempre el mismo origen y puerto en cada dispositivo: los datos locales
(IndexedDB) y el token de Drive se guardan por origen.

## Uso diario

- **Exportar backup** guarda el ZIP en el dispositivo y, si la subida automática
  está activa, también lo sube a Drive.
- **Subir backup ahora** solo sube (no descarga una copia al móvil), ideal para
  Android con poco espacio.
- Para recuperar, abre la lista en el otro dispositivo y pulsa **Restaurar**.

## Restaurar en Android

1. Abre Mo Reader en el móvil y entra en **Ajustes → Datos y backup**.
2. En **Backup en la nube**, pulsa **Actualizar lista**.
3. Elige el backup del escritorio y pulsa **Restaurar** dos veces (la segunda
   confirma).
4. La app descarga el ZIP, valida el manifiesto y fusiona los datos. El resumen
   indica cuántas palabras, audios y repasos se recuperaron.

Al restaurar también se recuperan tarjetas SRS, progreso de lectura,
explicaciones, traducciones locales y la configuración incluida en el backup.
Las API keys nunca se incluyen.

## Retención y limpieza

- Los backups viven en **Mi unidad → Mo Reader**.
- La app borra automáticamente los que sobran después de cada subida.
- Si borras la carpeta desde Drive, la app la vuelve a crear en la siguiente
  subida.
- **Desconectar** no borra nada de Drive y no afecta a los demás dispositivos:
  solo olvida el token en este dispositivo. Para revocar el acceso por completo,
  hazlo en la cuenta de Google.

## Si Google cambia las reglas

La integración usa OAuth 2.0 con PKCE y la API de Drive v3, no un formato
propietario. Aun así, Google ya cambió cosas en 2026 (exigir el Client secret y
pedir web/privacidad/dominio para publicar apps Externas), así que conviene
asumir que puede volver a cambiar.

Qué está protegido y qué no:

- **Verificación y publicación**: el modo Personal no publica nada ni pasa por
  verificación, así que los cambios en esas reglas no te afectan.
- **Token caducado o revocado**: la app muestra «La autorización caducó o fue
  revocada» y basta con volver a conectar. No se pierden datos.
- **Cambios en el flujo OAuth** (como el `client_secret` obligatorio): requieren
  actualizar la app, pero solo afectan a la conexión, no a los ZIP ya subidos.
- **Deprecación de la API de Drive**: Google suele avisar con meses o años. En
  ese caso habría que adaptar las llamadas, igual que se hizo con el secret.
- **Cambios en la consola de Google Cloud**: solo afectan a la configuración
  inicial; una vez creado el Client ID, la app no depende de esa interfaz.

La red de seguridad es que **el backup es un ZIP normal** en una carpeta normal
de Drive. Si la integración dejara de funcionar por completo:

1. Abre **Mi unidad → Mo Reader** en la app de Drive (o con rclone) y descarga
   el ZIP.
2. En Mo Reader usa **Restaurar backup** y selecciona ese archivo.

Ese camino no depende de OAuth ni de la API, solo del selector de archivos del
navegador. Por eso conviene seguir exportando un backup local de vez en cuando:
es la copia que funciona incluso si Google cambia todo.

## Problemas frecuentes

**`redirect_uri_mismatch`**
El cliente OAuth no es de tipo **App de escritorio**. Créalo de nuevo con ese
tipo; no uses «Aplicación web».

**`client_secret is missing` al conectar**
Google exige el Client secret de los clientes Desktop al canjear el código,
aunque su documentación lo llame opcional. Pégalo en Ajustes junto al Client ID.
Si cerraste el diálogo sin copiarlo, abre **Clients → tu cliente → Add secret**
y usa el nuevo, o crea otro cliente **Desktop app** en el mismo proyecto. No
hace falta volver a habilitar la API ni repetir los permisos.

**`access_denied`**
No se aceptó el consentimiento, o una cuenta de Workspace bloquea apps
externas. Prueba con una cuenta personal o pide a tu administrador que permita
el Client ID.

**Deja de subir a los 7 días (`invalid_grant`)**
La pantalla de consentimiento sigue en **Prueba**. Publica la app en **En
producción** o crea el Client ID en **modo Personal** y vuelve a conectar.

**«Publish app» está deshabilitado y pide completar Branding**
Desde 2026 Google exige **home page**, **privacy policy** y **authorized
domain** para publicar apps Externas, incluso si son de uso propio. Lo más
rápido es crear la app en **modo Personal** (ver arriba), que no tiene estado de
publicación. Si no está disponible, rellena Branding con URLs reales de un
dominio que controles y añade ese dominio en **Authorized domains**.

**«La autorización caducó o fue revocada»**
Pulsa **Conectar con Google Drive** otra vez. Si cambiaste el Client ID, primero
**Desconecta**.

**La subida se corta en Android**
La subida es reanudable: al reintentar continúa desde el último byte confirmado.
Si falla varias veces, comprueba que la app sigue sirviéndose en el mismo
`localhost:PUERTO` y que hay red.

**El ZIP no aparece en la app de Drive**
Está en **Mi unidad → Mo Reader**, no en «Compartidos». La app de Drive puede
tardar unos segundos en refrescar.

## Por qué no se usa rclone en este equipo

Mo Reader es una PWA: se ejecuta dentro del navegador y no tiene proceso de
servidor ni acceso al disco. `vite preview` solo entrega archivos estáticos, así
que no puede escribir en `~/outbox`. Además, rclone en el escritorio no daría
restauración automática en Android. La integración con Drive dentro de la app
funciona igual en ambos dispositivos sin depender de este equipo.

## Para mantenedores y agentes

La base de conocimiento técnica —flujo OAuth, API de Drive, playbook de errores,
retención y lanzador de Omarchy— está en
[AI_KNOWLEDGE_BASE.md](AI_KNOWLEDGE_BASE.md). Consúltala antes de modificar
`src/services/drive-*.ts`, `src/components/DriveBackupPanel.tsx` o
`scripts/mo-reader-web`.