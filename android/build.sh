#!/bin/bash
# Builds stash.apk with the tools Ubuntu ships (aapt, dalvik-exchange, zipalign, apksigner, openjdk-8)
# and the Android 14 framework jar from Maven Central. No Android Studio or Gradle needed.
#   sudo apt-get install aapt dalvik-exchange zipalign apksigner openjdk-21-jdk-headless openjdk-8-jre-headless
set -euo pipefail
cd "$(dirname "$0")"
FW=${FRAMEWORK_JAR:-$HOME/tools/fw/android-all-14-robolectric-10818077.jar}
KEY=${KEYSTORE:-$PWD/signing/stash.jks}
[ -f "$FW" ] || { mkdir -p "$(dirname "$FW")"; curl -fL -o "$FW" https://repo.maven.apache.org/maven2/org/robolectric/android-all/14-robolectric-10818077/android-all-14-robolectric-10818077.jar; }
rm -rf build && mkdir -p build/{res,classes,assets/web}
cp -r ../web/. build/assets/web/
aapt2 compile --dir res -o build/res/
aapt2 link -I "$FW" --manifest AndroidManifest.xml -A build/assets --java build/gen --min-sdk-version 26 --target-sdk-version 34 -o build/base.apk build/res/*.flat
javac -nowarn -Xlint:-options -source 8 -target 8 -bootclasspath "$FW:/usr/lib/jvm/java-8-openjdk-amd64/jre/lib/rt.jar" -encoding UTF-8 -d build/classes $(find src build/gen -name '*.java')
dalvik-exchange --dex --min-sdk-version=26 --output=build/classes.dex build/classes
(cd build && zip -qj base.apk classes.dex)
zipalign -f -p 4 build/base.apk build/aligned.apk
apksigner sign --ks "$KEY" --ks-pass "file:$(dirname "$KEY")/password.txt" --out build/stash.apk build/aligned.apk
apksigner verify --min-sdk-version 26 --print-certs build/stash.apk | head -2
ls -l build/stash.apk
