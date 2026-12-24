package app.sollight;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.MediaPlayer;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.HashSet;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.net.HttpURLConnection;
import java.net.URL;

/* Plays the music from the server on the phone itself, so it keeps going with the screen off
   or Sol Light in the background. Shows a notification with play/pause/next/back, and the
   same controls on the lock screen and headphones. */
public class Player extends Service implements MediaPlayer.OnPreparedListener, MediaPlayer.OnCompletionListener, MediaPlayer.OnErrorListener, AudioManager.OnAudioFocusChangeListener {
    static final Object lock = new Object();
    static JSONArray items = new JSONArray();
    static int index = -1;
    static boolean repeat = false, repeatOne = false, stopped = false;
    static volatile Player self;

    MediaPlayer mp;
    boolean prepared = false, wantPlay = false, focusPaused = false, noisyOn = false;
    int errorsInRow = 0, loadSeq = 0;
    /* The connection can drop partway through a song (the phone dozing, Wi-Fi hiccups, Tailscale reconnecting).
       So the next song is downloaded to the phone ahead of time, and a song that gets cut off is fetched
       whole and picks up where it stopped, instead of the music just ending. */
    static final ExecutorService dl = Executors.newSingleThreadExecutor();
    int lastPos = 0, resumeAt = 0;
    boolean recovering = false;
    /* Music stopped partway through albums at night with the screen off, and songs sometimes
       never loaded. The phone may doze off while the next song is still loading (the player only
       keeps it awake while sound is playing), and a stalled connection could leave a song "loading"
       for minutes. So: stay awake while loading, and if a song hasn't started after 20 seconds, or
       stops moving while playing, fetch the whole file and carry on from the same spot. */
    PowerManager.WakeLock loadWake;
    long stuckSince = 0; int stuckPos = -1;
    final Runnable loadCheck = new Runnable() { public void run() {
        if (!prepared && wantPlay && !recovering && cur() != null) recover();
    } };
    PowerManager.WakeLock dlWake;
    boolean fetch(String url) { // download with the phone kept awake
        if (dlWake != null) dlWake.acquire(10 * 60 * 1000L);
        try { return download(url, cached(url)); } finally { if (dlWake != null && dlWake.isHeld()) dlWake.release(); }
    }
    final Runnable tick = new Runnable() { public void run() {
        try {
            if (prepared && mp != null && mp.isPlaying()) {
                lastPos = mp.getCurrentPosition();
                // "playing" but not moving: the connection stalled (it can sit like this for minutes)
                if (lastPos != stuckPos) { stuckPos = lastPos; stuckSince = 0; }
                else if (stuckSince == 0) stuckSince = System.currentTimeMillis();
                else if (System.currentTimeMillis() - stuckSince > 20000 && !recovering) { stuckSince = 0; recover(); }
            } else stuckSince = 0;
        } catch (Exception ignored) { }
        ui.postDelayed(this, 1000);
    } };
    MediaSession session;
    WifiManager.WifiLock wifi;
    Bitmap art;
    String artFor = "";
    final Handler ui = new Handler(Looper.getMainLooper());

    /* ---- called by the app (any thread) */
    static void load(Context c, String json, int i, boolean rep) {
        synchronized (lock) {
            try { items = new JSONArray(json); } catch (Exception e) { items = new JSONArray(); }
            index = i; repeat = rep; if (rep) repeatOne = false; stopped = false;
        }
        send(c, "load", 0);
    }
    static void reorder(String json, int i) {
        synchronized (lock) { try { items = new JSONArray(json); index = i; } catch (Exception ignored) { } }
    }
    static void control(Context c, String action, int ms) {
        if ("repeat-on".equals(action)) { repeat = true; repeatOne = false; return; }
        if ("repeat-one".equals(action)) { repeat = false; repeatOne = true; return; }
        if ("repeat-off".equals(action)) { repeat = false; repeatOne = false; return; }
        if (self == null && !"load".equals(action)) { if ("play".equals(action) && index >= 0) send(c, "load", 0); return; }
        send(c, action, ms);
    }
    static void send(Context c, String action, int ms) {
        Intent i = new Intent(c, Player.class).setAction(action).putExtra("ms", ms);
        if (Build.VERSION.SDK_INT >= 26) {
            try { Context.class.getMethod("startForegroundService", Intent.class).invoke(c, i); return; } catch (Exception ignored) { }
        }
        c.startService(i);
    }
    static String state() {
        JSONObject o = new JSONObject();
        try {
            Player p = self;
            o.put("i", index);
            o.put("stopped", stopped);
            o.put("playing", p != null && p.wantPlay && !p.focusPaused);
            int pos = 0, dur = 0;
            if (p != null && p.prepared) { try { pos = p.mp.getCurrentPosition(); dur = p.mp.getDuration(); } catch (Exception ignored) { } }
            o.put("pos", pos); o.put("dur", dur);
        } catch (Exception ignored) { }
        return o.toString();
    }
    static String queue() { synchronized (lock) { return items.toString(); } }

    JSONObject cur() { synchronized (lock) { return index >= 0 && index < items.length() ? items.optJSONObject(index) : null; } }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override public void onCreate() {
        super.onCreate();
        self = this;
        makeChannel(this);
        startForeground(3, note());
        WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (wm != null) { wifi = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "sollight:music"); wifi.setReferenceCounted(false); }
        dlWake = ((PowerManager) getSystemService(Context.POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "sollight:musicfetch");
        dlWake.setReferenceCounted(false);
        loadWake = ((PowerManager) getSystemService(Context.POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "sollight:musicload");
        loadWake.setReferenceCounted(false);
        session = new MediaSession(this, "Sol Light");
        session.setFlags(MediaSession.FLAG_HANDLES_MEDIA_BUTTONS | MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS);
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { play(); }
            @Override public void onPause() { pause(); }
            @Override public void onSkipToNext() { step(1, true); }
            @Override public void onSkipToPrevious() { back(); }
            @Override public void onSeekTo(long ms) { seek((int) ms); }
            @Override public void onStop() { stopAll(); }
        });
        session.setActive(true);
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        startForeground(3, note());
        String a = intent == null ? null : intent.getAction();
        int ms = intent == null ? 0 : intent.getIntExtra("ms", 0);
        if (a == null) { if (cur() == null) stopAll(); return START_NOT_STICKY; }
        switch (a) {
            case "load": start(); break;
            case "play": play(); break;
            case "pause": pause(); break;
            case "toggle": if (wantPlay && !focusPaused) pause(); else play(); break;
            case "next": step(1, true); break;
            case "prev": back(); break;
            case "seek": seek(ms); break;
            case "stop": stopAll(); break;
        }
        return START_NOT_STICKY;
    }

    void start() {
        JSONObject t = cur();
        if (t == null) { stopAll(); return; }
        final int seq = ++loadSeq;
        prepared = false; wantPlay = true; focusPaused = false;
        if (mp != null) { try { mp.reset(); } catch (Exception e) { mp.release(); mp = null; } }
        if (mp == null) {
            mp = new MediaPlayer();
            mp.setWakeMode(getApplicationContext(), PowerManager.PARTIAL_WAKE_LOCK);
            mp.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build());
            mp.setOnPreparedListener(this); mp.setOnCompletionListener(this); mp.setOnErrorListener(this);
        }
        lastPos = 0; resumeAt = 0; recovering = false; stuckSince = 0; stuckPos = -1;
        if (loadWake != null) loadWake.acquire(3 * 60 * 1000L);
        ui.removeCallbacks(loadCheck); ui.postDelayed(loadCheck, 20000);
        try {
            File f = cached(t.optString("url"));
            mp.setDataSource(f.exists() ? f.getAbsolutePath() : t.optString("url"));
            mp.prepareAsync();
        } catch (Exception e) { onError(mp, 0, 0); return; }
        if (wifi != null) wifi.acquire();
        update();
        final String artUrl = t.optString("art", "");
        if (!artUrl.equals(artFor)) {
            artFor = artUrl; art = null;
            if (artUrl.length() > 0) new Thread(new Runnable() { public void run() {
                final Bitmap b = fetchArt(artUrl);
                ui.post(new Runnable() { public void run() { if (seq == loadSeq || artUrl.equals(artFor)) { art = b; update(); } } });
            } }).start();
        }
    }

    @Override public void onPrepared(MediaPlayer p) {
        prepared = true; errorsInRow = 0;
        ui.removeCallbacks(loadCheck);
        if (loadWake != null && loadWake.isHeld()) loadWake.release();
        if (resumeAt > 0) { try { p.seekTo(resumeAt); } catch (Exception ignored) { } resumeAt = 0; }
        if (wantPlay && focus()) p.start();
        update();
        ui.removeCallbacks(tick); ui.post(tick);
        prefetch();
    }
    @Override public void onCompletion(MediaPlayer p) {
        if (!prepared) return;
        int dur = 0; try { dur = p.getDuration(); } catch (Exception ignored) { }
        if (dur > 0 && lastPos < dur - 4000 && !recovering) { recover(); return; } // it was cut off, not finished
        if (repeatOne) { p.seekTo(0); p.start(); update(); return; } // the same song again
        step(1, false);
    }
    @Override public boolean onError(MediaPlayer p, int what, int extra) {
        prepared = false;
        if (wantPlay && !recovering) { recover(); return true; }
        if (++errorsInRow >= Math.max(3, items.length())) { pause(); errorsInRow = 0; return true; } // nothing in the list will play
        ui.postDelayed(new Runnable() { public void run() { step(1, true); } }, 800);
        return true;
    }

    File cached(String url) {
        File dir = new File(getCacheDir(), "music"); dir.mkdirs();
        return new File(dir, Integer.toHexString(url.hashCode()) + ".song");
    }
    static boolean download(String url, File to) {
        if (to.exists()) return true;
        File part = new File(to.getPath() + ".part");
        long[] waits = {0, 2000, 5000, 10000, 20000, 30000};
        for (long w : waits) {
            try {
                if (w > 0) Thread.sleep(w);
                HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                c.setConnectTimeout(10000); c.setReadTimeout(30000);
                if (c.getResponseCode() != 200) { c.disconnect(); continue; }
                InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(part);
                byte[] buf = new byte[65536]; int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                out.close(); in.close(); c.disconnect();
                if (part.renameTo(to)) return true;
            } catch (Exception ignored) { }
        }
        part.delete();
        return false;
    }
    /* fetch the next song (and only keep the current and next ones on the phone) */
    void prefetch() {
        final HashSet<String> keep = new HashSet<String>();
        String nextUrl = null;
        synchronized (lock) {
            JSONObject t = cur(); if (t != null) keep.add(cached(t.optString("url")).getName());
            int n = items.length(), ni = index + 1;
            if (ni >= n && repeat) ni = 0;
            if (!repeatOne && ni >= 0 && ni < n && ni != index) { nextUrl = items.optJSONObject(ni).optString("url"); keep.add(cached(nextUrl).getName()); }
        }
        final String u = nextUrl;
        final File dir = new File(getCacheDir(), "music");
        dl.execute(new Runnable() { public void run() {
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) if (!keep.contains(f.getName()) && !keep.contains(f.getName().replace(".part", ""))) f.delete();
            if (u != null) fetch(u);
        } });
    }
    /* the song got cut off: get all of it, then carry on from the same spot */
    void recover() {
        final JSONObject t = cur();
        if (t == null) return;
        recovering = true; prepared = false;
        ui.removeCallbacks(loadCheck);
        try { if (mp != null) mp.reset(); } catch (Exception ignored) { }
        final int at = lastPos, seq = loadSeq;
        final String url = t.optString("url");
        update();
        dl.execute(new Runnable() { public void run() {
            final boolean ok = fetch(url);
            ui.post(new Runnable() { public void run() {
                if (seq != loadSeq || !wantPlay) return;
                if (!ok) { recovering = false; if (++errorsInRow >= Math.max(3, items.length())) { pause(); errorsInRow = 0; } else step(1, true); return; }
                try {
                    mp.reset();
                    mp.setDataSource(cached(url).getAbsolutePath());
                    resumeAt = at; mp.prepareAsync();
                } catch (Exception e) { recovering = false; step(1, true); }
            } });
        } });
    }

    void step(int d, boolean byHand) {
        synchronized (lock) {
            int n = items.length();
            if (n == 0) { stopAll(); return; }
            int next = index + d;
            if (next >= n) {
                if (!repeat && !byHand) { index = n - 1; wantPlay = false; prepared = false; if (mp != null) mp.reset(); update(); finishPlaying(); return; }
                next = 0;
            }
            if (next < 0) next = 0;
            index = next;
        }
        start();
    }
    void back() {
        if (prepared && mp.getCurrentPosition() > 4000) { seek(0); return; }
        step(-1, true);
    }
    void play() {
        if (cur() == null) return;
        if (!prepared) { start(); return; }
        if (!focus()) return;
        wantPlay = true; focusPaused = false;
        mp.start();
        if (wifi != null) wifi.acquire();
        startForeground(3, note());
        update();
    }
    void pause() {
        wantPlay = false; focusPaused = false;
        if (prepared && mp.isPlaying()) mp.pause();
        update();
        finishPlaying();
    }
    /* paused or at the end: the notification can be swiped away, and the phone can sleep */
    void finishPlaying() {
        if (wifi != null && wifi.isHeld()) wifi.release();
        ui.removeCallbacks(loadCheck);
        if (loadWake != null && loadWake.isHeld()) loadWake.release();
        stopForeground(false);
        ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).notify(3, note());
    }
    void seek(int ms) { if (prepared) { mp.seekTo(ms); update(); } }

    void stopAll() {
        synchronized (lock) { stopped = true; }
        wantPlay = false;
        stopSelf();
    }

    boolean focus() {
        AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
        @SuppressWarnings("deprecation")
        int r = am.requestAudioFocus(this, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
        boolean ok = r == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        if (ok && !noisyOn) { registerReceiver(noisy, new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)); noisyOn = true; }
        return ok;
    }
    @Override public void onAudioFocusChange(int f) {
        if (mp == null || !prepared) return;
        if (f == AudioManager.AUDIOFOCUS_LOSS) { pause(); }
        else if (f == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) { if (mp.isPlaying()) { mp.pause(); focusPaused = true; update(); } }
        else if (f == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) { mp.setVolume(0.3f, 0.3f); }
        else if (f == AudioManager.AUDIOFOCUS_GAIN) { mp.setVolume(1f, 1f); if (focusPaused && wantPlay) { focusPaused = false; mp.start(); update(); } }
    }
    /* headphones pulled out: pause rather than play out loud */
    final BroadcastReceiver noisy = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent i) { if (wantPlay) pause(); }
    };

    void update() {
        JSONObject t = cur();
        boolean playing = wantPlay && !focusPaused;
        long pos = 0;
        if (prepared) { try { pos = mp.getCurrentPosition(); } catch (Exception ignored) { } }
        session.setPlaybackState(new PlaybackState.Builder()
            .setActions(PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_SKIP_TO_NEXT
                | PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_SEEK_TO | PlaybackState.ACTION_STOP)
            .setState(playing ? (prepared ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_BUFFERING) : PlaybackState.STATE_PAUSED, pos, playing ? 1f : 0f)
            .build());
        if (t != null) {
            MediaMetadata.Builder m = new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, t.optString("name", t.optString("title", "")))
                .putString(MediaMetadata.METADATA_KEY_ALBUM, t.optString("album", ""));
            if (prepared) { try { m.putLong(MediaMetadata.METADATA_KEY_DURATION, mp.getDuration()); } catch (Exception ignored) { } }
            if (art != null) m.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art);
            session.setMetadata(m.build());
        }
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        nm.notify(3, note());
    }

    PendingIntent act(String a, int code) {
        return PendingIntent.getService(this, code, new Intent(this, Player.class).setAction(a), 0x04000000 | 0x08000000);
    }

    Notification note() {
        Notification.Builder b;
        try {
            if (Build.VERSION.SDK_INT >= 26) b = (Notification.Builder) Notification.Builder.class.getConstructor(Context.class, String.class).newInstance(this, "music");
            else b = new Notification.Builder(this);
        } catch (Exception e) { b = new Notification.Builder(this); }
        JSONObject t = cur();
        boolean playing = wantPlay && !focusPaused;
        b.setSmallIcon(R.drawable.ic_stat)
            .setContentTitle(t == null ? "Sol Light music" : t.optString("name", t.optString("title", "")))
            .setContentText(t == null ? "" : t.optString("album", ""))
            .setColor(Color.parseColor("#b38cf0"))
            .setShowWhen(false)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setContentIntent(Watcher.openApp(this, null))
            .setDeleteIntent(act("stop", 14))
            .addAction(new Notification.Action.Builder(android.R.drawable.ic_media_previous, "Back", act("prev", 11)).build())
            .addAction(new Notification.Action.Builder(playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play, playing ? "Pause" : "Play", act("toggle", 12)).build())
            .addAction(new Notification.Action.Builder(android.R.drawable.ic_media_next, "Next", act("next", 13)).build());
        if (art != null) b.setLargeIcon(art);
        if (session != null) b.setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0, 1, 2));
        return b.build();
    }

    static void makeChannel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        try {
            Class<?> ch = Class.forName("android.app.NotificationChannel");
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            Object music = ch.getConstructor(String.class, CharSequence.class, int.class).newInstance("music", "Music", 2);
            ch.getMethod("setShowBadge", boolean.class).invoke(music, false);
            nm.getClass().getMethod("createNotificationChannel", ch).invoke(nm, music);
        } catch (Exception ignored) { }
    }

    static Bitmap fetchArt(String u) {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(u).openConnection();
            c.setConnectTimeout(10000); c.setReadTimeout(15000);
            InputStream in = c.getInputStream();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16384]; int n;
            while ((n = in.read(buf)) > 0 && out.size() < 8 << 20) out.write(buf, 0, n);
            in.close(); c.disconnect();
            byte[] data = out.toByteArray();
            BitmapFactory.Options o = new BitmapFactory.Options(); o.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(data, 0, data.length, o);
            int s = 1; while (Math.max(o.outWidth, o.outHeight) / s > 512) s *= 2;
            o = new BitmapFactory.Options(); o.inSampleSize = s;
            return BitmapFactory.decodeByteArray(data, 0, data.length, o);
        } catch (Exception e) { return null; }
    }

    @Override public void onDestroy() {
        self = null;
        ui.removeCallbacks(tick);
        synchronized (lock) { stopped = true; }
        if (noisyOn) { try { unregisterReceiver(noisy); } catch (Exception ignored) { } }
        ((AudioManager) getSystemService(AUDIO_SERVICE)).abandonAudioFocus(this);
        if (mp != null) { try { mp.release(); } catch (Exception ignored) { } mp = null; }
        if (wifi != null && wifi.isHeld()) wifi.release();
        if (loadWake != null && loadWake.isHeld()) loadWake.release();
        if (session != null) session.release();
        stopForeground(true);
        super.onDestroy();
    }
}
