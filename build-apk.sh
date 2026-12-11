#!/usr/bin/env bash
# Builds the installable Android APK: web game bundle -> assets, aapt2/javac/d8 -> signed APK.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
SDK="${ANDROID_HOME:-/opt/android-sdk}"
BT="$SDK/build-tools/35.0.0"
PLAT="$SDK/platforms/android-35/android.jar"
VERSION_CODE="${VERSION_CODE:-1}"
VERSION_NAME="${VERSION_NAME:-1.0}"
cd "$ROOT/game"
[ -d node_modules ] || npm install --no-audit --no-fund
rm -rf "$ROOT/android/assets/www"
node build.mjs "$ROOT/android/assets/www"
cd "$ROOT/android"
rm -rf build && mkdir -p build/classes build/gen
"$BT/aapt2" compile --dir res -o build/res.zip
"$BT/aapt2" link -o build/base.apk -I "$PLAT" --manifest AndroidManifest.xml -A assets \
  --java build/gen --min-sdk-version 26 --target-sdk-version 35 \
  --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" build/res.zip
javac --release 11 -nowarn -classpath "$PLAT" -d build/classes \
  build/gen/pt/rotapesada/truck/R.java src/pt/rotapesada/truck/*.java
"$BT/d8" --release --min-api 26 --lib "$PLAT" --output build $(find build/classes -name '*.class')
(cd build && zip -q -j base.apk classes.dex)
"$BT/zipalign" -p -f 4 build/base.apk build/aligned.apk
mkdir -p "$ROOT/dist"
"$BT/apksigner" sign --ks release.keystore --ks-key-alias rotapesada --ks-pass pass:rotapesada --key-pass pass:rotapesada \
  --out "$ROOT/dist/RotaPesada.apk" build/aligned.apk
"$BT/apksigner" verify "$ROOT/dist/RotaPesada.apk"
ls -lh "$ROOT/dist/RotaPesada.apk"
