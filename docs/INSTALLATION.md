# Instalación

## Acceso directo en Omarchy (recomendado)

```bash
git clone https://github.com/CGAlei/mo-reader-pwa.git
cd mo-reader-pwa
npm ci
npm run build
./scripts/install-desktop-shortcut.sh
```

Abre **Mo Reader** desde el lanzador (`SUPER + SPACE` → Apps). El lanzador
compila solo si hace falta, sirve la app en `http://localhost:5173/` y abre una
ventana de aplicación. Detalle en
[DESKTOP_SHORTCUT.md](DESKTOP_SHORTCUT.md).

## Desarrollo local

```bash
npm install
npm run dev
```

`npm run dev` usa el puerto **5174** a propósito: el origen canónico de tus datos
es `http://localhost:5173` (el que sirve el lanzador). No los mezcles.

Para validar todo:

```bash
npm run check
```

Para servir la build:

```bash
npm run start
```

Conserva el mismo origen y puerto para que Chrome pueda restaurar permisos de
biblioteca y datos locales.

## Navegadores y escritura en carpetas

Brave bloquea la File System Access API por defecto. Si el aviso de traducción
dice que el navegador no puede escribir en carpetas:

- Activa `brave://flags/#file-system-access-api` → Enabled → reinicia Brave, o
  usa Chromium.
- Mientras tanto la app guarda traducciones en el dispositivo y ofrece
  **Descargar .es.json**.

Las traducciones locales se incluyen en el backup ZIP desde el esquema v15.

## Android

Abre la build en Chrome Android y usa **Instalar aplicación** o **Añadir a
pantalla de inicio**. Selecciona la carpeta `sessions` y concede permiso de
lectura si vas a leer.

En Android no existe escritura en carpetas: las traducciones quedan en el
dispositivo y se descargan como `.es.json`. Copia `dist/` al teléfono tras cada
actualización y usa **Ajustes → Aplicación** para comparar *Instalada* y
*Servidor*.

Prueba lectura corta, lectura larga, pantalla apagada, restauración, backup y
modo avión antes de usar la PWA como biblioteca principal.

## Backup en Google Drive

Para llevar el progreso entre el escritorio y Android sin cables:

1. Crea un Client ID OAuth de tipo **App de escritorio** en Google Cloud con la
   API de Drive habilitada y la pantalla de consentimiento **En producción**.
2. En **Ajustes → Datos y backup → Backup en la nube**, pega el Client ID y
   conecta la cuenta.
3. Usa **Subir backup ahora** en un dispositivo y **Restaurar** en el otro.

Mismo Client ID en todos los dispositivos; no hace falta rclone ni un servidor.
Detalle y solución de problemas: [BACKUP_CLOUD.md](BACKUP_CLOUD.md).
