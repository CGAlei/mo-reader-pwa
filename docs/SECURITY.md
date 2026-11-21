# Precauciones y seguridad

Nunca versionar:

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
