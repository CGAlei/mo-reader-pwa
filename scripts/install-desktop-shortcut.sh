#!/usr/bin/env bash
# Instala el acceso directo "Mo Reader" en el menú de aplicaciones.
#
# Uso:
#   ./scripts/install-desktop-shortcut.sh             Instala o actualiza.
#   ./scripts/install-desktop-shortcut.sh --uninstall Elimina el acceso.
#
# No modifica la configuración de Hyprland ni añade atajos de teclado.

set -euo pipefail

SELF="$(readlink -f "${BASH_SOURCE[0]}")"
REPO="$(cd "$(dirname "$SELF")/.." && pwd)"
LAUNCHER="$REPO/scripts/mo-reader-web"
BIN_DIR="$HOME/.local/bin"
LINK="$BIN_DIR/mo-reader-web"
APPS_DIR="$HOME/.local/share/applications"
DESKTOP_FILE="$APPS_DIR/mo-reader.desktop"
ICON="$REPO/public/icons/mo-reader-192.png"

UNINSTALL=0
for arg in "$@"; do
  case "$arg" in
    --uninstall) UNINSTALL=1 ;;
    -h|--help) sed -n '2,9p' "$SELF" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Opción desconocida: $arg" >&2; exit 2 ;;
  esac
done

refresh_cache() {
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPS_DIR" >/dev/null 2>&1 || true
}

if [[ "$UNINSTALL" -eq 1 ]]; then
  rm -f "$DESKTOP_FILE" "$LINK"
  refresh_cache
  echo "Acceso directo eliminado:"
  echo "  $DESKTOP_FILE"
  echo "  $LINK"
  echo "El repositorio y tus datos no se han tocado."
  exit 0
fi

[[ -f "$LAUNCHER" ]] || { echo "No se encontró $LAUNCHER" >&2; exit 1; }
chmod +x "$LAUNCHER"

mkdir -p "$BIN_DIR" "$APPS_DIR"
ln -sfn "$LAUNCHER" "$LINK"

{
  echo "[Desktop Entry]"
  echo "Type=Application"
  echo "Version=1.0"
  echo "Name=Mo Reader"
  echo "Comment=Abre la webapp Mo Reader (compila si hace falta y sirve en localhost:5173)"
  echo "Exec=$LINK"
  [[ -f "$ICON" ]] && echo "Icon=$ICON"
  echo "Terminal=false"
  echo "Categories=Education;Languages;"
  echo "Keywords=chinese;mandarin;reader;pwa;mo;"
  echo "StartupNotify=false"
} > "$DESKTOP_FILE"
chmod +x "$DESKTOP_FILE"

refresh_cache

echo "Acceso directo instalado:"
echo "  Lanzador: $LINK -> $LAUNCHER"
echo "  Menú:     $DESKTOP_FILE"
echo
echo "Abre 'Mo Reader' desde el lanzador de aplicaciones (SUPER + SPACE → Apps)."
echo "Para eliminarlo: $REPO/scripts/install-desktop-shortcut.sh --uninstall"
