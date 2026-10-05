# Instalación

## Desarrollo local

```bash
npm install
npm run dev
```

Para validar todo:

```bash
npm run check
```

Para servir la build:

```bash
npm run start
```

Conserva el mismo origen y puerto para que Chrome pueda restaurar permisos de
biblioteca y datos locales.

## Android

Abre la build en Chrome Android y usa **Instalar aplicación** o **Añadir a
pantalla de inicio**. Selecciona la carpeta `sessions` y concede permiso de
lectura/escritura si vas a generar sesiones o importar audio.

Prueba lectura corta, lectura larga, pantalla apagada, restauración, backup y
modo avión antes de usar la PWA como biblioteca principal.
