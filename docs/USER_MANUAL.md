# Manual de uso

## Biblioteca

Pulsa **Seleccionar carpeta** y elige `sessions` o `MoReader`. Mo Reader
recorre rutas y nombres sin cargar todos los audios. Al abrir una sesión carga
solo sus archivos. Usa **Releer carpeta actual** después de copiar o mover
archivos fuera de la aplicación.

Dentro de cada tema se muestran:

- **Importadas**: sesiones originales y audios externos.
- **Sesiones derivadas**: versiones creadas desde otra sesión.

## Lectura y palabras

Abre una sesión para usar karaoke, velocidad y subtítulos. Toca una palabra
para guardarla en **Mis palabras**, marcarla como favorita o enviarla al repaso
SRS. Las fichas nuevas de IA son provisionales hasta revisarlas.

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

Exporta backups para conservar progreso, palabras, SRS, fichas, preferencias y
audio generado. Las API keys no se incluyen.
