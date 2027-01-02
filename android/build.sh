#!/bin/bash
# Turns the packed page in android/build/assets into an installable app. Run it with "npm run android".
# It needs a JDK and the Android SDK with "platforms;android-35" and "build-tools;35.0.0", found through ANDROID_HOME.
# KEYSTORE must be the same file every time: Android refuses an update that is signed with another key.
set -euo pipefail
cd "$(dirname "$0")"
: "${ANDROID_HOME:?Set ANDROID_HOME to the folder of the Android SDK}"
: "${KEYSTORE:?Set KEYSTORE to the signing key file}"
: "${KEYSTORE_PASSWORD:?Set KEYSTORE_PASSWORD to its password}"
export KEYSTORE_PASSWORD
SDK=$ANDROID_HOME/platforms/android-35/android.jar
PATH=$ANDROID_HOME/build-tools/35.0.0:$PATH
VERSION=$(node -p "require('../package.json').version")
CODE=$(node -p "'$VERSION'.split('.').reduce((all, part) => all * 1000 + Number(part), 0)")
OUT="../share/MIDI Keyboard.apk"

rm -rf build/gen build/classes build/dex build/*.apk build/res.zip
mkdir -p build/gen build/classes build/dex ../share
aapt2 compile --dir res -o build/res.zip
# Sounds are already compressed.
aapt2 link -o build/plain.apk --manifest AndroidManifest.xml -I "$SDK" --java build/gen -A build/assets -0 ogg \
  --min-sdk-version 26 --target-sdk-version 34 --version-code "$CODE" --version-name "$VERSION" build/res.zip
javac -nowarn -source 8 -target 8 -bootclasspath "$SDK" -Xlint:-options -d build/classes \
  $(find java build/gen -name '*.java')
d8 --release --min-api 26 --lib "$SDK" --output build/dex $(find build/classes -name '*.class')
(cd build/dex && zip -q ../plain.apk classes.dex)
zipalign -f -p 4 build/plain.apk build/aligned.apk
apksigner sign --ks "$KEYSTORE" --ks-pass env:KEYSTORE_PASSWORD --out "$OUT" build/aligned.apk
rm -f "$OUT.idsig"
apksigner verify "$OUT"
echo "$OUT: $(du -m "$OUT" | cut -f1) MB, version $VERSION"
