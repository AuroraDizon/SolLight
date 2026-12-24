package app.sollight;

import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.os.Build;
import android.os.PowerManager;
import android.util.Base64;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/* Says intercom messages out loud while Sol Light is in the background or the screen is off.
   The background listener (Watcher) hands each new one here; they play one after another. */
public class IntercomPlayer {
    static final ExecutorService one = Executors.newSingleThreadExecutor();

    static boolean wanted(Context c) { return c.getSharedPreferences("intercom", Context.MODE_PRIVATE).getBoolean("play", false); }
    static void setWanted(Context c, boolean on) { c.getSharedPreferences("intercom", Context.MODE_PRIVATE).edit().putBoolean("play", on).apply(); }

    static void play(final Context ctx, final String base, final String room, final String token, final String session, final byte[] key, final String fileId, final String who, final String roomName) {
        final Context c = ctx.getApplicationContext();
        one.execute(new Runnable() { public void run() {
            PowerManager.WakeLock wake = ((PowerManager) c.getSystemService(Context.POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "sollight:intercom");
            wake.acquire(3 * 60 * 1000L);
            File f = null;
            try {
                note(c, "📢 " + who + " on the intercom", roomName);
                HttpURLConnection h = (HttpURLConnection) new URL(base + "/hub/blob/" + room + "/" + fileId).openConnection();
                if (session != null && session.length() > 0) h.setRequestProperty("X-SL-Session", session);
                h.setConnectTimeout(8000); h.setReadTimeout(30000);
                h.setRequestProperty("X-Room-Token", token);
                if (h.getResponseCode() != 200) return;
                InputStream in = h.getInputStream();
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] chunk = new byte[16384]; int n;
                while ((n = in.read(chunk)) > 0 && buf.size() < 20 << 20) buf.write(chunk, 0, n);
                in.close(); h.disconnect();
                byte[] sealed = buf.toByteArray();
                Cipher ci = Cipher.getInstance("AES/GCM/NoPadding");
                ci.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, sealed, 0, 12));
                ci.updateAAD((room + "|file:" + fileId).getBytes("UTF-8"));
                byte[] audio = ci.doFinal(sealed, 12, sealed.length - 12);
                f = new File(c.getCacheDir(), "intercom-" + fileId);
                FileOutputStream out = new FileOutputStream(f); out.write(audio); out.close();
                AudioManager am = (AudioManager) c.getSystemService(Context.AUDIO_SERVICE);
                NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
                // Played as an alarm, so it comes through silent and vibrate mode and Do Not Disturb, at full volume.
                int oldVol = am.getStreamVolume(AudioManager.STREAM_ALARM);
                try { am.setStreamVolume(AudioManager.STREAM_ALARM, am.getStreamMaxVolume(AudioManager.STREAM_ALARM), 0); } catch (Throwable ignored) { }
                int oldFilter = -1; // "Total silence" blocks even alarms; lift it while this plays, if Sol Light was allowed to
                try {
                    if (Build.VERSION.SDK_INT >= 23 && nm.isNotificationPolicyAccessGranted()) {
                        int f0 = nm.getCurrentInterruptionFilter();
                        if (f0 != NotificationManager.INTERRUPTION_FILTER_ALL && f0 != NotificationManager.INTERRUPTION_FILTER_UNKNOWN) { oldFilter = f0; nm.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_ALL); }
                    }
                } catch (Throwable ignored) { }
                @SuppressWarnings("deprecation")
                int got = am.requestAudioFocus(null, AudioManager.STREAM_ALARM, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK);
                final Object done = new Object();
                MediaPlayer mp = new MediaPlayer();
                mp.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build());
                mp.setDataSource(f.getAbsolutePath());
                mp.setOnCompletionListener(new MediaPlayer.OnCompletionListener() { public void onCompletion(MediaPlayer p) { synchronized (done) { done.notifyAll(); } } });
                mp.setOnErrorListener(new MediaPlayer.OnErrorListener() { public boolean onError(MediaPlayer p, int a, int b) { synchronized (done) { done.notifyAll(); } return true; } });
                mp.prepare();
                mp.start();
                synchronized (done) { done.wait(Math.min(90000, mp.getDuration() + 3000)); }
                mp.release();
                am.abandonAudioFocus(null);
                try { am.setStreamVolume(AudioManager.STREAM_ALARM, oldVol, 0); } catch (Throwable ignored) { }
                if (oldFilter != -1) try { nm.setInterruptionFilter(oldFilter); } catch (Throwable ignored) { }
            } catch (Throwable ignored) {
            } finally {
                if (f != null) f.delete();
                if (wake.isHeld()) wake.release();
            }
        } });
    }

    static void note(Context c, String title, String text) {
        Watcher.makeChannels(c);
        Notification.Builder b;
        try {
            if (Build.VERSION.SDK_INT >= 26) b = (Notification.Builder) Notification.Builder.class.getConstructor(Context.class, String.class).newInstance(c, "watch");
            else b = new Notification.Builder(c);
        } catch (Exception e) { b = new Notification.Builder(c); }
        ((NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE)).notify(6, b.setSmallIcon(R.drawable.ic_stat)
            .setContentTitle(title).setContentText(text).setColor(Color.parseColor("#b38cf0")).setAutoCancel(true)
            .setContentIntent(Watcher.openApp(c, null)).build());
    }
}
