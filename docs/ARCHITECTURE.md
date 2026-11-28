# Arquitectura

- `src/app/`: composición y flujo principal.
- `src/components/`: pantallas y modales.
- `src/domain/`: reglas puras, parser y organización de biblioteca.
- `src/services/`: filesystem, IndexedDB, proveedores y backups.
- `tests/`: contratos y flujos unitarios.

La PWA usa File System Access API cuando está disponible. Guarda el handle y un
índice ligero de rutas en IndexedDB. El escáner empareja audio y JSON por nombre
base; el audio se abre solo al seleccionar una sesión.

La biblioteca se recuerda como catálogo de rutas (sin handles) para poder abrirse
sin recorrer la carpeta. El recorrido completo queda para elegir biblioteca,
“Releer carpeta actual” o reconectar. El árbol, el breadcrumb y la búsqueda por
nombre se construyen desde el catálogo.

La barra lateral ofrece tres vistas sobre ese catálogo: **árbol**, **recientes**
y **favoritos**. Los favoritos de sesión viven en `localStorage`
(`favorite-sessions.ts`) como `{ sessionId: fecha }`; `exportReaderState` los
incluye como campo opcional y la restauración **fusiona** sin perder datos.
`session-display.ts` normaliza el sufijo `衍生` de las sesiones derivadas. Las
acciones de mantenimiento se pliegan en un acordeón cerrado por defecto.

La tarjeta de palabra combina tres capas puras en `src/domain/`:
`word-memory-map` (formas de decirlo desde la explicación china),
`character-relations` (palabras que comparten un hanzi) y `word-modal-stack`
(rastro de navegación entre palabras). No escriben datos: solo leen y navegan.

Las oraciones de contexto viven en dos estructuras separadas:
`wordReferences` es el **banco permanente** (va al backup con sus TTS);
`sessionSentenceIndex` es una **caché descartable** por sesión. La búsqueda
consulta la caché antes de materializar archivos y la invalida al releer la
biblioteca o al cambiar una traducción. Detalle y trade-offs:
[REFERENCE_SEARCH.md](REFERENCE_SEARCH.md).

Base de conocimiento operativa (OAuth de Google Drive, errores, subida y
lanzador de Omarchy): [AI_KNOWLEDGE_BASE.md](AI_KNOWLEDGE_BASE.md).

Las llamadas de IA son enriquecimiento opcional. La lectura, reproducción,
progreso y SRS se mantienen locales.

El backup se genera en streaming (`fflate`) hacia OPFS y nunca se materializa
entero en RAM. La copia en la nube es opcional: OAuth PKCE con un cliente de
escritorio de Google (`drive.file`), subida reanudable a la carpeta `Mo Reader`
y retención de los 10 backups más recientes. Restaurar fusiona con lo local y
gana el dato más reciente.
