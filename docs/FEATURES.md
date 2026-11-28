# Funciones y límites

## Funciones

- índice recursivo de bibliotecas;
- barra lateral con modos Árbol, Recientes y Favoritos;
- favoritos de sesión persistentes, incluidos en el backup;
- acciones de biblioteca plegables para reducir el ruido visual;
- MP3, M4A y WAV;
- karaoke por palabra y segmentos;
- subtítulos `.es.json`;
- sesiones recientes y progreso local;
- diccionario local y fichas léxicas;
- tarjeta de palabra con tres acepciones, formas de decirlo y relaciones por carácter compartido;
- rastro de navegación entre palabras de la tarjeta;
- Mis palabras, favoritos y SRS;
- explicaciones contextuales locales;
- oraciones de contexto por palabra, con audio original recortado o TTS permanente;
- búsqueda de oraciones en caché sobre toda la biblioteca; el banco contextual es permanente y va en el backup;
- exportación de texto y prompts;
- backup con audio generado, oraciones y audios TTS;
- recuperación de borradores y PWA instalable.

## Proveedores opcionales

- OpenRouter: fichas y texto de sesiones.
- ElevenLabs: TTS, alineación y transcripción.
- Azure Speech: TTS alternativo.

La lectura cotidiana no depende de estos proveedores.

## Límites

- No hay sincronización automática entre dispositivos.
- El selector de carpetas pertenece al navegador.
- Los permisos dependen de Chrome y del mismo origen.
- Mover una sesión puede cambiar su identificador basado en ruta.
- La primera búsqueda después de “Releer carpeta” o de restaurar un backup reindexa las oraciones; puede tardar.
- Un cargo aceptado por un proveedor no puede deshacerse desde la PWA.
