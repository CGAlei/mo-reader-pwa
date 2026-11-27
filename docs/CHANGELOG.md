# Changelog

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
