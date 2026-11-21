# Acceso directo «Mo Reader» en el menú de aplicaciones

Este documento explica cómo activar, en cualquier computadora, el acceso
directo que abre la webapp Mo Reader sin escribir comandos ni ver ventanas de
terminal.

El acceso directo hace por ti estos pasos, que son fáciles de olvidar:

```bash
cd ~/mo-reader-pwa
npm run build      # solo si el código cambió
npm run preview    # servidor en http://localhost:5173
```

No modifica Hyprland, no añade atajos de teclado y no toca tu configuración
personal. Solo crea dos archivos en tu carpeta de usuario.

---

## 1. Requisitos

- **Omarchy** (con `omarchy-launch-browser` y `omarchy-notification-send`).
- **Node.js ≥ 22.12** y **npm**. Con `mise` basta con tenerlo instalado; el
  lanzador añade los shims automáticamente.
- **Chromium o Chrome** para instalar la PWA y elegir carpetas de biblioteca.

Comprueba Node:

```bash
node -v
```

Debe mostrar `v22.12` o superior.

---

## 2. Instalación en una computadora nueva

```bash
# 1. Copia el proyecto
git clone https://github.com/CGAlei/mo-reader-pwa.git
cd mo-reader-pwa

# 2. Instala dependencias y compila una vez
npm ci
npm run build

# 3. Activa el acceso directo
./scripts/install-desktop-shortcut.sh
```

El último comando imprime algo así:

```text
Acceso directo instalado:
  Lanzador: /home/tu-usuario/.local/bin/mo-reader-web -> /home/tu-usuario/mo-reader-pwa/scripts/mo-reader-web
  Menú:     /home/tu-usuario/.local/share/applications/mo-reader.desktop
```

No es necesario reiniciar la sesión.

Si el repositorio ya existía, ejecuta de nuevo solo el paso 3 después de
actualizar con `git pull && npm ci && npm run build`.

---

## 3. Cómo se usa

1. Abre el lanzador de aplicaciones con **SUPER + SPACE** y elige la sección
   **Apps**.
2. Busca **Mo Reader** y ábrelo.

En la primera pulsación verás una notificación «Compilando la aplicación…» si
el código cambió, y después «Mo Reader listo». Se abre **una ventana de
aplicación** (sin pestañas ni barra de direcciones), igual que las webapps de
Omarchy, apuntando a `http://localhost:5173/`.

Si ya hay una ventana «Mo Reader» abierta, el lanzador la enfoca en lugar de
abrir otra.

### Instalar como aplicación (recomendado, una sola vez por equipo)

La ventana de aplicación ya se comporta como un programa independiente. Si
además quieres que Chromium/Brave la registre como PWA instalada:

1. Abre Mo Reader desde el lanzador.
2. En Chromium, usa **Instalar app** (icono en la barra de direcciones o menú
   ⋮ → «Transmitir, guardar y compartir» → «Instalar página como app»).
3. A partir de ahí puedes abrirla desde el menú de aplicaciones como cualquier
   otro programa y funciona sin conexión gracias al service worker.

---

## 4. Dónde queda todo

| Qué | Ruta |
|---|---|
| Lanzador (symlink) | `~/.local/bin/mo-reader-web` |
| Script real | `<repo>/scripts/mo-reader-web` |
| Entrada del menú | `~/.local/share/applications/mo-reader.desktop` |
| Log del build y servidor | `/tmp/mo-reader-preview.log` |
| Datos, SRS y ajustes | IndexedDB del origen `http://localhost:5173` |

> **Importante:** la URL canónica es `http://localhost:5173/`. No la cambies
> (`127.0.0.1`, otra IP, otro puerto): cada origen guarda sus propios datos,
> permisos de carpeta y service worker. Por eso `npm run dev` usa el puerto
> **5174** y nunca puede ocupar el origen de la app real.

---

## 5. Comandos útiles

Ejecutables desde cualquier carpeta:

```bash
mo-reader-web status      # ¿está corriendo? muestra el PID
mo-reader-web stop        # detiene el servidor
mo-reader-web --rebuild   # fuerza compilación completa antes de abrir
mo-reader-web --verbose   # muestra progreso mientras espera al servidor
mo-reader-web --help      # ayuda
```

Variables opcionales (cambian el origen: úsalas solo para pruebas):

```bash
MO_READER_PORT=5000 mo-reader-web     # otro puerto
MO_READER_HOST=127.0.0.1 mo-reader-web
MO_READER_NO_OPEN=1 mo-reader-web     # servidor sin abrir navegador
```

---

## 6. Problemas comunes

**El puerto 5173 está ocupado**

```bash
mo-reader-web stop
mo-reader-web status
```

Si otra aplicación usa el puerto, ciérrala. No uses `MO_READER_PORT` para la
biblioteca real: cambiaría el origen y verías datos vacíos. Para pruebas usa
`npm run dev` (puerto 5174) o un perfil de navegador distinto.

**«command not found: mo-reader-web»**

`~/.local/bin` debe estar en el `PATH`. Abre una terminal nueva o ejecuta:

```bash
hash -r
```

**No aparece «Mo Reader» en el menú**

```bash
update-desktop-database ~/.local/share/applications
```

Comprueba también que el archivo existe:

```bash
cat ~/.local/share/applications/mo-reader.desktop
```

**Al abrir Mo Reader se enfoca una terminal en lugar de la app**

El lanzador identifica la ventana por su clase de webapp
(`brave-localhost__-Default`, `chromium-localhost__-Default`…) y su título, no
por el texto suelto «Mo Reader». Así una terminal o sesión cuyo título menciona
el proyecto (por ejemplo, «MO Reader backup synchronization») no se confunde
con la aplicación. Si aun así no aparece la ventana:

```bash
mo-reader-web status
hyprctl clients | grep -i "mo reader"
```

El acceso directo apunta al script del repositorio, así que estos cambios no
requieren reinstalarlo.

**Aparecen dos «Mo Reader» en el menú**

Pasa si además se creó una webapp con `omarchy-webapp-install`, que genera
`~/.local/share/applications/Mo Reader.desktop`. Esa entrada apunta a
`http://localhost:5173/` pero **no arranca el servidor**, así que falla si la
app no está sirviéndose. El lanzador del proyecto es `mo-reader.desktop`.

Elimina la duplicada con:

```bash
omarchy-webapp-remove "Mo Reader"
# o bien
rm "$HOME/.local/share/applications/Mo Reader.desktop"
```

**La compilación falla**

```bash
npm run check
tail -n 60 /tmp/mo-reader-preview.log
```

El lanzador muestra una notificación crítica cuando falla.

**Faltan dependencias**

```bash
cd <repo>
npm ci
```

**La biblioteca pide permiso otra vez**

Chromium pide reconfirmar el acceso a la carpeta después de reiniciar. Usa el
botón **Reconectar** en la app. No cambies la ruta ni el puerto.

**Uso offline**

El service worker se instala al abrir la app una vez. Después, la app abre sin
red. Si actualizas el proyecto, `mo-reader-web` recompila y la app muestra
«Nueva versión disponible».

---

## 7. Desinstalar

```bash
cd <repo>
./scripts/install-desktop-shortcut.sh --uninstall
```

Elimina el lanzador y la entrada del menú. **No** borra el repositorio, la
biblioteca de sesiones ni tus datos (IndexedDB). Para borrar los datos, hazlo
desde la configuración del navegador para el sitio `localhost:5173`.

---

## 8. Cómo funciona por dentro

- `scripts/mo-reader-web` resuelve la raíz del repositorio desde su propia
  ubicación (`readlink -f`), por lo que funciona aunque la carpeta tenga otro
  nombre o esté en otra ruta.
- Si `localhost:5173` responde, no recompila ni inicia otro servidor.
- Si algún archivo de `src/`, `public/`, `index.html`, `package.json` o
  `vite.config.ts` es más nuevo que `dist/index.html`, recompila.
- Lanza `npm run preview` en segundo plano, con el log en
  `/tmp/mo-reader-preview.log`, y abre una ventana de aplicación con
  `omarchy-launch-or-focus-webapp` (respaldo: `omarchy-launch-webapp`,
  `omarchy-launch-browser`, `xdg-open`).
- Usa el navegador por defecto de Omarchy, por lo que comparte perfil y datos
  (IndexedDB, SRS, permisos de carpeta) con la pestaña que ya usabas.
- No abre ninguna ventana de terminal.
