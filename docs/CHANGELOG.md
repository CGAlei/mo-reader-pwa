# Changelog

## 2026-11-27 · Barra lateral: modos de biblioteca, favoritos y acciones plegables

Base anterior: `ace37bc` (`feat: tarjeta de palabra, concordancia de caracteres y búsqueda en caché`).

### Biblioteca

- Selector de tres modos: **Árbol**, **Recientes** y **Favoritos**, con contador en los dos últimos.
- La búsqueda «autor o sesión» se comparte entre los tres modos y se limpia al cambiar de modo.
- Las carpetas de primer nivel se presentan como autores: fila destacada, contador y rama con guía lateral.
- Las sesiones derivadas muestran la insignia `衍生`, se marcan con un borde de acento y el sufijo se oculta del título visible (`session-display`).
- Lista plana para Recientes y Favoritos, con la categoría como subtítulo.
- Estrella de favorito en cada fila y en la barra superior, con `aria-pressed` y etiquetas accesibles.
- Los cuatro botones inferiores viven ahora en un acordeón **plegado por defecto** («Acciones de la biblioteca»), con línea, flecha y `aria-expanded`/`aria-controls`, para no tapar la lista cuando hay pocas sesiones.

### Favoritos de sesión

- `favorite-sessions` guarda `{ [sessionId]: addedAt }` en `localStorage` (`mo-reader-pwa:favorite-sessions:v1`), valida fechas y descarta registros dañados.
- Evento `mo-reader:favorite-sessions-changed` para sincronizar la interfaz.
- `readerState.favoriteSessions` se exporta con el estado del lector y se restaura **fusionando**: no pierde los favoritos existentes y conserva la fecha más reciente.
- `BACKUP_VERSION` sigue en **16**: el campo es opcional y los backups anteriores restauran sin cambios.

### Pruebas

- **63 archivos / 355 tests**, typecheck y build limpios.
- Nuevos tests: `session-display`, `favorite-sessions` y persistencia de favoritos en el estado del lector.

### Observaciones de uso (prueba de 2 horas)

- Pendiente: botón **Colapsar todo** en el modo Árbol para cerrar todas las ramas de una vez, sin ir carpeta por carpeta.
- El acordeón de acciones resuelve el ruido visual cuando una carpeta tiene una sola sesión; el modo elegido no se recuerda entre recargas.
- En pantallas estrechas la estrella de la barra superior se oculta; la de cada fila sigue disponible.

### Limitaciones conocidas

- El modo de biblioteca (Árbol/Recientes/Favoritos) vuelve a Árbol al recargar.
- La insignia usa el término chino `衍生` aunque el resto de la interfaz esté en español.
- La búsqueda también encuentra por ruta, aunque el texto visible hable de «autor».

### Reversión

El cambio se puede revertir con `git revert <sha>`. No hay migración de esquema ni de backup: los favoritos son un campo opcional del estado del lector y la clave de `localStorage` puede descartarse sin afectar la lectura.

## 2026-11-27 · Tarjeta de palabra, concordancia de caracteres y búsqueda de oraciones en caché

Base anterior: `2364da1` (`feat: filtro Con oraciones en Mis palabras`).

### Biblioteca

- Árbol de carpetas real, breadcrumb, botón de subida y búsqueda recursiva por nombre.
- Catálogo recordado de sesiones y rutas (localStorage + IndexedDB) **sin handles**, para abrir la biblioteca sin recorrerla.
- Memoria por biblioteca de la última carpeta y de las ramas expandidas.
- Recorrido tolerante: timeouts, carpetas omitidas sin bloquear, progreso visible y cierre garantizado del panel.
- Apertura de sesiones con handles directos obtenidos del recorrido; petición de permiso en el mismo gesto del usuario.
- “Reiniciar conexión” y modo seguro (`?safe=1`) que solo descartan punteros de biblioteca.
- Pantalla de carga y reintento en `index.html` si React no llega a montar.

### Tarjeta de palabra

- Las tres acepciones se muestran siempre en una columna, en móvil y en tableta.
- Interlineado unificado con `--word-line-height: 1.5` entre acepciones y explicación china.
- “Formas de decirlo” sin acordeón ni rótulos: aparece al abrir la palabra.
  - Alternativas como píldoras con `+`/`✓`.
  - Colocaciones como texto plano separado por `·` (no son pulsables).
  - Relaciones por carácter compartido, con el hanzi en acento y el marcador `字`.
  - Límites: 3 alternativas, 3 colocaciones y 3 caracteres.
- Relaciones por carácter calculadas localmente contra el diccionario completo y las palabras guardadas; las guardadas tienen prioridad.
- Rastro de navegación `体面 › 有面子` con pila interna; el botón atrás del sistema vuelve un paso y el `×` cierra todo.
- La vista interna se reinicia al cambiar de palabra: no se hereda Oraciones/Tutor/insight de la tarjeta anterior.
- Guardas contra fichas huérfanas: no se genera explicación sin pinyin y significado; recuperación de fichas antiguas mediante `i` y “Completar ficha léxica”.
- La ficha nueva incluye `alternativesZh` opcional (prompt v4). `WORD_INSIGHT_VERSION` sigue en 2: sin migración.
- El backup conserva `alternativesZh` y el resto de la ficha tal cual.

### Búsqueda de oraciones

- La caché de oraciones por sesión se consulta **antes** de materializar archivos.
- La firma de archivo solo se usa al guardar; en caché caliente no hay lecturas de File System Access ni Jieba.
- Los índices se invalidan al releer la carpeta o reiniciar la conexión; guardar/borrar una traducción invalida solo su sesión.
- El banco de oraciones (`wordReferences`) es permanente y va al backup; el índice (`sessionSentenceIndex`) es descartable.
- Log de diagnóstico `[Mo Reader][references]` con `cacheHits`, `cacheMisses`, `materializeMs`, `parseMs` y `totalMs`.
- Pruebas: la segunda búsqueda no llama a `getFile`; `clearSessionSentenceIndexes` invalida correctamente.

### Pruebas

- **60 archivos / 348 tests**, typecheck y build limpios.
- Nuevos tests: `word-memory-map`, `character-relations`, `dictionary-entry`, `word-modal-stack`, catálogo/navegación/árbol de biblioteca y caché de búsqueda.

### Limitaciones conocidas

- La primera búsqueda después de “Releer carpeta” o de restaurar un backup reindexa todas las sesiones; puede tardar. La fase de handles directos queda pendiente.
- El orden de las oraciones todavía prioriza variedad y sesión actual; falta el criterio por longitud contextual (4–24 palabras, más cortas primero).
- Validación final en tableta pendiente; la lógica está probada en uso real y en tests.
- Editar un `.json` por fuera sin releer la carpeta puede dejar el índice de búsqueda desactualizado. El banco no se borra; “Releer carpeta” reconstruye el índice.

### Reversión

El cambio se puede revertir con `git revert <sha>`. No hay migración de esquema ni de backup; el índice de oraciones es una caché reconstruible.
