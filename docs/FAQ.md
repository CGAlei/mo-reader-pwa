# FAQ

## ¿Necesito una API key para leer?

No. Lectura, audio local, karaoke, progreso y SRS funcionan sin proveedores.

## ¿Por qué no aparece una sesión?

Pulsa **Releer carpeta actual** y comprueba que el audio y el JSON tienen el
mismo nombre base y están en la misma carpeta.

## ¿Por qué se pide `sessions` para importar audio?

El audio externo queda sin clasificar y se guarda en `00 - Nuevas generaciones`.
Para crear esa carpeta hermana, el navegador necesita permiso sobre la raíz.

## ¿La traducción puede conservar palabras chinas?

La política actual: **el subtítulo debe quedar en español**. El prompt pide
traducir términos difíciles en una o dos palabras, sin glosas largas ni hanzi.

La validación, como red de seguridad, acepta una línea con un término chino
siempre que tenga texto en español (p. ej. «nuevo啃老»); solo rechaza líneas
sin ninguna palabra en español. Si el modelo deja chino, se reintenta la
reparación antes de dar el lote por fallido.

Al terminar cada traducción la consola registra métricas de legibilidad (líneas
largas, líneas rápidas >22 caracteres/segundo y líneas sin traducir).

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

## ¿Cómo paso el progreso del ordenador al móvil?

Con **Ajustes → Datos y backup → Backup en la nube**. Conecta la misma cuenta de
Google Drive en ambos dispositivos, sube el backup en uno y pulsa **Restaurar**
en el otro. La restauración fusiona y conserva lo más reciente. Se necesitan
unos minutos de configuración inicial del Client ID; pasos en
[BACKUP_CLOUD.md](BACKUP_CLOUD.md).

También puedes seguir usando **Exportar backup** y pasar el ZIP a mano: la
restauración desde archivo funciona igual.

## ¿Por qué cambia el progreso al mover una sesión?

La identidad histórica incluye la ruta. Conserva un backup antes de reorganizar.
