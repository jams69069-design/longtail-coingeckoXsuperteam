#!/usr/bin/env bash
set -euo pipefail

# Launches the Android emulator (if not already running), installs mobile deps
# if needed, and runs the MacroStrategy Expo dev build against api-rs.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MOBILE_DIR="$SCRIPT_DIR/mobile"

# Configure Android SDK & JDK 17 if not already exported in the current shell.
if [[ -z "${ANDROID_HOME:-}" && -d "$HOME/Android/Sdk" ]]; then
  export ANDROID_HOME="$HOME/Android/Sdk"
fi
if [[ -n "${ANDROID_HOME:-}" ]]; then
  export ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-$ANDROID_HOME}"
  export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
fi

if [[ -z "${JAVA_HOME:-}" ]]; then
  if [[ -d "$HOME/.jdk/jdk-17.0.12+7" ]]; then
    export JAVA_HOME="$HOME/.jdk/jdk-17.0.12+7"
  else
    jdk_candidate="$(find "$HOME/.jdk" -maxdepth 1 -type d -name 'jdk-17*' 2>/dev/null | head -n 1 || true)"
    if [[ -n "$jdk_candidate" ]]; then
      export JAVA_HOME="$jdk_candidate"
    fi
  fi
fi
if [[ -n "${JAVA_HOME:-}" ]]; then
  export PATH="$JAVA_HOME/bin:$PATH"
fi

AVD_NAME="${AVD_NAME:-}"
API_URL="${EXPO_PUBLIC_API_URL:-http://10.0.2.2:8787}"
METRO_ONLY=0

usage() {
  cat <<EOF
Uso: ./run-mobile.sh [opciones]

Opciones:
  --avd <nombre>     Nombre del AVD a iniciar (por defecto: el primero disponible)
  --api-url <url>    URL base de api-rs (por defecto: http://10.0.2.2:8787)
  --metro-only       Solo inicia el emulador y Metro (npm run dev), sin recompilar APK
  -h, --help         Muestra esta ayuda
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --avd)
      AVD_NAME="${2:?Falta el nombre del AVD despues de --avd}"
      shift 2
      ;;
    --api-url)
      API_URL="${2:?Falta la URL despues de --api-url}"
      shift 2
      ;;
    --metro-only)
      METRO_ONLY=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Opción desconocida: $1" >&2
      usage
      exit 1
      ;;
  esac
done

for cmd in node npm adb emulator; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "Error: '$cmd' no está en el PATH. Verifica Node, ANDROID_HOME y JAVA_HOME." >&2
    exit 1
  fi
done

if ! command -v java >/dev/null 2>&1; then
  echo "Error: 'java' no está en el PATH. Configura JAVA_HOME con JDK 17." >&2
  exit 1
fi

if [[ -z "$AVD_NAME" ]]; then
  AVD_NAME="$(emulator -list-avds | head -n 1 || true)"
fi
if [[ -z "$AVD_NAME" ]]; then
  echo "Error: no se encontró ningún AVD en Android Emulator." >&2
  exit 1
fi

# Start emulator only if no emulator device is already attached.
if adb devices | awk 'NR>1 && $1 ~ /^emulator-/ && $2 == "device" { found=1 } END { exit !found }'; then
  echo "[run-mobile] Emulador ya activo."
else
  echo "[run-mobile] Iniciando emulador '$AVD_NAME'..."
  nohup emulator -avd "$AVD_NAME" -no-snapshot-load >/tmp/macrostrategy-emulator.log 2>&1 &
  EMULATOR_PID=$!

  echo "[run-mobile] Esperando a que Android termine de arrancar (log: /tmp/macrostrategy-emulator.log)..."
  adb wait-for-device

  until [[ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == "1" ]]; do
    if ! kill -0 "$EMULATOR_PID" >/dev/null 2>&1; then
      echo "Error: el emulador se cerró inesperadamente. Revisa /tmp/macrostrategy-emulator.log" >&2
      exit 1
    fi
    sleep 2
  done
  echo "[run-mobile] Emulador listo."
fi

# Remind user if pointing to local api-rs and port 8787 is not reachable.
if [[ "$API_URL" == "http://10.0.2.2:8787"* ]]; then
  if ! (echo >/dev/tcp/127.0.0.1/8787) >/dev/null 2>&1; then
    echo "[run-mobile] Aviso: nada escucha en 127.0.0.1:8787. Si quieres datos locales, ejecuta: docker compose up -d api"
  fi
fi

cd "$MOBILE_DIR"

if [[ ! -d node_modules ]]; then
  echo "[run-mobile] Instalando dependencias en mobile/ (npm ci)..."
  npm ci
fi

export EXPO_PUBLIC_API_URL="$API_URL"
echo "[run-mobile] EXPO_PUBLIC_API_URL=$EXPO_PUBLIC_API_URL"

if [[ "$METRO_ONLY" -eq 1 ]]; then
  echo "[run-mobile] Iniciando Metro en modo dev-client..."
  exec npm run dev
else
  echo "[run-mobile] Compilando e instalando app en Android (expo run:android)..."
  exec npm run android
fi
