#!/bin/bash
# Builds Sol Light.apk. Needs (Debian/Ubuntu): sudo apt install aapt aapt2 apksigner zipalign dalvik-exchange android-sdk-platform-23 default-jdk
# Signing: put your own key in android/key.jks (password in android/key.pass or KEYSTORE_PASS), or one is made the first time.
#
# Without those packages, or on Windows in Git Bash, it can use the Android SDK's own tools and a Java kit:
#   JAVA_HOME=... BUILD_TOOLS=.../build-tools/35.0.0 PLATFORM=.../platforms/android-35 bash android/build.sh
# (KEYS=folder says where key.jks and key.pass are; it never makes a key.)
set -e
if [ -n "$BUILD_TOOLS" ]; then
  : "${PLATFORM:?where is the platform (the folder with android.jar)?}"
  cd "$(dirname "$0")"
  KEYS="${KEYS:-.}"; J="$PLATFORM/android.jar"; X=""; [ -f "$BUILD_TOOLS/aapt2.exe" ] && X=.exe
  [ -n "$JAVA_HOME" ] && PATH="$( (command -v cygpath >/dev/null && cygpath -u "$JAVA_HOME") || echo "$JAVA_HOME")/bin:$PATH"
  [ -f "$KEYS/key.jks" ] && [ -f "$KEYS/key.pass" ] || { echo "No key.jks and key.pass in $KEYS"; exit 1; }
  rm -rf gen obj assets out; mkdir -p gen obj assets out
  cp -r ../web assets/web
  "$BUILD_TOOLS/aapt2$X" compile --dir res -o obj/res.zip
  "$BUILD_TOOLS/aapt2$X" link -I "${RES_JAR:-tools/android-34-res.jar}" --manifest AndroidManifest.xml -A assets --java gen -o out/unsigned.apk obj/res.zip
  javac -nowarn -encoding UTF-8 -source 8 -target 8 -bootclasspath "$J" -classpath "$J" -d obj gen/app/sollight/R.java src/app/sollight/*.java
  java -cp "$BUILD_TOOLS/lib/d8.jar" com.android.tools.r8.D8 --release --min-api 24 --lib "$J" --output out $(find obj -name '*.class')
  $(python3 -c "" 2>/dev/null && echo python3 || echo python) - <<'P'
import zipfile
a, b = zipfile.ZipFile("out/unsigned.apk"), zipfile.ZipFile("out/whole.apk", "w")
for i in a.infolist():
    if not i.is_dir(): b.writestr(zipfile.ZipInfo(i.filename, (2026, 1, 1, 0, 0, 0)), a.read(i), i.compress_type)
b.write("out/classes.dex", "classes.dex", zipfile.ZIP_DEFLATED)
b.close()
P
  "$BUILD_TOOLS/zipalign$X" -f 4 out/whole.apk out/aligned.apk
  java -jar "$BUILD_TOOLS/lib/apksigner.jar" sign --ks "$KEYS/key.jks" --ks-pass "file:$KEYS/key.pass" --out out/SolLight.apk out/aligned.apk
  java -jar "$BUILD_TOOLS/lib/apksigner.jar" verify out/SolLight.apk && ls -la out/SolLight.apk
  exit
fi
J=/usr/lib/android-sdk/platforms/android-23/android.jar
# The app targets Android 15 (API 35). Its manifest uses settings newer than API 23 (the kinds of
# foreground service), so resources are linked against Android 14's resource table:
# tools/android-34-res.jar (resources.arsc from Android 14, from Robolectric's android-all on Maven
# Central), or set RES_JAR to an android-34 android.jar from the Android SDK. Java builds against API 23.
RJ="${RES_JAR:-tools/android-34-res.jar}"
cd "$(dirname "$0")"
# The key's password: KEYSTORE_PASS, or android/key.pass (both kept out of git). A new key gets a
# random password, saved in key.pass. Keep key.jks and key.pass safe: updates need the same key.
PASS="${KEYSTORE_PASS:-$( [ -f key.pass ] && cat key.pass )}"
if [ -z "$PASS" ]; then
  [ -f key.jks ] && { echo "Put your key's password in android/key.pass (or KEYSTORE_PASS)."; exit 1; }
  PASS="$(head -c 24 /dev/urandom | base64 | tr -d '/+=')"; printf '%s' "$PASS" > key.pass; chmod 600 key.pass
fi
rm -rf gen obj assets out && mkdir -p gen obj assets out
cp -r ../web assets/web
aapt2 compile --dir res -o obj/res.zip && aapt2 link -I $RJ --manifest AndroidManifest.xml -o out/res.apk --java gen obj/res.zip
if ! javac -nowarn -source 8 -target 8 -bootclasspath $J -classpath $J -d obj gen/app/sollight/R.java src/app/sollight/*.java 2>javac.log; then grep -v "JAVA_TOOL\|_JAVA_OPTIONS" javac.log; echo "JAVAC FAILED"; exit 1; fi
[ -f obj/app/sollight/Main.class ] || { echo "JAVAC FAILED"; exit 1; }
dalvik-exchange --dex --output=out/classes.dex obj 2>&1 | grep -v "JAVA_TOOL\|_JAVA_OPTIONS" || true
[ -s out/classes.dex ] || { echo "DEX FAILED"; exit 1; }
aapt2 link -I $RJ --manifest AndroidManifest.xml -A assets -o out/unsigned.apk obj/res.zip
(cd out && aapt add unsigned.apk classes.dex >/dev/null)
zipalign -f 4 out/unsigned.apk out/aligned.apk
[ -f key.jks ] || keytool -genkeypair -keystore key.jks -alias sollight -keyalg RSA -keysize 3072 -validity 10000 -storepass "$PASS" -keypass "$PASS" -dname "CN=Sol Light" 2>&1 | grep -v JAVA_TOOL || true
apksigner sign --ks key.jks --ks-pass "pass:$PASS" --key-pass "pass:$PASS" --out "out/SolLight.apk" out/aligned.apk 2>&1 | grep -v JAVA_TOOL || true
apksigner verify "out/SolLight.apk"
aapt dump badging "out/SolLight.apk" | grep -E "^package|sdkVersion|launchable"
ls -la out/SolLight.apk
