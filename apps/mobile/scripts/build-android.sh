#!/usr/bin/env bash

set -euo pipefail

BUILD_FORMAT="${1:-aab}"
if [[ "$BUILD_FORMAT" != "aab" && "$BUILD_FORMAT" != "apk" ]]; then
  printf 'Error: 构建格式必须是 aab 或 apk：%s\n' "$BUILD_FORMAT" >&2
  exit 1
fi
BUILD_MODE="${2:-full}"
if [[ "$BUILD_MODE" != "full" && "$BUILD_MODE" != "fast" ]]; then
  printf 'Error: 构建模式必须是 full 或 fast：%s\n' "$BUILD_MODE" >&2
  exit 1
fi

MOBILE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ROOT_DIR="$(cd "$MOBILE_DIR/../.." && pwd)"
SDK_DIR="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
NDK_VERSION="${ANDROID_NDK_VERSION:-27.1.12297006}"
APP_VERSION="$(node -e "const config = require(process.argv[1]); process.stdout.write(config.expo.version);" "$MOBILE_DIR/app.json")"
SIGNING_CONFIG="$MOBILE_DIR/android-production-signing.gradle"
SIGNING_ENV_FILE="$ROOT_DIR/jks/export.sh"

if [[ ! "$APP_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+([.-][0-9A-Za-z.-]+)?$ ]]; then
  printf 'Error: apps/mobile/app.json 中的 expo.version 无效：%s\n' "$APP_VERSION" >&2
  exit 1
fi

for SIGNING_VARIABLE in \
  STILL_ALIVE_ANDROID_KEYSTORE_PATH \
  STILL_ALIVE_ANDROID_KEYSTORE_PASSWORD \
  STILL_ALIVE_ANDROID_KEY_ALIAS \
  STILL_ALIVE_ANDROID_KEY_PASSWORD; do
  if [[ -z "${!SIGNING_VARIABLE:-}" && -f "$SIGNING_ENV_FILE" ]]; then
    # shellcheck source=/dev/null
    source "$SIGNING_ENV_FILE"
    break
  fi
done

for SIGNING_VARIABLE in \
  STILL_ALIVE_ANDROID_KEYSTORE_PATH \
  STILL_ALIVE_ANDROID_KEYSTORE_PASSWORD \
  STILL_ALIVE_ANDROID_KEY_ALIAS \
  STILL_ALIVE_ANDROID_KEY_PASSWORD; do
  if [[ -z "${!SIGNING_VARIABLE:-}" ]]; then
    printf 'Error: 缺少生产签名环境变量 %s。\n' "$SIGNING_VARIABLE" >&2
    exit 1
  fi
done

if [[ ! -f "$STILL_ALIVE_ANDROID_KEYSTORE_PATH" ]]; then
  printf 'Error: 生产签名文件不存在：%s\n' "$STILL_ALIVE_ANDROID_KEYSTORE_PATH" >&2
  exit 1
fi

if [[ -z "$SDK_DIR" && -d "$HOME/Library/Android/sdk" ]]; then
  SDK_DIR="$HOME/Library/Android/sdk"
fi

if [[ -z "$SDK_DIR" || ! -d "$SDK_DIR" ]]; then
  printf 'Error: 当前未找到可用的 Android SDK。\n' >&2
  printf '请设置 ANDROID_HOME，或通过 Android Studio 安装 Android SDK。\n' >&2
  exit 1
fi

export ANDROID_HOME="$SDK_DIR"
export ANDROID_SDK_ROOT="$SDK_DIR"
export NODE_ENV="${NODE_ENV:-production}"
export STILL_ALIVE_APP_VARIANT=production
if [[ -z "${STILL_ALIVE_UPDATE_CHANNEL:-}" ]]; then
  if [[ "$BUILD_FORMAT" == "aab" ]]; then
    export STILL_ALIVE_UPDATE_CHANNEL=play
  else
    export STILL_ALIVE_UPDATE_CHANNEL=github
  fi
fi

if [[ ! -f "$SDK_DIR/ndk/$NDK_VERSION/source.properties" ]]; then
  for NDK_SOURCE in "$SDK_DIR"/ndk/27.*/source.properties; do
    if [[ -f "$NDK_SOURCE" ]]; then
      NDK_VERSION="$(basename "$(dirname "$NDK_SOURCE")")"
      printf 'Warning: required NDK is incomplete; using NDK %s\n' "$NDK_VERSION" >&2
      break
    fi
  done
fi

if [[ "$BUILD_MODE" == "fast" ]]; then
  printf 'Fast mode: 跳过依赖安装、Expo prebuild 和自动链接生成物清理；仅适用于 JS 变更。\n' >&2

  ANDROID_BUILD_GRADLE="$MOBILE_DIR/android/app/build.gradle"
  ANDROID_MANIFEST="$MOBILE_DIR/android/app/src/main/AndroidManifest.xml"
  if [[ ! -f "$ANDROID_BUILD_GRADLE" || ! -f "$ANDROID_MANIFEST" ]]; then
    printf 'Error: fast 模式需要已生成的 Android 原生工程，请先执行一次完整构建。\n' >&2
    exit 1
  fi

  ANDROID_METADATA="$(node -e "const { expo } = require(process.argv[1]); process.stdout.write([expo.android.package, expo.android.versionCode].join('|'));" "$MOBILE_DIR/app.json")"
  IFS='|' read -r EXPECTED_ANDROID_PACKAGE EXPECTED_ANDROID_VERSION_CODE <<< "$ANDROID_METADATA"

  if ! grep -Fq "namespace '$EXPECTED_ANDROID_PACKAGE'" "$ANDROID_BUILD_GRADLE" \
    || ! grep -Fq "applicationId '$EXPECTED_ANDROID_PACKAGE'" "$ANDROID_BUILD_GRADLE" \
    || ! grep -Eq "^[[:space:]]*versionCode ${EXPECTED_ANDROID_VERSION_CODE}[[:space:]]*$" "$ANDROID_BUILD_GRADLE" \
    || ! grep -Fq "versionName \"$APP_VERSION\"" "$ANDROID_BUILD_GRADLE"; then
    printf 'Error: Android 原生工程与 app.json 的生产包名或版本不一致，请先执行完整构建。\n' >&2
    exit 1
  fi

  REQUEST_INSTALL_PERMISSION='android:name="android.permission.REQUEST_INSTALL_PACKAGES"'
  if [[ "$STILL_ALIVE_UPDATE_CHANNEL" == "github" ]]; then
    if ! grep -Fq "$REQUEST_INSTALL_PERMISSION" "$ANDROID_MANIFEST"; then
      printf 'Error: Android 清单与 %s 更新渠道不一致，请先执行完整构建。\n' "$STILL_ALIVE_UPDATE_CHANNEL" >&2
      exit 1
    fi
  elif grep -Fq "$REQUEST_INSTALL_PERMISSION" "$ANDROID_MANIFEST"; then
    printf 'Error: Android 清单与 %s 更新渠道不一致，请先执行完整构建。\n' "$STILL_ALIVE_UPDATE_CHANNEL" >&2
    exit 1
  fi
else
  pnpm --dir "$ROOT_DIR" install --frozen-lockfile
  pnpm --dir "$MOBILE_DIR" exec expo prebuild --platform android --no-install --no-clean
  # prebuild 不清理既有原生构建目录；清除自动链接生成物，避免开发包名残留到正式构建。
  rm -rf "$MOBILE_DIR/android/build/generated/autolinking" "$MOBILE_DIR/android/app/build/generated/autolinking"
fi

GRADLE_PROPERTIES="$MOBILE_DIR/android/gradle.properties"
CONFIGURED_JAVA_HOME="$(sed -n 's/^org\.gradle\.java\.installations\.paths=//p' "$GRADLE_PROPERTIES")"
MACOS_JAVA_HOME_17="$(/usr/libexec/java_home -v 17 2>/dev/null || true)"
JDK_CANDIDATES=(
  "$CONFIGURED_JAVA_HOME"
  "${JAVA_HOME:-}"
  "$MACOS_JAVA_HOME_17"
  "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home"
  "/usr/local/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home"
  "/Applications/DevEco-Studio.app/Contents/jbr/Contents/Home"
)

for JDK_CANDIDATE in "${JDK_CANDIDATES[@]}"; do
  if [[ -z "$JDK_CANDIDATE" || ! -x "$JDK_CANDIDATE/bin/java" || ! -x "$JDK_CANDIDATE/bin/javac" || ! -x "$JDK_CANDIDATE/bin/jlink" ]]; then
    continue
  fi

  JAVA_VERSION_OUTPUT="$("$JDK_CANDIDATE/bin/java" -version 2>&1)"
  JAVA_MAJOR_VERSION="$(printf '%s\n' "$JAVA_VERSION_OUTPUT" | sed -n 's/.*version "\([0-9][0-9]*\).*/\1/p' | head -n 1)"

  if [[ "$JAVA_MAJOR_VERSION" == "17" ]]; then
    export JAVA_HOME="$JDK_CANDIDATE"
    break
  fi
done

if [[ -z "${JAVA_HOME:-}" || ! -x "$JAVA_HOME/bin/java" || ! -x "$JAVA_HOME/bin/javac" || ! -x "$JAVA_HOME/bin/jlink" ]]; then
  printf 'Error: Android 构建需要包含 java、javac 和 jlink 的完整 JDK 17。\n' >&2
  exit 1
fi

if command -v scutil >/dev/null 2>&1; then
  SYSTEM_PROXY="$(scutil --proxy 2>/dev/null || true)"
  if [[ "$SYSTEM_PROXY" == *'HTTPSEnable : 1'* ]]; then
    HTTPS_PROXY_HOST="$(printf '%s\n' "$SYSTEM_PROXY" | sed -n 's/^  HTTPSProxy : //p' | head -n 1)"
    HTTPS_PROXY_PORT="$(printf '%s\n' "$SYSTEM_PROXY" | sed -n 's/^  HTTPSPort : //p' | head -n 1)"
    HTTP_PROXY_HOST="$(printf '%s\n' "$SYSTEM_PROXY" | sed -n 's/^  HTTPProxy : //p' | head -n 1)"
    HTTP_PROXY_PORT="$(printf '%s\n' "$SYSTEM_PROXY" | sed -n 's/^  HTTPPort : //p' | head -n 1)"

    if [[ -n "$HTTPS_PROXY_HOST" && -n "$HTTPS_PROXY_PORT" ]]; then
      export GRADLE_OPTS="${GRADLE_OPTS:-} -Dhttps.proxyHost=$HTTPS_PROXY_HOST -Dhttps.proxyPort=$HTTPS_PROXY_PORT"
    fi
    if [[ -n "$HTTP_PROXY_HOST" && -n "$HTTP_PROXY_PORT" ]]; then
      export GRADLE_OPTS="${GRADLE_OPTS:-} -Dhttp.proxyHost=$HTTP_PROXY_HOST -Dhttp.proxyPort=$HTTP_PROXY_PORT"
    fi
  fi
fi

(
  cd "$MOBILE_DIR/android"
  if [[ "$BUILD_FORMAT" == "aab" ]]; then
    ./gradlew --init-script "$SIGNING_CONFIG" --build-cache -Dorg.gradle.jvmargs="-Xmx4096m -XX:MaxMetaspaceSize=512m" -PndkVersion="$NDK_VERSION" -PreactNativeArchitectures=arm64-v8a bundleRelease
  else
    ./gradlew --init-script "$SIGNING_CONFIG" --build-cache -Dorg.gradle.jvmargs="-Xmx4096m -XX:MaxMetaspaceSize=512m" -PndkVersion="$NDK_VERSION" -PreactNativeArchitectures=arm64-v8a assembleRelease
  fi
)

if [[ "$BUILD_FORMAT" == "aab" ]]; then
  OUTPUT_DIR="$MOBILE_DIR/android/app/build/outputs/bundle/release"
  OUTPUT_SOURCE="$OUTPUT_DIR/app-release.aab"
  OUTPUT_TARGET="$OUTPUT_DIR/still-alive-pro-v$APP_VERSION.aab"
else
  OUTPUT_DIR="$MOBILE_DIR/android/app/build/outputs/apk/release"
  OUTPUT_SOURCE="$OUTPUT_DIR/app-release.apk"
  OUTPUT_TARGET="$OUTPUT_DIR/still-alive-pro-v$APP_VERSION.apk"
fi

mv -f "$OUTPUT_SOURCE" "$OUTPUT_TARGET"
BUILD_FORMAT_LABEL="$(printf '%s' "$BUILD_FORMAT" | tr '[:lower:]' '[:upper:]')"
printf '%s: %s\n' "$BUILD_FORMAT_LABEL" "$OUTPUT_TARGET"
