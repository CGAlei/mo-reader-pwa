# Recuperación de biblioteca y compatibilidad con Chrome

## Síntoma

Después de una actualización de Chrome, la biblioteca muestra “Conecta tu biblioteca” y, al elegir una carpeta, no aparece ninguna sesión ni ningún error. La tablet y el celular pueden comportarse distinto con el mismo `dist/`.

## Causa conocida (Chrome 158 en Android)

Chrome 158 puede dejar colgadas las llamadas sobre handles de File System Access guardados en IndexedDB antes de esa versión:

- [Chromium 587468319](https://issues.chromium.org/issues/587468319)
- [Chromium 588328253](https://issues.chromium.org/issues/588328253)

El workaround de Chromium es volver a elegir la carpeta para obtener un handle nuevo. La app ahora hace eso de forma controlada y nunca espera una llamada de handle sin timeout.

## Qué hace la app desde este cambio

- Recorre y escanea con el handle recién elegido antes de tocar IndexedDB.
- No usa `isSameEntry` para identificar bibliotecas.
- Abre las sesiones con los handles de archivo obtenidos en el recorrido.
- Aplica timeout a permisos, recorrido, apertura de archivos y lectura de JSON.
- Si una subcarpeta no responde, la omite y continúa con el resto.
- Si el handle raíz no responde, borra solo el puntero de biblioteca y pide reconectar.
- Muestra el progreso y los errores dentro del panel lateral.
- El panel siempre se puede cerrar.

## Caché de biblioteca

La lista de sesiones y sus rutas se guarda en un catálogo local (localStorage + IndexedDB). **No guarda handles**, así que no puede volver a caer en el problema de Chrome 158.

- Al abrir la app, la lista aparece desde el catálogo **sin recorrer la carpeta**.
- El recorrido completo se hace solo al elegir una carpeta por primera vez, al pulsar **“Releer carpeta actual”** o al elegir otra biblioteca.
- Si se agregan o quitan sesiones fuera de la app, hay que pulsar **“Releer carpeta actual”** para actualizar la lista.
- Si el handle guardado no responde, la lista recordada sigue visible y se pide reconectar para abrir sesiones. No se recorre nada automáticamente.

## Árbol y memoria de navegación

- El panel muestra un árbol de carpetas construido desde el catálogo, sin tocar el disco.
- El breadcrumb permite volver a cualquier nivel; la flecha sube un nivel.
- La búsqueda recorre todos los sub-subdirectorios por nombre de carpeta o de sesión.
- Se recuerda la última carpeta abierta y las ramas expandidas por biblioteca.
- Al pulsar “Releer carpeta actual”, el árbol se actualiza y poda las ramas que ya no existen.
- Si la última carpeta fue borrada, la app sube al ancestro existente más cercano.
- Las sesiones se muestran en la carpeta que las contiene; no se crea un nivel redundante con el nombre de la sesión.

## Apertura de una sesión cacheada

Chrome puede conservar el catálogo pero pedir permiso de lectura en cada apertura. En ese caso:

- la lista sigue visible;
- al tocar una sesión se pide permiso en el mismo gesto y se abre esa sesión;
- si no hay handle, se abre el selector de carpeta y, después del escaneo, se abre la sesión pedida;
- el botón de la tarjeta de permiso abre la sesión pendiente o la última sesión.

La app no intenta leer archivos con un handle sin permiso, así que ya no aparece el error técnico de `getDirectoryHandle`.

## Escritura de traducciones

- Si el navegador lo permite, la traducción se escribe en la carpeta usando el handle directo de la carpeta de la sesión, no reconstruyendo la ruta desde la raíz.
- Si falla, la traducción queda en IndexedDB, se incluye en el backup y se puede descargar como `.es.json`.
- El aviso muestra el nombre del error del navegador para poder diagnosticar si es permiso, ruta o falta de soporte de escritura.

## Recuperación

1. **Reiniciar conexión de biblioteca** (al final del panel): olvida el catálogo recordado, el puntero y el índice de rutas. No toca palabras, SRS, progreso ni traducciones. Después hay que elegir la carpeta una vez.
2. **Modo seguro**: abrir `http://localhost:8080/?safe=1`. Ignora la biblioteca guardada, borra solo los punteros y permite elegir la carpeta como si fuera una instalación nueva. No borra datos de usuario.
3. Si el panel no responde, cerrar la PWA y abrirla en una pestaña normal de Chrome en el mismo origen.

No borrar “datos del sitio” sin antes hacer **Ajustes → Datos y backup → Descargar backup**: eso sí elimina palabras, SRS y progreso.

## Prueba después de cada actualización de Chrome

1. Abrir la app en un origen de prueba o en incógnito, con una carpeta de 3 sesiones.
2. Elegir la carpeta y comprobar que lista las 3 sesiones.
3. Recargar la página: la lista debe aparecer desde la caché, sin recorrer la carpeta.
4. Pulsar **“Releer carpeta actual”** y comprobar que vuelve a recorrer y mantiene las 3 sesiones.
5. Comprobar que reconecta o pide permiso, pero no se queda en blanco.
6. Abrir una sesión y reproducir audio.
7. Recién después usar el origen real.

Si el paso 2 falla, usar **Reiniciar conexión de biblioteca** o `?safe=1` y reportar el error que muestra el panel.

## Versión de referencia

La build de este cambio usa el service worker `cb3149d918f9`. Verificar que la tablet y el celular muestren el mismo build antes de comparar comportamientos.
