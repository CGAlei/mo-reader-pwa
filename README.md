# Mo Reader PWA

Aplicación web independiente y offline-first para estudiar chino simplificado
con audio, karaoke sincronizado, subtítulos opcionales, diccionario local, SRS
y herramientas de enriquecimiento bajo demanda.

## Primera versión

- Biblioteca local por temas y sesiones recientes.
- Barra lateral con modos Árbol, Recientes y Favoritos, y acciones plegables.
- Audio `.mp3`, `.m4a` y `.wav` con karaoke sincronizado.
- Marcas vectoriales de tono sobre cada carácter (conmutables, sin pinyin).
- Subtítulos españoles opcionales mediante `.es.json`.
- Estructura temática `Importado` / `Sesiones derivadas`.
- Audio externo sin clasificar en `00 - Nuevas generaciones/Importado`.
- Sesiones hijas en el tema de la sesión madre.
- Diccionario local, “Mis palabras”, favoritos y repaso SRS.
- Tarjeta de palabra con formas de decirlo y relaciones por carácter compartido.
- Búsqueda de oraciones en caché sobre toda la biblioteca; banco contextual permanente.
- Explicaciones contextuales guardadas localmente.
- Interact: corrección de tus oraciones y conversación en chino con roles separados.
- Resaltado del vocabulario propio dentro de las respuestas y detección de errores repetidos.
- Backup y restauración de progreso, fichas, SRS y audio generado.
- Copia opcional de los backups en Google Drive para restaurarlos en Android.
- Instalación como PWA y lectura local sin servidor de reproducción.

## Requisitos

- Node.js y npm.
- Chromium/Chrome recomendado, especialmente en Android.
- Una biblioteca de sesiones con parejas de audio y JSON.

Las funciones básicas no necesitan API keys. OpenRouter, ElevenLabs y Azure
Speech son enriquecimientos opcionales iniciados desde la interfaz.

## Instalación

```bash
npm install
npm run dev
```

Para validar y construir:

```bash
npm run check
npm run start
```

Abre la URL que indique Vite. Conserva el mismo origen y puerto para que Chrome
pueda restaurar permisos de biblioteca y datos locales.

## Restaurar en otro ordenador

Requiere Node 22.12 o superior.

```bash
git clone https://github.com/CGAlei/mo-reader-pwa.git
cd mo-reader-pwa
npm ci
npm run build
```

La app compilada queda en `dist/`. `npm run build` también genera el service
worker con la lista completa de recursos offline (interfaz, modales, fuentes y
segmentador).

El repositorio contiene **código, pruebas y documentación**, no tus datos. En el
equipo nuevo:

1. Instala el acceso directo:
   `./scripts/install-desktop-shortcut.sh`
2. Abre **Mo Reader** y entra en **Ajustes → Datos y backup**.
3. Conecta **Google Drive** con el mismo Client ID y Client secret y pulsa
   **Restaurar** sobre el backup más reciente. Si no usas la nube, copia el ZIP
   a mano y usa **Restaurar backup**.
4. Usa siempre `http://localhost:5173/`: el origen es la identidad de los datos.

Detalle del proceso y de qué se guarda dónde:
[Base de conocimiento](docs/AI_KNOWLEDGE_BASE.md#migrar-todo-a-otro-ordenador).

## Acceso directo en el menú de aplicaciones (Omarchy)

Para abrir la webapp sin escribir comandos: búscala como **Mo Reader** en el
lanzador de aplicaciones.

```bash
cd mo-reader-pwa
npm ci
npm run build
./scripts/install-desktop-shortcut.sh
```

Instrucciones completas, comandos útiles y solución de problemas:
[docs/DESKTOP_SHORTCUT.md](docs/DESKTOP_SHORTCUT.md).

## Uso offline en Android con SimpleHTTP

1. Copia la carpeta `dist/` al teléfono.
2. Sírvela con SimpleHTTP en `http://localhost:PUERTO`. Mantén siempre el mismo
   puerto: los datos, permisos y el service worker se guardan por origen.
3. Abre la URL una vez en Chrome Android para que el service worker precargue
   la app.
4. Usa "Instalar app" para añadirla a la pantalla de inicio. A partir de ahí
   funciona sin internet.
5. No borres los datos del sitio y haz backups ZIP periódicos.
6. Para pasar el progreso entre el equipo y el móvil, conecta Google Drive en
   **Ajustes → Datos y backup** y restaura el backup desde el otro dispositivo.
   Ver [Backup en Google Drive](docs/BACKUP_CLOUD.md).

## Biblioteca recomendada

```text
sessions/
├── 00 - Nuevas generaciones/
│   ├── Importado/
│   └── Sesiones derivadas/
├── 01 - Política y conflictos/
│   ├── Importado/
│   └── Sesiones derivadas/
└── .../
```

Cada sesión vive en su propia carpeta y combina un JSON y un audio con el mismo
nombre base. El JSON español es opcional:

```text
Tema/Importado/Nombre de sesión/
├── Nombre de sesión.json
├── Nombre de sesión.mp3
└── Nombre de sesión.es.json
```

## Documentación

- [Instalación](docs/INSTALLATION.md)
- [Backup en Google Drive](docs/BACKUP_CLOUD.md)
- [Base de conocimiento para agentes](docs/AI_KNOWLEDGE_BASE.md)
- [Acceso directo en el menú](docs/DESKTOP_SHORTCUT.md)
- [Manual de uso](docs/USER_MANUAL.md)
- [Funciones y límites](docs/FEATURES.md)
- [Precauciones y seguridad](docs/SECURITY.md)
- [Arquitectura](docs/ARCHITECTURE.md)
- [Preguntas frecuentes](docs/FAQ.md)
- [Checklist de publicación](docs/RELEASE_CHECKLIST.md)

## Privacidad

La biblioteca, el progreso, el SRS, las fichas y las preferencias permanecen
locales. Las claves se introducen desde **IA y voz** y nunca deben escribirse
en el repositorio, en backups compartidos, en logs ni en el bundle.

No publiques audios, bibliotecas de sesiones ni datos personales junto al
código.

## Licencia

El repositorio es privado. No se concede licencia pública por defecto.
