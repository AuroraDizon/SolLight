#!/bin/bash
# Builds Sol Light.apk. Needs (Debian/Ubuntu): sudo apt install aapt aapt2 apksigner zipalign dalvik-exchange android-sdk-platform-23 default-jdk
# Signing: put your own key in android/key.jks (password in android/key.pass or KEYSTORE_PASS), or one is made the first time.
set -e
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
