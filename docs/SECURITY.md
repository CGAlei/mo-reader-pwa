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
