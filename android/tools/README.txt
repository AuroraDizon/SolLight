android-34-res.jar holds resources.arsc from Android 14 (AOSP, Apache License 2.0), taken from
Robolectric's android-all 14-robolectric-10818077 on Maven Central. build.sh links the app's
manifest against it. Any android-34 android.jar from the Android SDK works too (RES_JAR=...).
