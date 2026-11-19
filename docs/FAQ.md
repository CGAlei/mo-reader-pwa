# FAQ

## ¿Necesito una API key para leer?

No. Lectura, audio local, karaoke, progreso y SRS funcionan sin proveedores.

## ¿Por qué no aparece una sesión?

Pulsa **Releer carpeta actual** y comprueba que el audio y el JSON tienen el
mismo nombre base y están en la misma carpeta.

## ¿Por qué se pide `sessions` para importar audio?

El audio externo queda sin clasificar y se guarda en `00 - Nuevas generaciones`.
Para crear esa carpeta hermana, el navegador necesita permiso sobre la raíz.

## El botón Traducir no hace nada (Brave y otros navegadores)

Algunos navegadores no exponen la File System Access API. Compruébalo en la
consola:

```js
typeof window.showDirectoryPicker
```

Si responde `undefined`, la app no puede escribir en tu carpeta. Desde v0.1.0 la
traducción se guarda **en el dispositivo** (IndexedDB) y aparece un aviso con
**Descargar .es.json** para que copies el archivo a la carpeta de la sesión.
Para escribir directamente en el disco, abre la app en **Chromium**.

Lectura, karaoke, SRS y traducciones locales siguen funcionando en ese navegador.

## ¿Puedo usar modo avión?

Sí, con sesiones y recursos ya locales. Las funciones de IA necesitan conexión.

## ¿Por qué cambia el progreso al mover una sesión?

La identidad histórica incluye la ruta. Conserva un backup antes de reorganizar.
