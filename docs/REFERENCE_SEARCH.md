# Banco de oraciones y búsqueda contextual

Este documento explica las dos estructuras que sostienen las oraciones de
contexto, por qué la búsqueda puede ser casi instantánea y qué trade-offs tiene.

## Banco ≠ índice

| | **Banco de oraciones** | **Índice de búsqueda** |
|---|---|---|
| Store | `wordReferences` | `sessionSentenceIndex` |
| Contenido | Oración, traducción, palabra, fuentes, audio/TTS | Oraciones reconstruidas por sesión |
| Vida | Permanente | Caché descartable |
| Si cambia la biblioteca | **No se borra** | Se invalida al releer |
| En el backup | **Sí**, con sus audios TTS | No |
| Si desaparece la sesión | La oración sigue; la fuente figura no disponible | Se reconstruye si vuelve |

El banco es el dato valioso. Una oración capturada se conserva para siempre,
aunque la sesión se mueva, se borre o cambie el audio. La fuente guarda
`sessionId`, `start`/`end` y `audioStart`/`audioEnd`; si la sesión ya no está
disponible, la interfaz desactiva la reproducción y permite generar un TTS
permanente.

El índice solo evita volver a leer y segmentar los JSON en cada búsqueda. Si se
borra, no se pierde ninguna oración guardada.

## Flujo de búsqueda

```
para cada sesión:
  ¿existe sessionSentenceIndex[sessionId]?
    sí  → usar sus oraciones (0 lecturas, 0 Jieba)
    no  → materializar transcript/traducción
          → parsear + segmentar + guardar índice
  buscar la palabra en las oraciones
  fusionar las referencias encontradas en el banco
```

La firma `size:lastModified` de los archivos se conserva **al guardar**, para
diagnóstico, pero ya no se usa para decidir si hay caché. Leerla obligaría a
abrir cada archivo en cada búsqueda, que es justo el cuello de botella en
Android SAF.

## Invalidación

- **Releer carpeta** o reiniciar la conexión: se vacían todos los índices y se
  reconstruyen en la siguiente búsqueda.
- **Guardar o borrar una traducción**: se borra el índice de esa sesión.
- **Restaurar un backup**: el store de índices ya se limpia al restaurar.
- **El banco de oraciones no se toca en ninguno de estos casos.**

Editar un `.json` por fuera de la app y no releer la carpeta puede dejar el
índice desactualizado: la búsqueda puede no ver contenido nuevo o devolver
texto/tiempos antiguos. El banco conserva lo viejo y “Releer carpeta” reconstruye
el índice.

## Rendimiento

- En caché caliente: menos de un segundo para recorrer todas las sesiones.
- Primera búsqueda tras releer o restaurar: reindexa todo; puede tardar.
- El log de cada búsqueda resume el reparto:

```
[Mo Reader][references] {
  word, sessions, cacheHits, cacheMisses,
  materializeMs, parseMs, totalMs
}
```

- `cacheHits` alto y `materializeMs` casi cero indican caché real.
- `cacheMisses` alto indica invalidación o un índice que no se pudo guardar.
- `parseMs` alto indica que Jieba/parseo domina, no el acceso a archivos.

## Ventajas

- Búsqueda instantánea en caliente sobre toda la biblioteca.
- Cero llamadas a IA y cero red.
- Menos lecturas de File System Access y menos desgaste del dispositivo.
- Permite construir el banco contextual a escala.
- Sin cambios de esquema ni de formato de backup.

## Costes y riesgos

- La caché es una foto: si cambian los archivos por fuera, puede quedar vieja.
- La primera indexación tras un refresco o una restauración es costosa.
- Los índices ocupan espacio en IndexedDB y no van al backup; son reconstruibles.
- Si la escritura del índice falla por cuota, cada búsqueda vuelve a indexar.
- Un audio reemplazado con el mismo `sessionId` puede hacer que un clip suene en
  el momento equivocado; la app no lo detecta si la sesión sigue disponible.
  La salida es releer la carpeta o generar un TTS.
- El aviso de seguridad de 5.000 referencias y el “Ver más” siguen limitando la
  cantidad mostrada; la búsqueda es rápida, no infinita.

## Orden pendiente de las oraciones

Hoy el orden prioriza la sesión abierta, la variedad por sesión y una calidad
basada en traducción y longitud en caracteres. El criterio objetivo pendiente es:

- que la oración contenga la palabra (imprescindible);
- rango útil de **4 a 24 palabras**: ni tres palabras sueltas ni un párrafo;
- dentro del rango, las más cortas primero;
- las demasiado cortas o demasiado largas, al final, no ocultas;
- decidir si se mantienen las rondas por sesión y si la sesión abierta sigue
  teniendo prioridad o solo desempata.

## Próxima fase

- Handles directos desde el recorrido para acelerar la primera indexación.
- Orden por longitud contextual.
- Validación final en tableta.
