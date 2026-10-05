# Mo Reader PWA

Aplicación web independiente y offline-first para estudiar chino simplificado
con audio, karaoke sincronizado, subtítulos opcionales, diccionario local, SRS
y herramientas de enriquecimiento bajo demanda.

## Primera versión

- Biblioteca local por temas y sesiones recientes.
- Audio `.mp3`, `.m4a` y `.wav` con karaoke sincronizado.
- Subtítulos españoles opcionales mediante `.es.json`.
- Estructura temática `Importado` / `Sesiones derivadas`.
- Audio externo sin clasificar en `00 - Nuevas generaciones/Importado`.
- Sesiones hijas en el tema de la sesión madre.
- Diccionario local, “Mis palabras”, favoritos y repaso SRS.
- Explicaciones contextuales guardadas localmente.
- Backup y restauración de progreso, fichas, SRS y audio generado.
- Instalación como PWA y lectura local sin servidor de reproducción.

## Requisitos

- Node.js y npm.
- Chromium/Chrome recomendado, especialmente en Android.
- Una biblioteca de sesiones con parejas de audio y JSON.

Las funciones básicas no necesitan API keys. OpenRouter, ElevenLabs y Azure
Speech son enriquecimientos opcionales iniciados desde la interfaz.

## Instalación

```bash
npm install
npm run dev
```

Para validar y construir:

```bash
npm run check
npm run start
```

Abre la URL que indique Vite. Conserva el mismo origen y puerto para que Chrome
pueda restaurar permisos de biblioteca y datos locales.

## Biblioteca recomendada

```text
sessions/
├── 00 - Nuevas generaciones/
│   ├── Importado/
│   └── Sesiones derivadas/
├── 01 - Política y conflictos/
│   ├── Importado/
│   └── Sesiones derivadas/
└── .../
```

Cada sesión vive en su propia carpeta y combina un JSON y un audio con el mismo
nombre base. El JSON español es opcional:

```text
Tema/Importado/Nombre de sesión/
├── Nombre de sesión.json
├── Nombre de sesión.mp3
└── Nombre de sesión.es.json
```

## Documentación

- [Instalación](docs/INSTALLATION.md)
- [Manual de uso](docs/USER_MANUAL.md)
- [Funciones y límites](docs/FEATURES.md)
- [Precauciones y seguridad](docs/SECURITY.md)
- [Arquitectura](docs/ARCHITECTURE.md)
- [Preguntas frecuentes](docs/FAQ.md)
- [Checklist de publicación](docs/RELEASE_CHECKLIST.md)

## Privacidad

La biblioteca, el progreso, el SRS, las fichas y las preferencias permanecen
locales. Las claves se introducen desde **IA y voz** y nunca deben escribirse
en el repositorio, en backups compartidos, en logs ni en el bundle.

No publiques audios, bibliotecas de sesiones ni datos personales junto al
código.

## Licencia

El repositorio es privado. No se concede licencia pública por defecto.
