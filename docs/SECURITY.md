# Precauciones y seguridad

## Modelo de amenaza

- Mo Reader no tiene backend ni telemetría. La biblioteca, el progreso, las
  palabras, las oraciones y los TTS viven en IndexedDB/OPFS del origen.
- Las únicas salidas de red son OpenRouter, ElevenLabs, Azure Speech y Google
  Drive, y solo cuando el usuario inicia esas funciones.
- No hay scripts remotos, analítica, WebSocket ni `eval`. Las dependencias están
  fijadas en `package-lock.json`; `npm audit` debe quedar sin vulnerabilidades.
- El backup ZIP contiene datos personales (palabras, oraciones, TTS, ajustes)
  pero no API keys. Al subirlo a Drive, la protección es la de la cuenta de
  Google; la app no añade cifrado propio.
- El Client secret y el refresh token de Drive viven en `localStorage` del
  origen. Quien tenga acceso a ese perfil del navegador puede leerlos; no hay
  una ganancia real en cifrarlos con una contraseña local.
- Los audios TTS se validan con tamaño, duración y SHA-256 antes de guardarse.
  El backup vuelve a verificar tamaño y checksum al restaurar.

Recomendaciones operativas: usa una cuenta de sistema y un perfil de navegador
personales, activa 2FA en Google, no compartas la carpeta **Mo Reader** y revoca
el acceso desde `myaccount.google.com/permissions` si vendes o prestas el
dispositivo.

## Nunca versionar

- API keys, PATs o `.env`;
- backups personales y audios;
- bibliotecas de sesiones;
- progreso exportado y logs privados;
- credenciales del navegador.

Revisa siempre `git status` antes de publicar. Concede permiso de escritura
solo a la biblioteca que quieras modificar y conserva un backup antes de
reorganizarla.

Antes de una operación pagada revisa texto, proveedor y voz. El audio se
persiste localmente y se conserva un borrador recuperable, pero una solicitud
ya aceptada por un proveedor puede generar cargo aunque la red falle después.

## Google Drive

La copia en la nube es opcional. Usa el scope `drive.file` (solo archivos
creados por la app) y guarda el refresh token en `localStorage` del origen,
junto con el Client secret del cliente Desktop. Google no trata ese secret como
confidencial en apps instaladas: la protección real es PKCE y la redirección de
bucle local. Desconecta desde Ajustes o revoca el acceso en
[la cuenta de Google](https://myaccount.google.com/permissions) si vendes o
prestas el dispositivo. Nunca publiques el Client ID junto a capturas que
muestren tu correo ni compartas la carpeta **Mo Reader** con terceros.
