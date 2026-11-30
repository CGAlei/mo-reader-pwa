# Manual de uso

## Biblioteca

Pulsa **Seleccionar carpeta** y elige `sessions` o `MoReader`. Mo Reader
recorre rutas y nombres sin cargar todos los audios. Al abrir una sesión carga
solo sus archivos. Usa **Releer carpeta actual** después de copiar o mover
archivos fuera de la aplicación.

Dentro de cada tema se muestran:

- **Importadas**: sesiones originales y audios externos.
- **Sesiones derivadas**: versiones creadas desde otra sesión, con la insignia
  `衍生`.

La barra lateral tiene tres modos:

- **Árbol**: autores y carpetas, con la última carpeta recordada.
- **Recientes**: últimas sesiones abiertas en una lista plana.
- **Favoritos**: sesiones marcadas con la estrella `☆`.

La estrella de cada fila (y la de la barra superior) marca o desmarca una
sesión. Los favoritos se guardan en este dispositivo y viajan en el backup. El
buscador encuentra autores y sesiones en los tres modos.

Los cuatro botones de mantenimiento —crear desde audio existente, releer
carpeta actual, elegir biblioteca o tema y reiniciar conexión— están plegados
bajo **Acciones de la biblioteca**. Toca la línea con la flecha para
desplegarlos.

## Lectura y palabras

Abre una sesión para usar karaoke, velocidad y subtítulos. La velocidad usa
**0.8×, 0.9× y 1×** para evitar la distorsión de voces a velocidades extremas.
El texto acompaña la lectura de forma continua: la línea activa se ancla en la
parte media y se desliza hacia la siguiente mientras avanza el audio. En los
controles expandidos, **Tonos** muestra la marca de contorno del tono sobre
cada carácter, con un color suave por tono y sin pinyin; el tono neutro queda
sin marca. Toca una palabra para guardarla en **Mis palabras**, marcarla como
favorita o enviarla al repaso SRS. Las fichas nuevas de IA son provisionales
hasta revisarlas.

## Oraciones de contexto

En la ficha de una palabra, el botón **Oraciones** busca frases donde aparece
esa palabra en todas las sesiones cargadas. Los resultados se guardan en un
banco local que sobrevive a cambiar de biblioteca.

- La hora de cada tarjeta reproduce **solo esa oración**, dentro de la ficha.
- **Ir al lector** abre la sesión de origen y salta al punto.
- **♪ TTS** genera una voz con ElevenLabs (o Azure como respaldo) y reemplaza
  el audio de sesión de esa oración de forma permanente.
- Las oraciones y los audios TTS se incluyen en el backup v16.
- Si una sesión ya no está disponible, la frase sigue visible y se puede
  escuchar con TTS.

## Audio externo

El audio externo no hereda el tema de la última sesión. Con la raíz `sessions`
conectada se guarda en:

```text
00 - Nuevas generaciones/Importado/
```

Después puede clasificarse en un tema definitivo.

## Sesiones derivadas

Una hija hereda el tema de su sesión madre y se guarda en:

```text
Tema/Sesiones derivadas/
```

El texto se revisa antes de solicitar audio pagado. Si hay un borrador
recuperable, Mo Reader intenta reutilizarlo.

## Backups

Exporta backups para conservar progreso, palabras, SRS, fichas, preferencias,
audio generado, oraciones de contexto y audios TTS. Las API keys no se incluyen.
