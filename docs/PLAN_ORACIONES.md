# Plan de implementación — Banco de oraciones (“Oraciones”)

> Estado: hitos 0–7 implementados. Pendiente el pulido final (hito 8) y las
> mejoras P2 de la auditoría (hash más fuerte, extracción del hook, recorte por
> silencio).
> Fecha: 2026-11-22.
> Reemplaza al botón **Combinaciones** de la ficha de palabra.
> Documento de control: cada hito debe quedar cerrado con tests y build antes de
> pasar al siguiente.

## 0. Objetivo

Convertir la ficha de palabra en una herramienta para volver al contexto real:

- Al consultar una palabra, buscar sus oraciones en **todas las sesiones
  cargadas** de la biblioteca actual.
- Guardar esas oraciones en un **banco persistente** (IndexedDB + JSON dentro
  del backup), independiente de la biblioteca o carpeta actual.
- Reproducir el **audio original** de la sesión si sigue disponible.
- Permitir **generar TTS con ElevenLabs** y reemplazar el audio de sesión de
  forma permanente.
- No escribir nada en carpetas de sesiones. El único archivo portable es el
  ZIP de backup.

## 1. Decisiones cerradas (invariantes)

Estas decisiones no se cambian sin actualizar este documento.

1. **Solo palabras consultadas.** No se indexa toda la biblioteca en el banco.
2. **Una oración = una tarjeta.** Si la palabra aparece 70 veces en la misma
   oración, se guarda una sola referencia con `occurrences: 70`.
3. **Sin duplicados.** La clave de deduplicación es la palabra + el texto
   normalizado de la oración.
4. **Sin límite funcional.** Se guardan todas las oraciones únicas. La UI
   muestra 20 y “Ver más”.
5. **Oración según esta regla:**
   - Cierran oración: `。`, `.`, `！`, `？`, `!`, `?`, `：`, `:` y salto de
     párrafo.
   - No cierran oración: comas, punto y coma, enumeración `、`, comillas,
     guiones, puntos suspensivos.
   - Los signos de cierre de comillas/paréntesis posteriores al punto se
     incluyen en la oración.
   - Un punto decimal (`3.5`) no corta.
   - Si no hay puntuación, se usan los segmentos o silencios largos como
     respaldo.
6. **Audio original primero.** Si la sesión está disponible y no hay TTS, se
   reproduce el fragmento exacto.
7. **TTS permanente.** Generar TTS reemplaza el audio de sesión para siempre.
   Se pide confirmación antes de hacerlo.
8. **TTS compartido por oración.** Si la misma oración sirve para dos palabras
   consultadas, el audio TTS se genera una sola vez.
9. **TTS validado y atómico.** Nunca se guarda un audio incompleto.
10. **Sin indexación en segundo plano por defecto.** La sesión abierta se
    indexa al abrirla. El resto se busca solo cuando el usuario pulsa el botón.
11. **Búsqueda progresiva y cancelable.** Los resultados aparecen mientras se
    escanea; cerrar la ficha cancela el escaneo.
12. **Caché por sesión.** Cada sesión escaneada se guarda para no volver a
    leerla. La caché no se incluye en el backup.
13. **JSON solo en IndexedDB y en el ZIP.** Nunca en la carpeta de sesiones.
14. **Cambio de biblioteca:** las referencias antiguas se conservan y se marcan
    como “Sesión no disponible”. La nueva búsqueda se fusiona con el banco.
15. **La tarjeta no se cierra al reproducir.** Se puede escuchar varios
    ejemplos seguidos. “Ir al lector” sí cierra y salta al punto.

## 2. No tocar / no romper

- No borrar las combinaciones ya guardadas. Solo se quita su botón y su vista
  de la ficha. `collocations`, `collocationAudio`, `collocationActivity` y el
  filtro “Con combinaciones” de Mis palabras siguen funcionando.
- No cambiar el formato de backups antiguos. v15 debe seguir restaurándose.
- No tocar el contrato de sesiones (`sessions/<Categoría>/...`).
- No escribir archivos en la biblioteca del usuario.
- No generar TTS automáticamente.
- No ejecutar trabajo pesado al abrir la app.
- No usar solo `segment.start`/`segment.end` para el audio: usar las palabras.

## 3. Arquitectura

### 3.1 Módulos nuevos

| Archivo | Responsabilidad |
|---|---|
| `src/domain/sentence-units.ts` | Reconstruir oraciones desde palabras/segmentos, normalizar, contar apariciones, calcular límites de audio. |
| `src/domain/word-references.ts` | Tipos del banco, ranking, fusión, claves y validación. |
| `src/domain/reference-audio.ts` | Tipos del audio TTS, firma, claves y metadatos de integridad. |
| `src/services/session-sentence-index.ts` | Índice/caché de oraciones por sesión, firma de archivo, construcción y lectura. |
| `src/services/word-references-storage.ts` | CRUD del banco en IndexedDB, búsqueda por palabra, fusión. |
| `src/services/reference-audio-storage.ts` | CRUD de audios TTS, guardado atómico, validación, checksum. |
| `src/services/reference-audio-generation.ts` | Generación con ElevenLabs/Azure, bloqueo por oración, validación. |

### 3.2 Archivos que se modifican

| Archivo | Cambio |
|---|---|
| `src/services/database.ts` | DB v16: `wordReferences`, `referenceAudio`, `sessionSentenceIndex`. |
| `src/services/enrichment-backup.ts` | Backup v16: `sentences`, `referenceAudio`, `word-references.json`; crear/restaurar/verificar. |
| `src/components/WordDetailsModal.tsx` | Sustituir vista de combinaciones por vista de oraciones. |
| `src/components/UiIcon.tsx` | Icono `references`. |
| `src/app/App.tsx` | Orquestar búsqueda, banco, reproducción, TTS y navegación. |
| `src/styles/app.css` | Estilos de la vista de oraciones y estados. |
| `docs/USER_MANUAL.md` | Explicar el botón Oraciones. |
| `docs/FEATURES.md` | Añadir “oraciones de contexto” y TTS de frases. |
| `docs/AI_KNOWLEDGE_BASE.md` | Sección de datos y backup v16. |
| `tests/*` | Nuevos tests de dominio, almacenamiento, backup y audio. |

## 4. Modelo de datos

### 4.1 Banco

```ts
export interface SentenceSource {
  sessionId: string;
  sessionName: string;
  libraryId: string;
  folderPath: string;
  start: number;
  end: number;
  lastSeenAt: string;
}

export type SentenceAudio =
  | { kind: 'session' }
  | {
      kind: 'tts';
      key: string;
      provider: 'elevenlabs' | 'azure-speech';
      voice: string;
      model: string;
      mimeType: string;
      bytes: number;
      durationSeconds: number;
      sha256: string;
      generatedAt: string;
    };

export interface SentenceReference {
  version: 1;
  id: string;                 // hash(normalizedText)
  text: string;               // texto original, con puntuación
  normalizedText: string;     // para deduplicar
  translation?: string;
  words: string[];            // palabras consultadas que usan esta oración
  occurrences: Record<string, number>;
  sources: SentenceSource[];
  audio: SentenceAudio;
  createdAt: string;
  updatedAt: string;
}
```

Notas:

- `id` se calcula con `normalizedText`. Si la misma oración aparece en otra
  sesión, se añade una fuente; no se crea otra tarjeta.
- `words` permite que una misma oración sirva a varias palabras consultadas.
- `occurrences` guarda cuántas veces aparece cada palabra en esa oración.
- `audio.kind = 'tts'` es permanente. Las fuentes se conservan solo como
  procedencia.
- La disponibilidad de una fuente se calcula en tiempo de ejecución comparando
  `sessionId` con las sesiones cargadas. No se guarda como verdad permanente.

### 4.2 Audio TTS

```ts
export interface ReferenceAudioRecord {
  version: 1;
  key: string;                // hash(normalizedText + provider + voice + model)
  sentenceId: string;
  text: string;
  audio: Blob;
  provider: 'elevenlabs' | 'azure-speech';
  voice: string;
  model: string;
  mimeType: string;
  bytes: number;
  durationSeconds: number;
  sha256: string;
  generatedAt: string;
  status: 'complete';
}
```

- `status: 'complete'` solo se escribe después de validar.
- El registro se guarda en una sola transacción.
- El audio se comparte por `key`; dos palabras con la misma oración usan el mismo
  archivo.

### 4.3 Caché de sesión

```ts
export interface SessionSentenceIndex {
  version: 1;
  sessionId: string;
  signature: string;          // `${size}:${lastModified}`
  sentences: SentenceUnit[];
  updatedAt: string;
}

export interface SentenceUnit {
  text: string;
  normalizedText: string;
  translation?: string;
  start: number;
  end: number;
  words: string[];            // tokens de la oración
  audioStart: number;         // primera palabra - padding
  audioEnd: number;           // última palabra + padding
}
```

- Se guarda en `sessionSentenceIndex`, no en el backup.
- Se invalida si cambia `size` o `lastModified` del JSON de la sesión.
- Se puede borrar y reconstruir sin perder el banco.

## 5. Segmentación de oraciones

### 5.1 Regla

Implementar en `sentence-units.ts`:

1. Recorrer las palabras con timestamps.
2. Acumular texto.
3. Cerrar la oración cuando la última palabra termine en un terminador:
   `。 . ！ ？ ! ? ： :`
4. Cerrar también en salto de párrafo (`\n`).
5. Incluir comillas/paréntesis de cierre posteriores al terminador.
6. No cortar en comas, punto y coma, `、`, comillas, guiones ni puntos
   suspensivos.
7. No cortar en un punto decimal (`3.5`).
8. Si se llega al final de la sesión, cerrar la oración pendiente.
9. Si no hay puntuación en toda la sesión, usar `segments` como respaldo y, si
   tampoco hay, cerrar por silencios largos (> 1,2 s) o longitud máxima.

### 5.2 Normalización para deduplicar

- `trim()`.
- Colapsar espacios repetidos.
- Unificar comillas tipográficas y rectas.
- Unificar `，`/`,` y `。`/`.` solo para la clave de deduplicación, no para el
  texto mostrado.
- Mantener el texto original para mostrar y para TTS.

### 5.3 Apariciones

- Buscar primero coincidencia exacta de token (`words.includes(target)`).
- Si no hay, buscar por subcadena en el texto para palabras de 2+ caracteres.
- Contar todas las apariciones dentro de la oración.
- Una oración se guarda una vez aunque haya 70 apariciones.

### 5.4 Traducción

- Usar los segmentos con `translation` que caigan dentro del rango de la
  oración.
- Si hay varios, unirlos con espacio.
- Si no hay, `translation` queda indefinida.

### 5.5 Límites de audio original

```text
primera = primera palabra real de la oración
última  = última palabra real de la oración
inicio  = max(0, primera.start - 0.150)
fin     = última.end + 0.300
inicio  = max(inicio, fin_oración_anterior + 0.040)
fin     = min(fin, inicio_oración_siguiente - 0.040)
```

- Si `fin <= inicio`, usar los límites del segmento como respaldo.
- Si la oración es la primera/última, recortar a 0/duración.
- No recortar la primera ni la última palabra de la oración.

## 6. Búsqueda e índice

### 6.1 Al abrir una sesión

- Aprovechar el `parsed` que ya se calcula.
- Construir `SessionSentenceIndex` de esa sesión.
- Guardarlo en `sessionSentenceIndex` con su firma.
- Coste esperado: milisegundos; no bloquear la reproducción.

### 6.2 Al pulsar el botón Oraciones

Secuencia:

1. Cargar del banco las referencias de la palabra y mostrarlas al instante.
2. Si no hay ninguna, mostrar estado vacío + “Buscar en la biblioteca”.
3. Al buscar:
   - Recorrer las sesiones cargadas, priorizando la sesión abierta y las
     recientes.
   - Para cada sesión:
     - Calcular firma (`size` + `lastModified`).
     - Si la caché coincide, usar sus oraciones.
     - Si no, leer/parsear/segmentar y guardar la caché.
     - Buscar la palabra en las oraciones.
     - Fusionar en el banco (nuevas + actualizadas).
   - Ceder al navegador cada 1–3 sesiones para no bloquear la UI.
   - Actualizar progreso: “Buscando en 12 de 94 sesiones…”.
   - Permitir cancelar.
4. Mostrar las primeras 20 en cuanto estén disponibles.
5. Al terminar, mostrar el total y “Ver más”.

### 6.3 Cancelación y reanudación

- Usar `AbortController`.
- Si se cierra la ficha, abortar.
- Guardar lo encontrado hasta ese momento.
- En la siguiente búsqueda, saltar las sesiones ya cacheadas y continuar con las
  pendientes.
- No dejar procesos en segundo plano.

### 6.4 Palabras muy comunes

Antes de buscar:

- Si la palabra tiene 1 carácter o está en una lista pequeña de palabras
  frecuentes, mostrar aviso:
  “Esta palabra es muy común y puede aparecer en cientos de oraciones.
  La búsqueda puede tardar y generar una lista muy larga.”
- Botones: “Buscar de todos modos” / “Cancelar”.
- No bloquear.

### 6.5 Límite de seguridad

- Sin límite funcional.
- Si una palabra supera 5.000 oraciones únicas, detener el escaneo y mostrar:
  “Se guardaron 5.000 oraciones. Se alcanzó el aviso de seguridad.
  Puedes continuar.”
- “Continuar” reanuda; no es un límite duro.
- El valor queda en una constante para poder ajustarlo.

### 6.6 Indexación opcional

- Ajuste **“Preparar ejemplos al cargar la biblioteca”**, desactivado por
  defecto.
- Si se activa, indexa en segundo plano con aviso discreto y cancelación.
- No se implementa en la primera entrega; queda como hito posterior.

## 7. UI de la ficha

### 7.1 Botón

- Sustituir el botón de combinaciones por `references`.
- Icono: comillas o lista de líneas con un pequeño play.
- Estado activo igual que los otros botones.
- `aria-label="Oraciones de contexto"`.

### 7.2 Estados

| Estado | Contenido |
|---|---|
| Sin referencias | “Esta palabra todavía no tiene oraciones guardadas.” + “Buscar en la biblioteca”. |
| Buscando | Barra/texto de progreso + “Cancelar”. Se muestran resultados parciales. |
| Con referencias | Cabecera “N oraciones · M sesiones”, “Actualizar”, lista. |
| Error | Mensaje claro + “Reintentar”. |
| Sin sesión abierta | “Abre una sesión para buscar oraciones.” |

### 7.3 Tarjeta de oración

Cada tarjeta muestra:

- Hora de inicio (`mm:ss`) si la sesión está disponible.
- Oración china con la palabra consultada resaltada.
- Traducción española debajo, si existe.
- Nombre de la sesión (en modo biblioteca o si hay varias fuentes).
- `×N` si la palabra aparece más de una vez.
- Botón de audio:
  - `▶` original si la sesión está disponible y no hay TTS.
  - `▶` TTS si ya se generó.
  - `♪` generar TTS si no hay audio.
- Botón “Ir al lector” si la sesión está disponible.
- Botón “Regenerar TTS” si ya hay TTS.

### 7.4 Orden

1. La oración donde se hizo clic (si está en la sesión actual).
2. Una oración por sesión, para maximizar variedad.
3. Las que tengan traducción.
4. Longitud media (8–30 caracteres).
5. Una sola aparición de la palabra.
6. El resto por orden cronológico.

### 7.5 Cantidad

- 20 visibles.
- “Ver más” carga las siguientes 20.
- No renderizar cientos de tarjetas de golpe.

### 7.6 Reproducción

- La ficha permanece abierta.
- Solo un audio a la vez.
- Al tocar otra tarjeta, se detiene el anterior.
- “Ir al lector” cierra la ficha, salta al inicio de la oración y reproduce.
- Al cerrar la ficha, se detiene el audio de frase.

## 8. TTS

### 8.1 Generación

- Usar `synthesizePreferredChineseText`:
  - ElevenLabs primero.
  - Azure como respaldo si está configurado.
- Texto a generar: la oración completa mostrada.
- Antes de generar, mostrar caracteres y proveedor si la oración es larga
  (> 300 caracteres).
- No generar automáticamente.
- No generar si no hay clave configurada; ofrecer “Abrir IA y voz”.

### 8.2 Bloqueo por oración

- `Map<string, Promise<ReferenceAudioRecord>>` en memoria.
- Clave: `sentenceId + provider + voice + model`.
- Dos clics reutilizan la misma promesa.
- Si se cancela, se elimina del mapa.

### 8.3 Validación

Antes de guardar:

1. `blob.size > 0`.
2. `blob.type` empieza por `audio/`.
3. `decodeAudioData` funciona.
4. `durationSeconds` entre 0,2 y 120 s.
5. Calcular `sha256` con Web Crypto.
6. Guardar `bytes`, `durationSeconds`, `sha256`.

Si falla cualquier paso:

- No se guarda.
- No se modifica la referencia.
- Se muestra el error.
- El audio anterior (si existe) se conserva.

### 8.4 Guardado atómico

- Una sola transacción `readwrite` para `referenceAudio`.
- `put` del registro completo con `status: 'complete'`.
- Si la transacción falla, no queda registro parcial.
- Después de guardar, actualizar las referencias que compartan la oración:
  - `audio.kind = 'tts'`.
  - `audio.key`, proveedor, voz, modelo, bytes, duración, sha256.

### 8.5 Reemplazo permanente

- Antes de generar, si ya hay audio de sesión, confirmar:
  “Esto reemplazará el audio de sesión de esta oración de forma permanente.
  ¿Continuar?”
- Tras el éxito, no se vuelve a usar el audio de sesión.
- “Regenerar TTS” crea un nuevo audio; el anterior se reemplaza solo cuando el
  nuevo está validado.

### 8.6 Limpieza

- Al borrar una palabra permanentemente, eliminar sus referencias.
- Si una oración queda sin palabras, eliminar la referencia.
- Eliminar el audio TTS solo si ninguna otra referencia lo usa.
- No borrar audios TTS válidos por error.

## 9. Backup

### 9.1 Base local

- Subir `DATABASE_VERSION` de 15 a 16.
- Añadir stores:
  - `wordReferences`
  - `referenceAudio`
  - `sessionSentenceIndex` (caché, no backup)
- Crear índice `words` multiEntry en `wordReferences`.

### 9.2 Esquema

- Subir `BACKUP_VERSION` de 15 a 16.
- Añadir al manifiesto:
  - `sentences: SentenceReference[]`
  - `referenceAudio: ReferenceAudioBackupEntry[]`
- Añadir al ZIP:
  - `word-references.json` (mismo array `sentences`, legible)
  - `reference-audio/<key>.mp3`

```ts
interface ReferenceAudioBackupEntry {
  version: 1;
  key: string;
  sentenceId: string;
  file: string;
  mimeType: string;
  bytes: number;
  durationSeconds: number;
  sha256: string;
  provider: 'elevenlabs' | 'azure-speech';
  voice: string;
  model: string;
  generatedAt: string;
}
```

### 9.3 Crear backup

- Leer solo registros `status: 'complete'`.
- Verificar `blob.size === bytes`.
- Verificar `sha256` si el coste es aceptable.
- Incluir archivos y metadatos.
- Incluir `word-references.json`.
- Resumen: `sentences`, `referenceAudio`.

### 9.4 Restaurar

- Aceptar v15 sin los arrays nuevos (compatibilidad).
- Para v16:
  - Validar `sentences` y `referenceAudio`.
  - Importar audios con verificación de tamaño y checksum.
  - Fusionar referencias por `id`:
    - Unir `words`.
    - Unir `occurrences` (máximo).
    - Unir `sources` por `sessionId + start + end`.
    - Conservar TTS si existe; si ambos, el más reciente.
    - Actualizar `updatedAt`.
- Marcar disponibilidad de fuentes al abrir la biblioteca.

### 9.5 Verificar backup

- Comprobar que todos los archivos `reference-audio/` existen.
- Comprobar tamaño y checksum.
- Si falta o no coincide, error claro.
- No aceptar TTS incompletos.

## 10. Hitos

Cada hito debe terminar con `npm test`, `npm run typecheck` y build correcto.
Commit propio, mensaje en español.

### Hito 0 — Preparación

- [ ] Leer y confirmar este plan.
- [ ] Ejecutar `npm run check` para tener una línea base.
- [ ] Crear rama de trabajo si se decide.
- [ ] Añadir constantes y tipos vacíos.
- [ ] No cambiar comportamiento todavía.

**Aceptación:** build y tests iguales que antes.

### Hito 1 — Segmentación de oraciones

- [ ] Crear `src/domain/sentence-units.ts`.
- [ ] Implementar cierre por `。 . ！ ？ ! ? ： :` y salto de párrafo.
- [ ] Incluir comillas/paréntesis de cierre.
- [ ] No cortar en comas, punto y coma, `、`, guiones, puntos suspensivos.
- [ ] No cortar decimales.
- [ ] Normalizar para deduplicar.
- [ ] Contar apariciones por palabra.
- [ ] Unir traducciones de segmentos.
- [ ] Calcular `audioStart`/`audioEnd` con padding y recorte.
- [ ] Tests:
  - [ ] Una oración con punto final.
  - [ ] Dos oraciones seguidas.
  - [ ] Coma y punto y coma no cortan.
  - [ ] Dos puntos cortan.
  - [ ] Comillas de cierre incluidas.
  - [ ] Decimal no corta.
  - [ ] Párrafo corta.
  - [ ] Palabra repetida 6 veces = una oración, `occurrences: 6`.
  - [ ] Traducción combinada.
  - [ ] Límites de audio con padding.
  - [ ] Límites recortados contra vecinos.

**Aceptación:** tests de segmentación en verde; sin cambios de UI.

### Hito 2 — Modelo y almacenamiento

- [ ] Crear `src/domain/word-references.ts`.
- [ ] Crear `src/domain/reference-audio.ts`.
- [ ] Subir DB a v16 con stores e índice.
- [ ] Crear `src/services/word-references-storage.ts`.
- [ ] Crear `src/services/session-sentence-index.ts`.
- [ ] Implementar:
  - [ ] `loadReferencesForWord`.
  - [ ] `saveReference` / `mergeReferences`.
  - [ ] `deleteReferencesForWord`.
  - [ ] `loadSessionIndex` / `saveSessionIndex`.
  - [ ] `sessionSignature`.
- [ ] Tests:
  - [ ] Guardar y recuperar una referencia.
  - [ ] Índice por palabra devuelve varias oraciones.
  - [ ] Fusión no duplica la misma oración.
  - [ ] Fusión añade una fuente nueva.
  - [ ] Fusión conserva TTS existente.
  - [ ] Caché se invalida si cambia la firma.

**Aceptación:** almacenamiento probado; UI todavía sin cambios.

### Hito 3 — Búsqueda e integración

- [ ] Crear el orquestador de búsqueda en `App.tsx` o servicio aparte.
- [ ] Indexar la sesión abierta al cargarla.
- [ ] Al pulsar Oraciones:
  - [ ] Cargar banco y mostrar resultados.
  - [ ] Buscar en sesiones con caché.
  - [ ] Fusionar nuevas y actualizadas.
  - [ ] Progreso y cancelación.
  - [ ] Priorizar sesión actual y recientes.
- [ ] Aviso para palabras comunes.
- [ ] Aviso de seguridad a 5.000.
- [ ] Tests de funciones puras de búsqueda/fusión.
- [ ] Prueba manual con 3–4 sesiones.

**Aceptación:** una palabra consultada guarda oraciones reales; repetir la
búsqueda no duplica y es notablemente más rápida.

### Hito 4 — UI de oraciones

- [ ] Añadir icono `references` a `UiIcon`.
- [ ] Sustituir botón de combinaciones en `WordDetailsModal`.
- [ ] Implementar estados vacío/buscando/resultados/error.
- [ ] Lista de 20 + “Ver más”.
- [ ] Resaltar palabra en la oración.
- [ ] Mostrar traducción, fuente, hora y `×N`.
- [ ] Estilos en `app.css`.
- [ ] Quitar props/estado de combinaciones del modal y de `App.tsx`.
- [ ] Mantener almacenamiento y filtros de combinaciones.
- [ ] Prueba manual en PC y móvil.

**Aceptación:** el botón abre la vista, muestra oraciones y no rompe la ficha.

### Hito 5 — Audio original

- [ ] Implementar reproducción de clip con límites calculados.
- [ ] Reproducir con el elemento de audio principal.
- [ ] Detener al final con `setTimeout` + `timeupdate`.
- [ ] Detener al cambiar de tarjeta o cerrar la ficha.
- [ ] Mantener la ficha abierta.
- [ ] “Ir al lector” cierra y salta.
- [ ] Prueba manual: primera y última palabra completas.
- [ ] Prueba en Android.

**Aceptación:** el clip empieza y termina sin cortar palabras; no hay audio
solapado.

### Hito 6 — TTS

- [ ] Crear `src/services/reference-audio-generation.ts`.
- [ ] Crear `src/services/reference-audio-storage.ts`.
- [ ] Generar con ElevenLabs y respaldo Azure.
- [ ] Bloqueo por oración.
- [ ] Validar tamaño, tipo, decodificación y duración.
- [ ] Calcular SHA-256.
- [ ] Guardado atómico.
- [ ] Actualizar todas las referencias que comparten la oración.
- [ ] Confirmación de reemplazo permanente.
- [ ] “Regenerar TTS”.
- [ ] Errores claros.
- [ ] Tests:
  - [ ] Audio vacío rechazado.
  - [ ] Tipo inválido rechazado.
  - [ ] Duración inválida rechazada.
  - [ ] Guardado correcto con metadatos.
  - [ ] Dos clics reutilizan la misma generación.
  - [ ] Fallo no sobrescribe el TTS anterior.
  - [ ] TTS compartido entre dos palabras.

**Aceptación:** se genera un TTS válido, se reproduce y reemplaza al original
de forma permanente.

### Hito 7 — Backup v16

- [ ] Añadir `sentences` y `referenceAudio` al manifiesto.
- [ ] Añadir `word-references.json` al ZIP.
- [ ] Añadir archivos `reference-audio/<key>.mp3`.
- [ ] Verificar tamaño y checksum al crear.
- [ ] Restaurar con fusión.
- [ ] Compatibilidad con v15.
- [ ] Resumen del backup con nuevos contadores.
- [ ] Tests:
  - [ ] Roundtrip con referencias y TTS.
  - [ ] Restaurar v15 sin arrays nuevos.
  - [ ] TTS incompleto rechazado.
  - [ ] Checksum incorrecto rechazado.
  - [ ] Fusión de fuentes y palabras.
  - [ ] TTS más reciente gana.

**Aceptación:** backup y restauración completos en un perfil limpio.

### Hito 8 — Pulido y verificación

- [ ] Medir con la biblioteca real (94 sesiones, 48,4 MB).
- [ ] Comprobar que la primera búsqueda no bloquea.
- [ ] Comprobar que la segunda es rápida.
- [ ] Comprobar memoria en Android.
- [ ] Revisar accesibilidad y tamaños táctiles.
- [ ] Actualizar `USER_MANUAL.md`, `FEATURES.md`, `AI_KNOWLEDGE_BASE.md`.
- [ ] `npm run check`.
- [ ] Generar nuevo service worker.
- [ ] Prueba final en PC y Android.
- [ ] Commit final.

**Aceptación:** feature completa, documentada y verificada.

## 11. Verificación manual

### PC

1. Abrir una sesión.
2. Mantener pulsada una palabra.
3. Abrir Oraciones.
4. Ver estado vacío y buscar.
5. Ver progreso y resultados.
6. Comprobar 20 visibles y “Ver más”.
7. Reproducir audio original: primera y última palabra completas.
8. Generar TTS, confirmar reemplazo, reproducir.
9. Regenerar TTS.
10. Cerrar y reabrir: las oraciones persisten.
11. Cambiar de biblioteca: las antiguas se marcan no disponibles.
12. Buscar una palabra nueva en la nueva biblioteca: se fusiona.
13. Crear backup y comprobar `word-references.json` y `reference-audio/`.
14. Restaurar en un perfil limpio y comprobar referencias y TTS.

### Android

1. Copiar `dist/` al teléfono y servir en el mismo puerto.
2. Abrir sesión y hacer tap largo en una palabra.
3. Buscar oraciones y medir respuesta.
4. Reproducir original.
5. Generar TTS y reproducir.
6. Comprobar que no se bloquea ni se queda sin memoria.
7. Crear backup y verificar tamaño.

### Backup

1. Backup sin TTS.
2. Backup con TTS.
3. Restaurar v15 antiguo.
4. Restaurar v16.
5. Comprobar que un TTS incompleto no se acepta.
6. Comprobar que las fuentes no disponibles no rompen la UI.

## 12. Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| Primera búsqueda lenta | Caché por sesión, resultados progresivos, cancelación, sesión actual primero. |
| Biblioteca enorme | Procesar una sesión a la vez, ceder al navegador, aviso de seguridad. |
| Jieba bloquea | Solo 3/94 sesiones lo necesitan; procesarlas al final; mostrar progreso. |
| Memoria en Android | No cargar los 48 MB juntos; guardar solo oraciones; liberar JSON. |
| Duplicados | `normalizedText` + `id`; una tarjeta por oración. |
| Palabra repetida 70 veces | Una oración con `occurrences: 70`; no 70 tarjetas. |
| TTS caro | Solo por oración, confirmación, caché compartida, no automático. |
| TTS incompleto | Validación, guardado atómico, bloqueo, checksum, verificación en backup. |
| Sesión movida | `sources` múltiples; deduplicar por texto; marcar no disponible. |
| Backup grande | JSON comprimido; TTS solo bajo demanda; limpieza de huérfanos. |
| Pérdida de combinaciones | No borrar stores ni datos; solo quitar UI. |
| Ficha desde Mis palabras | Sin sesión activa, mostrar estado “Abre una sesión”. |

## 13. Estrategia de commits

Un commit por hito, con tests y build en verde:

```text
feat: segmentación de oraciones para el banco de contexto
feat: almacenamiento persistente de oraciones consultadas
feat: búsqueda progresiva de oraciones en la biblioteca
feat: vista de oraciones en la ficha de palabra
feat: reproducción precisa del audio de una oración
feat: TTS permanente y validado para oraciones
feat: backup v16 con banco de oraciones y audios TTS
docs: manual y base de conocimiento del banco de oraciones
```

## 14. Criterio de terminado

- [ ] Todos los tests pasan.
- [ ] `tsc` y build pasan.
- [ ] Service worker actualizado.
- [ ] PC y Android verificados.
- [ ] Backup/restore v16 verificado.
- [ ] v15 sigue restaurando.
- [ ] No se rompieron combinaciones, SRS, lector, escucha ni backup.
- [ ] Documentación actualizada.
- [ ] Ningún archivo escrito fuera de IndexedDB y el ZIP.

## 15. Anexo — Resultados de la medición inicial

Medición sobre `sessions/` el 2026-11-22:

| Dato | Valor |
|---|---|
| JSON de sesión | 94 |
| Tamaño total | 48,4 MB |
| Media por sesión | 527 KB |
| Máximo | 1,9 MB |
| Palabras con timestamp | 283.711 |
| Segmentos | 18.821 |
| Sesiones ya segmentadas | 91 |
| Sesiones que necesitan Jieba | 3 |
| Parseo de los 94 JSON en PC | ~0,5 s |

Conclusión: la primera pasada completa es de segundos, no de minutos. La
sesión abierta se indexa al abrirla y las consultas posteriores usan la caché.
