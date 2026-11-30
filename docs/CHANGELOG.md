# Changelog

## 2026-11-30 · Scroll continuo y ventana de líneas

- El seguimiento deja de recentrar por palabra y de saltar por líneas: interpola el centro de la línea activa hacia la siguiente con el tiempo del audio. La línea se ancla al 58 % de la ventana y se desliza durante toda su duración.
- Para sesiones largas (más de 1.600 palabras) solo se monta una ventana de 8 líneas antes y 20 después de la línea activa. Dos espaciadores conservan la altura total del transcript, así que el scroll sigue siendo nativo y el DOM baja de miles de palabras a unas pocas centenas.
- Las métricas de líneas se cachean; el scroll manual actualiza la ventana cuando está en pausa y los cambios de ancho, fuente o tonos invalidan y remedan.
- Los tonos se renderizan con un `span` por hanzi en lugar de `<ruby>/<rt>`.
- Se restauró una animación breve de la palabra activa (`word-pop` 140 ms, escala 1.07).
- Nuevas pruebas de `continuousLineScrollTarget` para anclaje, interpolación, extremos y medidas inválidas.


## 2026-11-29 · Tonos vectoriales en el karaoke

- Marcas de contorno dibujadas con SVG como máscara CSS sobre cada hanzi; no se usan glifos de pinyin ni caracteres de tono.
- Trazos de tinta sutil: cuerpos de 4–5 unidades, curvas suaves y extremos afinados; el neutro reserva la fila sin marca para mantener los bloques uniformes.
- Color por tono: coral, ámbar, jade y azul polvoriento mezclados con el acento de cada tema. Las marcas inactivas se atenúan y la palabra activa conserva su tono con más luminosidad.
- El recuadro activo incluye la zona del tono y el hanzi queda más abajo dentro de la caja.
- Nuevo interruptor **Tonos** (`showTones`), persistente y reversible; al apagarlo vuelve el diseño anterior.
- `pinyin-pro` obtiene el tono por carácter y el léxico revisado actúa como override cuando coincide sílaba a sílaba.
- Nuevo `src/domain/tone-annotations.ts` y `tests/tone-annotations.test.ts` (sandhi desactivado, polifónicos, texto mixto y tradicional).


## 2026-11-28 · Uso, backup y accesibilidad de Interact

Base anterior: `a3b1f25`.

### Tokens y costo

- Cada llamada a OpenRouter guarda `prompt_tokens`, `completion_tokens`, `total_tokens` y `cost` por turno: `generation.correctionUsage` y `generation.replyUsage`.
- Si OpenRouter no informa el costo, se estima con la tabla de precios del modelo y se marca `est.`.
- La línea del turno muestra `C: modelo · tokens · costo` y `R: modelo · tokens · costo`; el historial suma tokens y costo por conversación y muestra el total acumulado del panel.
- Los metadatos de la conversación incluyen `tokens`, `costUsd` y `estimatedCost` para listar sin abrir los turnos.

### Backup

- El resumen de Datos y backup muestra conversaciones, turnos, tokens y costo.
- `verifyEnrichmentBackup` y la restauración incluyen el mismo resumen.
- Nuevo test de ida y vuelta: conversación con corrección, respuesta y uso → exportar → borrar → restaurar → verificar turnos, respuesta y tokens.

### Interfaz

- Interact pasa a ser un icono en la cabecera de la biblioteca, junto a Explicaciones, Ajustes y Cerrar. Se eliminó la entrada vertical y su espacio.
- Se quitó el aviso automático “Lista recordada. Usá Releer carpeta actual…”. La acción sigue disponible en las acciones de la biblioteca.

### Accesibilidad

- El panel de historial enfoca el buscador al abrir y devuelve el foco al botón al cerrar.
- `Escape` cierra el historial y la hoja de regeneración.
- Flechas arriba/abajo recorren las conversaciones; `Home`/`End` van a la más reciente/antigua.
- `aria-current` en la conversación activa, `aria-labelledby` en el diálogo y `role="group"` + `aria-pressed` en las variantes.
- El `aria-live` del hilo completo se reemplazó por un anuncio breve de estado.

### Pruebas

- **68 archivos / 400 tests**, typecheck y build limpios.


## 2026-11-28 · Conversación: responder primero

Base anterior: `a3b1f25`.

- El rol **Examinador** pasa a llamarse **Práctica**. Ya no reemplaza la respuesta con una consigna: **responde primero** y no agrega consignas ni preguntas de práctica que el estudiante no haya pedido.
- Se quitó la sección “Para practicar”. El estudiante decide qué palabras quiere reutilizar.
- Reglas nuevas del prompt: responder al último mensaje, no repetir el mensaje anterior, no responder solo con una pregunta y respetar un pedido explícito de respuesta o explicación.
- La cabecera de la corrección usa iconos para **Regenerar** y **Copiar**, en lugar de texto. Se separaron las filas de dureza y rol, se dio más aire antes del compositor y el botón Enviar quedó más fino.
- Los cambios de **solo puntuación** ya no se marcan ni generan “Hay cambios sin explicación del modelo”. Si no hay cambios reales, la tarjeta dice “Sin cambios”.
- Pruebas: respuesta y traducción, etiqueta Práctica y detección de puntuación.


## 2026-11-28 · Diccionario interactivo en la conversación

Base anterior: `a3b1f25`.

- La respuesta de Interact tokeniza en dos capas: primero las palabras de tu colección activa y después el diccionario local. Así una palabra guardada no queda absorbida por un compuesto más largo del diccionario.
- Todas las palabras del diccionario son clicables, con subrayado tenue. Las guardadas mantienen el acento y las que tienen repaso vencido, el brillo.
- Las palabras fuera del diccionario siguen como texto plano.
- Los chips debajo de la respuesta siguen mostrando solo tus palabras guardadas, sin llenar la tarjeta con coincidencias del diccionario.
- Tests: prioridad colección→diccionario, compuesto que no absorbe una palabra guardada y palabra solo-diccionario.


## 2026-11-28 · Regenerar turnos con modelos distintos

Base anterior: `a3b1f25`.

### Regeneración

- Botón **Regenerar** en la cabecera de la corrección y en los turnos con error.
- Hoja con dos selectores independientes: **modelo de corrección** y **modelo de respuesta**, usando la lista de modelos de IA y voz.
- Alcances: **Corrección + respuesta** (por defecto) y **Solo respuesta**. La respuesta se genera desde la variante seleccionada.
- Un modelo elegido a mano **no usa respaldo silencioso**: si falla, se muestra el error y se conserva el resultado anterior.
- El resultado se reemplaza recién cuando ambos roles terminan; si algo falla a mitad, el turno queda intacto.
- Al regenerar la corrección se borran los patrones de ese turno y se registran los nuevos, para no duplicar estadísticas.
- La regeneración usa la **dureza y el rol visibles**, no los del turno original: si cambiás a Forense antes de regenerar, la corrección se genera en Forense y el turno actualiza su etiqueta. La hoja muestra “Dureza · Rol” antes de confirmar.
- El prompt exige naturalidad nativa: una combinación comprensible pero rígida o de calco se reformula aunque sea gramatical. Ejemplo explícito: `带有章法的逻辑思维` → `有条理的逻辑思维`. Esos casos se registran como `style`.
- Cada turno guarda `generation`: modelo de corrección, modelo de respuesta, variante usada y fecha de regeneración. Se muestra en una línea discreta y viaja en el backup.

### Pruebas

- **68 archivos / 394 tests**, typecheck y build limpios.
- Nuevos tests: modelo explícito sin fallback, respaldo cuando no se elige modelo, modelo explícito de respuesta, borrado de patrones por turno y persistencia de los metadatos de generación.


## 2026-11-28 · Historial persistente de Interact

Base anterior: `a3b1f25`.

### Guardado que no falla

- **Bug corregido:** `interact-threads` usa clave externa y el guardado hacía `put(thread)` sin clave; IndexedDB lanzaba `DataError` y el error quedaba solo en consola. Ahora se guarda con `put(meta, id)` y los turnos con una clave estable `threadId:turnId`.
- Esquema normalizado: `interact-threads` guarda metadatos (título, fechas, dureza, rol, `turnCount`, último mensaje); `interact-turns` guarda un registro por turno con índice `threadId`. `DATABASE_VERSION` pasa a **18**.
- Guardar una conversación reemplaza sus turnos en una sola transacción, sin dejar restos.
- Migración automática e idempotente de las conversaciones antiguas que tenían todos los turnos en un solo registro.
- Si el guardado falla, ahora se muestra el error en la interfaz; antes solo se registraba en consola.

### Historial y navegación

- La pantalla abre la **última conversación** al entrar y recuerda la activa en `localStorage`.
- El panel de historial lista metadatos sin cargar los turnos: cantidad, fecha relativa y último mensaje.
- Búsqueda por título o último mensaje.
- Botones **Reciente** y **Antigua**, más `Alt+↑` / `Alt+↓` para cambiar de conversación y `Home` / `End` dentro del panel.
- El botón de chat sigue creando una conversación nueva.
- El backup exporta y restaura el esquema normalizado; la restauración reemplaza los turnos de cada conversación.

### Interfaz

- Etiquetas de tipo (`Estructura`, `Registro`, etc.) más chicas, sin negrita y con menos opacidad.
- La clase (`CORRECCIÓN` / `ESTILO`) pasa a texto mínimo; el protagonismo queda en la oración y en el cambio concreto.
- Más aire entre turnos (22 px) y antes del compositor; la oración del usuario y la respuesta bajan a 16 px.
- El “Por qué” mantiene el scroll interno y los fragmentos abreviados.

### Pruebas

- **67 archivos / 385 tests**, typecheck y build limpios.
- Nuevo test de ida y vuelta de `interact-storage`: guardar, listar metadatos, cargar turnos, reemplazar, borrar y migrar una conversación antigua.


## 2026-11-28 · Interact v2: cuatro variantes, diff por token y roles

Base anterior: `a3b1f25`.

### Corrección en cuatro registros

- Cada turno devuelve hasta **cuatro variantes** de la misma idea: `简洁自然`, `书面正式`, `学术严谨` y `口语随意`. La primera es la corrección mínima.
- Las variantes idénticas se descartan y la lista se recorta a cuatro.
- Cada variante trae `edits` con `op` (insert/delete/replace), fragmento original, reemplazo, tipo y una explicación de una línea.
- Los cambios se clasifican en **corrección** (error real) o **estilo** (registro, ritmo o formalidad), y se dibujan distinto.

### Diagnóstico previo y variantes incompletas

- El JSON incluye `issues`: los problemas reales detectados antes de reescribir, con fragmento, tipo y `class` (corrección o estilo).
- Una variante que todavía conserva un fragmento marcado como error se descarta. Si todas fallan, se muestran con una advertencia y el fragmento pendiente.
- Los problemas inventados (fragmentos que no existen en el texto original) se ignoran. Los de estilo no descartan variantes.
- El prompt exige que la variante `简洁自然` corrija todos los errores, aunque el cambio sea mínimo, y que cada variante difiera en una decisión estructural, no solo en sinónimos.
- Un mismo error ya no puede ser `fix` en una variante y `style` en otra: si cualquier variante o el diagnóstico lo marca como corrección, se propaga a todas comparando fragmentos por contención.
- Se piden ediciones atómicas para que el “Por qué” no muestre cláusulas enteras como un solo cambio.

### Diff local y honesto

- La IA devuelve fragmentos, no índices. La app calcula el diff por LCS, lo cruza con las ediciones y recién ahí asigna índices y colores.
- Los tokens que no cambiaron quedan **planos**: no se iluminan.
- Lo agregado o reemplazado se resalta sobre la variante; lo eliminado aparece en “Por qué”.
- Si una edición no coincide con el diff, se descarta. Si la variante es igual al texto, no se muestra ningún motivo.
- Los cambios que el modelo no explicó se marcan en gris punteado, sin inventar una razón.

### Interfaz

- Píldoras para cambiar de variante, pinyin de la variante elegida y un desplegable “Por qué” con animación de altura.
- Colores por tipo: estructura, palabra, orden, aspecto, clasificador, partícula, colocación, registro y sobrante.
- La oración corregida gana interlineado y aire; la parte baja usa un fondo más suave.
- Los reemplazos largos del “Por qué” ahora se parten en varias líneas y ya no se salen por el margen derecho.
- El “Por qué” tiene altura máxima con scroll interno, y los fragmentos largos se abrevian con el texto completo en el tooltip.
- Las marcas suben de contraste (fondo al 22% y subrayado más definido), manteniendo la diferencia entre corrección y estilo.
- La conversación baja a 16,5 px y la traducción sigue plegada.
- Las palabras de la biblioteca en la respuesta llevan subrayado sutil y chips que abren la ficha.

### Roles

- Dos ejes independientes: dureza del corrector (**Suave / Normal / Forense**) y rol de la respuesta (**Charla / Profesor / Examinador**).
- Charla y Profesor responden las preguntas de frente; el Profesor explica con precisión y admite cuando no sabe algo. El Examinador devuelve preguntas y consignas.
- Ambos ejes se guardan por conversación.

### Compatibilidad

- Las conversaciones antiguas se convierten al nuevo formato al abrirlas, con una sola variante.
- El backup sigue incluyendo conversaciones y patrones sin cambios de versión.

### Pruebas

- **66 archivos / 381 tests**, typecheck y build limpios.
- Nuevos tests: variantes y deduplicación, validación de ediciones, reemplazos, coincidencias ausentes, migración de correcciones antiguas, extracción de vocabulario, diagnóstico previo, descarte de variantes incompletas y concordancia de clasificación.


## 2026-11-28 · Interact: escribir, corregir y conversar

Base anterior: `a3b1f25` (`feat: barra lateral con modos, favoritos y acciones plegables`).

### Interact

- Nueva pantalla `interact`, accesible desde la barra superior del lector y desde el panel de biblioteca.
- **Dos roles separados en dos llamadas distintas**: una corrección crítica y un interlocutor que solo responde y mantiene el hilo. El interlocutor recibe la oración ya corregida, así responde a la intención y no al error.
- Selector de dureza **Suave / Normal / Forense**, persistido por conversación.
- El corrector devuelve la oración corregida, pinyin, motivos categorizados (falta, palabra, orden, aspecto, clasificador, partícula, colocación, registro, sobra) y una alternativa natural opcional.
- El interlocutor responde en chino (máximo 45 caracteres) con traducción al español plegable.
- Los motivos se vinculan visualmente con el tramo corregido: al pasar el cursor o enfocar un motivo se resalta el cambio correspondiente.

### Diff y vocabulario

- El diff se calcula **localmente** (LCS carácter a carácter) y se cruza con los fragmentos que declara el modelo. Si un motivo no coincide con el texto, se muestra sin resaltado inventado.
- Las palabras de la colección activa se marcan dentro de la corrección y de la respuesta; al tocarlas se abre la ficha existente. Las palabras con repaso activo llevan un resaltado distinto.
- Las palabras eliminadas se muestran tachadas y las agregadas subrayadas en la explicación de cada motivo.

### Longitud proporcional

- Componente `AiCollapsibleText`: la explicación de cada motivo se limita a 2 líneas y la respuesta a 4, con «Ver completo» cuando hace falta. La oración corregida nunca se colapsa.
- Topes duros de tokens en la API (900 corrección, 320 respuesta) y límites de extensión en el prompt, para que el tope sea red de seguridad y no un corte a mitad de frase.
- Entrada limitada a 280 caracteres, con contador.

### Persistencia y patrones

- Nuevos stores: `interact-threads` e `interact-error-log` (`DATABASE_VERSION` 17).
- Cada motivo se registra localmente; con **3 o más repeticiones en 30 días** aparece un aviso de patrón repetido.
- Al reabrir, los turnos interrumpidos pasan a estado reintentable. Si la corrección ya llegó y solo falló la respuesta, el reintento no vuelve a pagar la corrección.

### Backup

- `BACKUP_VERSION` pasa a **17**: el backup incluye conversaciones y registro de patrones.
- La restauración es idempotente: los patrones usan una clave estable y las conversaciones se fusionan por `updatedAt` (gana la más reciente).

### Credenciales y recuperación

- La apertura de IndexedDB ahora **repara sola** una base que quedó con la versión subida pero sin secciones: abre una versión más y crea las faltantes sin borrar datos. Si el upgrade está bloqueado por otra pestaña, lo informa.
- `mergeAiSecrets`: guardar con un campo vacío ya **no borra** la clave que estaba almacenada. Borrar todo requiere la acción explícita.
- Borrador de credenciales en `sessionStorage`: lo pegado sobrevive a una recarga en la misma pestaña y se descarta al cerrarla, para no perder claves si el guardado falla.
- Nuevo botón **“Borrar credenciales guardadas”** con confirmación, separado de Guardar.
- Estado visible de las credenciales (“Guardadas en este dispositivo · fecha”, “Solo durante esta sesión” o “No hay credenciales guardadas”) y aviso con reintento si la base no se puede leer.
- Si todas las claves quedan vacías, se elimina el registro en lugar de guardar un objeto vacío.

### Pruebas

- **66 archivos / 371 tests**, typecheck y build limpios.
- Nuevos tests: reconstrucción del diff, vínculo motivo↔tramo, tokenización por vocabulario, validación de la corrección, recuperación de turnos interrumpidos, render inicial de la pantalla, reparación de la base inconsistente y fusión/borrado de credenciales.

### Pendiente para la próxima pasada

- Botón «Reescribir» para repetir la oración con las pistas y comparar de nuevo.
- TTS de la oración corregida con el proveedor de voz activo.
- Exportar una conversación como sesión derivada y generar repaso SRS desde los patrones repetidos.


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
