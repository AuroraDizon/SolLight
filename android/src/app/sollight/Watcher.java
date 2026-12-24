package app.sollight;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.wifi.WifiManager;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.Charset;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Map;
import java.util.Set;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/* Keeps listening to the hub while Sol Light is closed or the screen is off, and shows a
   notification when someone else sends a message. It holds the rooms' keys only to read who
   wrote and what; it never sends anything and doesn't show you as online. */
public class Watcher extends Service {
    static final Charset UTF8 = Charset.forName("UTF-8");
    static volatile boolean appVisible = false;
    static volatile String status = "off";

    volatile JSONObject cfg;
    volatile boolean running;
    Thread thread;
    final Map<String, Long> since = new HashMap<String, Long>();
    final Set<String> seen = new HashSet<String>();
    long presV = 0, startedAt = 0;
    int nextId = 2000;
    PowerManager.WakeLock wake;
    WifiManager.WifiLock wifi;
    volatile HttpURLConnection current;
    volatile boolean freshNetwork = false;
    ConnectivityManager.NetworkCallback netCb;

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("watcher", Context.MODE_PRIVATE); }

    /* called by the app: start (or update) listening; keep=false means don't store the keys on disk */
    static void start(Context c, String json, boolean keep) {
        SharedPreferences.Editor e = prefs(c).edit();
        if (keep) e.putString("cfg", json); else e.remove("cfg");
        e.putBoolean("on", true).apply();
        Intent i = new Intent(c, Watcher.class);
        i.putExtra("cfg", json);
        if (Build.VERSION.SDK_INT >= 26) {
            try { Context.class.getMethod("startForegroundService", Intent.class).invoke(c, i); return; } catch (Exception ignored) { }
        }
        c.startService(i);
    }

    static void stop(Context c) {
        prefs(c).edit().remove("cfg").putBoolean("on", false).apply();
        c.stopService(new Intent(c, Watcher.class));
    }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int id) {
        makeChannels(this);
        startForeground(1, ongoing());
        String j = intent != null ? intent.getStringExtra("cfg") : null;
        if (j == null) j = prefs(this).getString("cfg", null);
        if (j == null) { status = "off"; stopSelf(); return START_NOT_STICKY; }
        try {
            JSONObject c = new JSONObject(j);
            JSONArray rooms = c.getJSONArray("rooms");
            for (int k = 0; k < rooms.length(); k++) {
                JSONObject r = rooms.getJSONObject(k);
                Long have = since.get(r.getString("id"));
                long s = r.optLong("since", 0);
                if (have == null || have < s) since.put(r.getString("id"), s);
            }
            cfg = c;
        } catch (Exception e) { stopSelf(); return START_NOT_STICKY; }
        if (startedAt == 0) startedAt = System.currentTimeMillis() / 1000;
        holdLocks(cfg.optBoolean("instant", true));
        watchNetwork();
        if (thread == null || !thread.isAlive()) {
            running = true;
            thread = new Thread(new Runnable() { public void run() { loop(); } }, "sollight-watch");
            thread.start();
        }
        return START_STICKY;
    }

    /* "Instant notifications": keep the phone's processor and Wi-Fi from dozing, so a message
       isn't held back until Android next wakes up. Costs some battery. */
    void holdLocks(boolean instant) {
        try {
            if (instant) {
                if (wake == null) {
                    wake = ((PowerManager) getSystemService(Context.POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "sollight:listen");
                    wake.setReferenceCounted(false);
                }
                if (!wake.isHeld()) wake.acquire();
                if (wifi == null) {
                    wifi = ((WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE)).createWifiLock(3 /* WIFI_MODE_FULL_HIGH_PERF */, "sollight:listen");
                    wifi.setReferenceCounted(false);
                }
                if (!wifi.isHeld()) wifi.acquire();
            } else {
                if (wake != null && wake.isHeld()) wake.release();
                if (wifi != null && wifi.isHeld()) wifi.release();
            }
        } catch (Exception ignored) { }
    }

    /* when the phone switches network (home Wi-Fi to mobile data, say) the old connection hangs
       silently; drop it at once and reconnect instead of waiting for it to time out */
    void watchNetwork() {
        if (netCb != null) return;
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            netCb = new ConnectivityManager.NetworkCallback() {
                @Override public void onAvailable(Network n) { kick(); }
                @Override public void onLost(Network n) { kick(); }
            };
            cm.registerNetworkCallback(new NetworkRequest.Builder().addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build(), netCb);
        } catch (Exception ignored) { netCb = null; }
    }

    void kick() {
        freshNetwork = true;
        HttpURLConnection h = current;
        if (h != null) try { h.disconnect(); } catch (Exception ignored) { }
        Thread t = thread;
        if (t != null) t.interrupt();
    }

    @Override
    public void onDestroy() {
        holdLocks(false);
        try { if (netCb != null) ((ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE)).unregisterNetworkCallback(netCb); } catch (Exception ignored) { }
        netCb = null;
        running = false;
        if (thread != null) thread.interrupt();
        status = "off";
        super.onDestroy();
    }

    void loop() {
        int fails = 0, hub = 0;
        while (running) {
            JSONObject c = cfg;
            if (freshNetwork) { freshNetwork = false; hub = 0; } // new network: try the home address first again
            try {
                JSONArray hubs = c.getJSONArray("hubs");
                if (hubs.length() == 0) throw new Exception("no hub");
                String base = hubs.getString(hub % hubs.length());
                pollOnce(c, base);
                fails = 0;
                status = "listening";
            } catch (InterruptedException e) {
                if (!running) return;
                fails = 0;
            } catch (Exception e) {
                if (Thread.interrupted() || !running) { if (!running) return; fails = 0; continue; }
                fails++;
                hub++; // try the server's next address
                status = "can't reach the server";
                try { Thread.sleep(Math.min(30000, 1500L * fails)); } catch (InterruptedException ie) { if (!running) return; fails = 0; }
            }
        }
    }

    void pollOnce(JSONObject c, String base) throws Exception {
        JSONObject body = new JSONObject();
        body.put("client", "n" + c.getString("client"));
        body.put("wait", 50);
        body.put("noPres", true); // only records (messages, intercom) wake it: presence changes don't
        body.put("presV", presV);
        JSONArray rs = new JSONArray();
        JSONArray rooms = c.getJSONArray("rooms");
        for (int k = 0; k < rooms.length(); k++) {
            JSONObject r = rooms.getJSONObject(k), o = new JSONObject();
            String rid = r.getString("id");
            o.put("id", rid); o.put("token", r.getString("token"));
            Long s = since.get(rid);
            o.put("since", s == null ? 0 : s);
            rs.put(o);
        }
        body.put("rooms", rs);
        HttpURLConnection h = (HttpURLConnection) new URL(base + "/hub/poll").openConnection();
        h.setConnectTimeout(6000);
        h.setReadTimeout(65000);
        current = h;
        h.setRequestMethod("POST");
        h.setDoOutput(true);
        h.setRequestProperty("Content-Type", "application/json");
        String sess = c.optString("session", "");
        if (sess.length() > 0) h.setRequestProperty("X-SL-Session", sess);
        OutputStream os = h.getOutputStream();
        os.write(body.toString().getBytes(UTF8));
        os.close();
        if (h.getResponseCode() != 200) throw new Exception("hub " + h.getResponseCode());
        InputStream in = h.getInputStream();
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        byte[] chunk = new byte[16384];
        int n;
        while ((n = in.read(chunk)) > 0) buf.write(chunk, 0, n);
        in.close();
        JSONObject resp = new JSONObject(new String(buf.toByteArray(), UTF8));
        long pv = resp.optLong("presV", presV);
        boolean presOnly = pv != presV;
        presV = pv;
        JSONObject out = resp.optJSONObject("rooms");
        if (out == null) return;
        String me = c.optString("me", "");
        Iterator<String> ids = out.keys();
        boolean any = false;
        while (ids.hasNext()) {
            String rid = ids.next();
            JSONObject ro = out.getJSONObject(rid);
            if (ro.has("error")) continue;
            JSONObject room = roomCfg(c, rid);
            if (room == null) continue;
            byte[] key = Base64.decode(room.getString("key"), Base64.DEFAULT);
            JSONArray recs = ro.optJSONArray("recs");
            for (int k = 0; recs != null && k < recs.length(); k++) {
                JSONObject x = recs.getJSONObject(k);
                String rk = x.getString("k");
                if (rk.startsWith("ic:")) { // intercom: say it out loud, if this phone turned it on
                    try {
                        if (!IntercomPlayer.wanted(this)) continue;
                        JSONObject m = new JSONObject(open(key, x.getString("s"), rid + "|" + rk));
                        if (me.equals(m.optString("author"))) continue;
                        if (m.optDouble("ts", 0) < System.currentTimeMillis() / 1000.0 - 90) continue;
                        if (!seen.add(rid + rk)) continue;
                        IntercomPlayer.play(this, base, rid, room.getString("token"), sess, key, m.getString("file"), m.optString("author", "Someone"), room.optString("name", ""));
                    } catch (Exception ignored) { }
                    continue;
                }
                if (!rk.startsWith("m:")) continue;
                any = true;
                try {
                    JSONObject m = new JSONObject(open(key, x.getString("s"), rid + "|" + rk));
                    if (m.optBoolean("deleted") || me.equals(m.optString("author"))) continue;
                    if (m.optDouble("ts", 0) < startedAt - 120) continue; // old history, not news
                    if (!seen.add(rk)) continue;
                    if (appVisible) continue; // the open app shows it already
                    notifyMsg(room, m);
                } catch (Exception ignored) { }
            }
            long seq = ro.optLong("seq", 0);
            Long s = since.get(rid);
            if (s == null || seq > s) since.put(rid, seq);
        }
        if (seen.size() > 5000) seen.clear();
        if (!any && presOnly) Thread.sleep(3000); // presence-only wake-ups (an older server): don't spin
    }

    static JSONObject roomCfg(JSONObject c, String id) throws Exception {
        JSONArray rooms = c.getJSONArray("rooms");
        for (int k = 0; k < rooms.length(); k++) if (rooms.getJSONObject(k).getString("id").equals(id)) return rooms.getJSONObject(k);
        return null;
    }

    static String open(byte[] key, String sealedB64, String aad) throws Exception {
        byte[] sealed = Base64.decode(sealedB64, Base64.DEFAULT);
        Cipher ci = Cipher.getInstance("AES/GCM/NoPadding");
        ci.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, sealed, 0, 12));
        ci.updateAAD(aad.getBytes(UTF8));
        return new String(ci.doFinal(sealed, 12, sealed.length - 12), UTF8);
    }

    void notifyMsg(JSONObject room, JSONObject m) {
        String who = m.optString("author", "Someone");
        String text = m.optString("text", "");
        if (text.isEmpty()) {
            JSONArray at = m.optJSONArray("attachments");
            text = at != null && at.length() > 0 ? "Sent something" : "New message";
        }
        if (text.length() > 400) text = text.substring(0, 400) + "…";
        String title = who + " · " + room.optString("name", "Sol Light");
        try {
            Notification.Builder b;
            if (Build.VERSION.SDK_INT >= 26) {
                b = (Notification.Builder) Notification.Builder.class.getConstructor(Context.class, String.class).newInstance(this, "messages");
            } else {
                b = new Notification.Builder(this);
                b.setPriority(Notification.PRIORITY_HIGH);
                b.setDefaults(Notification.DEFAULT_ALL);
            }
            b.setSmallIcon(R.drawable.ic_stat)
             .setContentTitle(title)
             .setContentText(text)
             .setStyle(new Notification.BigTextStyle().bigText(text))
             .setColor(Color.parseColor("#b38cf0"))
             .setAutoCancel(true)
             .setWhen(System.currentTimeMillis())
             .setShowWhen(true)
             .setContentIntent(openApp(this, room.optString("id")));
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            nm.notify(nextId++, b.build());
            if (nextId > 2400) nextId = 2000;
        } catch (Exception ignored) { }
    }

    static PendingIntent openApp(Context c, String room) {
        Intent open = new Intent(c, Main.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (room != null) open.putExtra("room", room);
        return PendingIntent.getActivity(c, room == null ? 0 : room.hashCode(), open, 0x04000000 | 0x08000000);
    }

    Notification ongoing() {
        Notification.Builder b;
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                b = (Notification.Builder) Notification.Builder.class.getConstructor(Context.class, String.class).newInstance(this, "watch");
            } else {
                b = new Notification.Builder(this);
                b.setPriority(Notification.PRIORITY_MIN);
            }
        } catch (Exception e) { b = new Notification.Builder(this); }
        return b.setSmallIcon(R.drawable.ic_stat)
                .setContentTitle("Sol Light is listening for messages")
                .setContentText("You can switch this off in Sol Light's settings.")
                .setColor(Color.parseColor("#b38cf0"))
                .setOngoing(true)
                .setShowWhen(false)
                .setContentIntent(openApp(this, null))
                .build();
    }

    static void makeChannels(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        try {
            Class<?> ch = Class.forName("android.app.NotificationChannel");
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            Object msgs = ch.getConstructor(String.class, CharSequence.class, int.class).newInstance("messages", "Messages", 4);
            nm.getClass().getMethod("createNotificationChannel", ch).invoke(nm, msgs);
            Object watch = ch.getConstructor(String.class, CharSequence.class, int.class).newInstance("watch", "Listening in the background", 1);
            ch.getMethod("setShowBadge", boolean.class).invoke(watch, false);
            nm.getClass().getMethod("createNotificationChannel", ch).invoke(nm, watch);
        } catch (Exception ignored) { }
    }
}
