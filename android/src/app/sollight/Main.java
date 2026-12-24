package app.sollight;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.content.pm.PackageManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;
import android.view.View;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Iterator;
import java.util.concurrent.ConcurrentHashMap;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.ArrayList;
import org.json.JSONArray;
import android.database.Cursor;
import android.provider.OpenableColumns;

/*
 * Sol Light for Android. The app's pages ship inside the APK and are served at
 * https://sollight.app (an address that only exists inside this app), so the
 * browser engine treats them as secure and allows the encryption to run. The app
 * then talks to your hub directly: the home-network address when it answers,
 * Tailscale otherwise.
 */
public class Main extends Activity {
    static final String HOST = "sollight.app";
    static final int PICK = 1, SAVE = 2, VIDEO_APP = 3, SAVE_BIG = 4;
    String vaLib = "", vaPath = ""; double vaDur = 0; // the video handed to another app
    static volatile Main current;
    static volatile String pendingVideo; // the phone player's last word on where a video stopped
    /* a short message at the bottom of Sol Light's window, from anywhere in the app */
    static void toastJs(final String msg) {
        final Main m = current; if (m == null) return;
        m.runOnUiThread(new Runnable() { public void run() {
            if (m.web != null) m.web.evaluateJavascript("window.toast && toast(" + org.json.JSONObject.quote(msg) + "); typeof Photos !== \"undefined\" && Photos.reload && Photos.reload()", null);
        } });
    }
    WebView web;
    volatile String pendingRoom = null;
    volatile String pendingShare = null;

    /* "Share to Sol Light" from another app: read what was shared now (the permission to read it
       only lasts while we're open), then hand it to the page, which asks which room it goes to. */
    void takeShareIntent(final Intent intent) {
        if (intent == null) return;
        final String action = intent.getAction();
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) return;
        final ArrayList<Uri> uris = new ArrayList<Uri>();
        try {
            if (Intent.ACTION_SEND.equals(action)) {
                Object u = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (u instanceof Uri) uris.add((Uri) u);
            } else {
                ArrayList<Uri> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if (list != null) uris.addAll(list);
            }
        } catch (Exception ignored) { }
        final String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        CharSequence cs = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        final String text = cs == null ? "" : cs.toString();
        new Thread(new Runnable() { public void run() {
            try {
                JSONObject out = new JSONObject();
                String t = text;
                if (subject != null && !subject.isEmpty() && !text.contains(subject) && uris.isEmpty()) t = subject + "\n" + text;
                out.put("text", t);
                JSONArray files = new JSONArray();
                long total = 0;
                String skipped = "";
                for (Uri u : uris) {
                    String name = "shared", type = getContentResolver().getType(u);
                    Cursor c = null;
                    try {
                        c = getContentResolver().query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null);
                        if (c != null && c.moveToFirst() && !c.isNull(0)) name = c.getString(0);
                    } catch (Exception ignored) { } finally { if (c != null) c.close(); }
                    InputStream in = getContentResolver().openInputStream(u);
                    ByteArrayOutputStream buf = new ByteArrayOutputStream();
                    byte[] chunk = new byte[65536];
                    int n; boolean big = false;
                    while ((n = in.read(chunk)) > 0) { buf.write(chunk, 0, n); if (buf.size() > 60 * 1024 * 1024 || total + buf.size() > 120L * 1024 * 1024) { big = true; break; } }
                    in.close();
                    if (big) { skipped += (skipped.isEmpty() ? "" : ", ") + name; continue; }
                    total += buf.size();
                    JSONObject f = new JSONObject();
                    f.put("name", name); f.put("type", type == null ? "application/octet-stream" : type);
                    f.put("data", Base64.encodeToString(buf.toByteArray(), Base64.NO_WRAP));
                    files.put(f);
                }
                out.put("files", files);
                out.put("skipped", skipped);
                pendingShare = out.toString();
                runOnUiThread(new Runnable() { public void run() { if (web != null) web.evaluateJavascript("window.hlShare && hlShare()", null); } });
            } catch (Exception e) {
                runOnUiThread(new Runnable() { public void run() { Toast.makeText(Main.this, "Sol Light couldn't read what was shared.", Toast.LENGTH_LONG).show(); } });
            }
        } }).start();
    }
    PermissionRequest pendingMedia;
    static final int MEDIA_PERMS = 8;
    ValueCallback<Uri[]> fileCallback;
    byte[] pendingSave;
    /* big files from chat: the page picks where, then sends the file a piece at a time */
    volatile String bigState = "";
    OutputStream bigOut;
    Uri bigUri;
    int notifyId = 1;
    final ConcurrentHashMap<String, HttpURLConnection> open = new ConcurrentHashMap<String, HttpURLConnection>();

    /* Make one request to the hub for the page and hand the answer back to it. */
    void hubRequest(String id, String method, String url, String headersJson, String bodyB64, int timeoutMs) {
        int status = 0;
        String body = "", err = "";
        HttpURLConnection c = null;
        try {
            if (!url.startsWith("http://") && !url.startsWith("https://")) throw new IOException("bad address");
            c = (HttpURLConnection) new URL(url).openConnection();
            open.put(id, c);
            c.setConnectTimeout(Math.min(timeoutMs, 8000));
            c.setReadTimeout(timeoutMs);
            c.setRequestMethod(method);
            c.setUseCaches(false);
            JSONObject h = new JSONObject(headersJson == null || headersJson.isEmpty() ? "{}" : headersJson);
            long max = Long.MAX_VALUE;
            if (h.has("X-HL-Max")) { max = h.getLong("X-HL-Max"); h.remove("X-HL-Max"); c.setInstanceFollowRedirects(true); }
            Iterator<String> keys = h.keys();
            while (keys.hasNext()) { String k = keys.next(); c.setRequestProperty(k, h.getString(k)); }
            if (bodyB64 != null && !bodyB64.isEmpty()) {
                byte[] data = Base64.decode(bodyB64, Base64.DEFAULT);
                c.setDoOutput(true);
                c.setFixedLengthStreamingMode(data.length);
                OutputStream out = c.getOutputStream();
                out.write(data);
                out.close();
            }
            status = c.getResponseCode();
            InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            if (in != null) {
                byte[] chunk = new byte[16384];
                int n;
                while ((n = in.read(chunk)) > 0) { buf.write(chunk, 0, n); if (buf.size() >= max) break; }
                in.close();
            }
            body = Base64.encodeToString(buf.toByteArray(), Base64.NO_WRAP);
        } catch (Exception e) {
            status = 0;
            err = String.valueOf(e.getMessage()).replaceAll("[^A-Za-z0-9 .,:/_-]", " ");
        } finally {
            open.remove(id);
            if (c != null) c.disconnect();
        }
        final String js = "Net._done(\"" + id + "\"," + status + ",\"" + body + "\",\"" + err + "\")";
        web.post(new Runnable() { public void run() { web.evaluateJavascript(js, null); } });
    }

    @Override
    protected void onCreate(Bundle saved) {
        current = this;
        super.onCreate(saved);
        int night = Color.parseColor("#050506");
        getWindow().setStatusBarColor(night);
        getWindow().setNavigationBarColor(night);

        if (getIntent() != null) pendingRoom = getIntent().getStringExtra("room");
        takeShareIntent(getIntent());
        web = new WebView(this);
        web.setBackgroundColor(night);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        web.addJavascriptInterface(new Bridge(), "SolLightAndroid");
        /* press and hold a link: Sol Light's own Open / Copy link / Share sheet (the WebView on
           some tablets offered nothing to copy it with) */
        web.setOnLongClickListener(new View.OnLongClickListener() { public boolean onLongClick(View vw) {
            WebView.HitTestResult h = web.getHitTestResult();
            if (h == null) return false;
            int t = h.getType();
            if ((t == WebView.HitTestResult.SRC_ANCHOR_TYPE || t == WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE) && h.getExtra() != null && h.getExtra().startsWith("http")) {
                web.evaluateJavascript("window.hlLinkHold && hlLinkHold(" + JSONObject.quote(h.getExtra()) + ")", null);
                return true;
            }
            return false;
        } });

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (!HOST.equals(u.getHost())) return null;
                String path = u.getPath();
                if ("/_hub/".equals(path)) return hubMedia(u.getQueryParameter("u"), req.getRequestHeaders());
                if (path == null || path.equals("/") || path.isEmpty()) path = "/index.html";
                if (path.contains("..")) return notFound();
                try {
                    InputStream in = getAssets().open("web" + path);
                    Map<String, String> h = new HashMap<String, String>();
                    h.put("Cache-Control", "no-cache");
                    h.put("Access-Control-Allow-Origin", "https://" + HOST);
                    return new WebResourceResponse(mime(path), mime(path).startsWith("text") || path.endsWith(".js") ? "utf-8" : null, 200, "OK", h, in);
                } catch (IOException e) {
                    return notFound();
                }
            }

            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                Uri u = Uri.parse(url);
                if (HOST.equals(u.getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) { }
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            /* the page asks for the camera or microphone (photos, video messages, calls) */
            @Override
            public void onPermissionRequest(final PermissionRequest req) {
                runOnUiThread(new Runnable() { public void run() { handleMedia(req); } });
            }

            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                String[] types = params.getAcceptTypes();
                String type = (types != null && types.length > 0 && types[0] != null && !types[0].isEmpty()) ? types[0] : "*/*";
                if (type.startsWith(".")) type = "*/*";
                i.setType(type);
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                try {
                    startActivityForResult(Intent.createChooser(i, "Choose"), PICK);
                } catch (Exception e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });

        // Android 15 draws every app under the status and navigation bars (and the keyboard), so
        // keep the page inside them by padding it by however much they cover
        android.widget.FrameLayout root = new android.widget.FrameLayout(this);
        root.setBackgroundColor(night);
        root.addView(web, new android.widget.FrameLayout.LayoutParams(-1, -1));
        if (android.os.Build.VERSION.SDK_INT >= 35) root.setOnApplyWindowInsetsListener(new android.view.View.OnApplyWindowInsetsListener() {
            public android.view.WindowInsets onApplyWindowInsets(android.view.View v, android.view.WindowInsets ins) {
                v.setPadding(ins.getSystemWindowInsetLeft(), ins.getSystemWindowInsetTop(), ins.getSystemWindowInsetRight(), ins.getSystemWindowInsetBottom());
                return ins.consumeSystemWindowInsets();
            }
        });
        setContentView(root);
        if (saved != null) web.restoreState(saved);
        else web.loadUrl("https://" + HOST + "/");

        makeChannel();
        if (Build.VERSION.SDK_INT >= 33) {
            requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 7);
        }
    }

    void handleMedia(PermissionRequest req) {
        if (!("https://" + HOST + "/").equals(req.getOrigin().toString())) { req.deny(); return; }
        java.util.ArrayList<String> need = new java.util.ArrayList<String>();
        for (String r : req.getResources()) {
            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r) && checkSelfPermission("android.permission.CAMERA") != PackageManager.PERMISSION_GRANTED) need.add("android.permission.CAMERA");
            if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r) && checkSelfPermission("android.permission.RECORD_AUDIO") != PackageManager.PERMISSION_GRANTED) need.add("android.permission.RECORD_AUDIO");
        }
        if (need.isEmpty()) { req.grant(req.getResources()); return; }
        if (pendingMedia != null) pendingMedia.deny();
        pendingMedia = req;
        requestPermissions(need.toArray(new String[0]), MEDIA_PERMS);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        if (code != MEDIA_PERMS || pendingMedia == null) return;
        PermissionRequest req = pendingMedia;
        pendingMedia = null;
        java.util.ArrayList<String> ok = new java.util.ArrayList<String>();
        for (String r : req.getResources()) {
            String perm = PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r) ? "android.permission.CAMERA" : PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r) ? "android.permission.RECORD_AUDIO" : null;
            if (perm != null && checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED) ok.add(r);
        }
        if (ok.isEmpty()) req.deny(); else req.grant(ok.toArray(new String[0]));
    }

    static WebResourceResponse notFound() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", new HashMap<String, String>(), new ByteArrayInputStream(new byte[0]));
    }

    static String mime(String p) {
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "application/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".webmanifest") || p.endsWith(".json")) return "application/json";
        return "application/octet-stream";
    }

    void makeChannel() {
        if (Build.VERSION.SDK_INT < 26) return;
        try {
            Class<?> ch = Class.forName("android.app.NotificationChannel");
            Object c = ch.getConstructor(String.class, CharSequence.class, int.class).newInstance("messages", "Messages", 4);
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            nm.getClass().getMethod("createNotificationChannel", ch).invoke(nm, c);
        } catch (Exception ignored) { }
    }

    void showNotification(String title, String body) {
        try {
            Notification.Builder b;
            if (Build.VERSION.SDK_INT >= 26) {
                b = (Notification.Builder) Notification.Builder.class.getConstructor(Context.class, String.class).newInstance(this, "messages");
            } else {
                b = new Notification.Builder(this);
                b.setPriority(Notification.PRIORITY_HIGH);
                b.setDefaults(Notification.DEFAULT_ALL);
            }
            Intent open = new Intent(this, Main.class);
            open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent pi = PendingIntent.getActivity(this, 0, open, 0x04000000 | 0x08000000);
            b.setSmallIcon(R.drawable.ic_stat)
             .setContentTitle(title)
             .setContentText(body)
             .setStyle(new Notification.BigTextStyle().bigText(body))
             .setColor(Color.parseColor("#b38cf0"))
             .setAutoCancel(true)
             .setContentIntent(pi);
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            nm.notify(notifyId++, b.build());
        } catch (Exception ignored) { }
    }

    boolean webAsleep = false;
    /* the phone's video player came to the front, or went away (Home, screen off): the page wakes
       for it (chat bubbles), and may go to sleep again once it's in the background */
    void videoFront(final boolean front) {
        runOnUiThread(new Runnable() { public void run() {
            if (web == null) return;
            if (front) { if (webAsleep) { webAsleep = false; web.onResume(); web.resumeTimers(); } }
            else if (!Watcher.appVisible) web.evaluateJavascript("window.hlOnHide && hlOnHide()", null);
        } });
    }
    @Override protected void onResume() {
        super.onResume(); Watcher.appVisible = true;
        if (webAsleep && web != null) { webAsleep = false; web.onResume(); web.resumeTimers(); }
        if (web != null) web.evaluateJavascript("window.hlOnShow && hlOnShow()", null);
        final String pv = pendingVideo; pendingVideo = null;
        if (web != null && pv != null) web.evaluateJavascript(pv, null);
    }
    @Override protected void onPause() {
        Watcher.appVisible = false;
        if (web != null) web.evaluateJavascript("window.hlOnHide && hlOnHide()", null);
        super.onPause();
    }

    static final String INSTALL_DONE = "app.sollight.INSTALL_DONE";

    void jsToast(String msg) {
        final String js = "window.toast && toast(" + JSONObject.quote(msg) + ", 9000)";
        if (web != null) web.post(new Runnable() { public void run() { web.evaluateJavascript(js, null); } });
    }

    void startUpdate(final String url, final String sha256, final String version) {
        if (url == null || !url.startsWith("https://github.com/") || !url.contains("/releases/download/") || sha256 == null || !sha256.matches("[0-9a-f]{64}")) {
            jsToast("That update can't be installed from here.");
            return;
        }
        if (Build.VERSION.SDK_INT >= 26) {
            boolean ok = true;
            try { ok = (Boolean) getPackageManager().getClass().getMethod("canRequestPackageInstalls").invoke(getPackageManager()); } catch (Exception ignored) { }
            if (!ok) {
                Toast.makeText(this, "Allow Sol Light to install updates, then press Update now again.", Toast.LENGTH_LONG).show();
                try { startActivity(new Intent("android.settings.MANAGE_UNKNOWN_APP_SOURCES", Uri.parse("package:" + getPackageName()))); } catch (Exception ignored) { }
                return;
            }
        }
        Toast.makeText(this, "Downloading Sol Light " + version + "…", Toast.LENGTH_LONG).show();
        new Thread(new Runnable() { public void run() {
            android.content.pm.PackageInstaller pi = getPackageManager().getPackageInstaller();
            int id = -1;
            android.content.pm.PackageInstaller.Session ses = null;
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                c.setInstanceFollowRedirects(true);
                c.setConnectTimeout(20000); c.setReadTimeout(60000);
                c.setRequestProperty("User-Agent", "sollight-android");
                if (c.getResponseCode() != 200) throw new IOException("GitHub answered " + c.getResponseCode());
                android.content.pm.PackageInstaller.SessionParams sp = new android.content.pm.PackageInstaller.SessionParams(android.content.pm.PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                sp.setAppPackageName(getPackageName());
                id = pi.createSession(sp);
                ses = pi.openSession(id);
                java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
                InputStream in = c.getInputStream();
                OutputStream out = ses.openWrite("SolLight.apk", 0, c.getContentLength() > 0 ? c.getContentLength() : -1);
                byte[] buf = new byte[256 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) { out.write(buf, 0, n); md.update(buf, 0, n); }
                ses.fsync(out); out.close(); in.close();
                StringBuilder hex = new StringBuilder();
                for (byte b : md.digest()) hex.append(String.format("%02x", b));
                if (!hex.toString().equals(sha256)) throw new IOException("the downloaded file isn't the one the release listed");
                Intent done = new Intent(Main.this, Main.class).setAction(INSTALL_DONE);
                int fl = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? 0x02000000 : 0); // FLAG_MUTABLE: the installer adds its answer
                ses.commit(PendingIntent.getActivity(Main.this, 7, done, fl).getIntentSender());
                ses.close();
            } catch (Exception e) {
                if (ses != null) { try { ses.abandon(); } catch (Exception ignored) { } }
                jsToast("The update couldn't be downloaded: " + e.getMessage());
            }
        } }).start();
    }

    void installResult(Intent intent) {
        int st = intent.getIntExtra(android.content.pm.PackageInstaller.EXTRA_STATUS, -999);
        if (st == android.content.pm.PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent ask = intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (ask != null) { try { startActivity(ask); } catch (Exception e) { jsToast("Android didn't open its installer."); } }
        } else if (st != android.content.pm.PackageInstaller.STATUS_SUCCESS) {
            String m = intent.getStringExtra(android.content.pm.PackageInstaller.EXTRA_STATUS_MESSAGE);
            jsToast("The update wasn't installed" + (m != null && !m.isEmpty() ? ": " + m : "") + ".");
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent != null && INSTALL_DONE.equals(intent.getAction())){ installResult(intent); return; }
        final String room = intent != null ? intent.getStringExtra("room") : null;
        pendingRoom = room;
        takeShareIntent(intent);
        if (room != null && web != null && room.matches("[0-9a-f]{1,64}")) web.evaluateJavascript("window.hlOpenRoom && hlOpenRoom('" + room + "')", null);
    }

    /* Videos, music and pictures from the server's media folders: fetched here (with seeking) and
       handed to the page, because the page itself isn't allowed to reach the home network. */
    WebResourceResponse hubMedia(String target, Map<String, String> reqHeaders) {
        try {
            if (target == null || !(target.startsWith("http://") || target.startsWith("https://")) || !target.contains("/hub/media/")) return notFound();
            HttpURLConnection c = (HttpURLConnection) new URL(target).openConnection();
            c.setConnectTimeout(10000);
            c.setReadTimeout(90000); // a video the server is converting can take a while to start
            if (reqHeaders != null) for (Map.Entry<String, String> e : reqHeaders.entrySet()) {
                if (e.getKey().equalsIgnoreCase("Range")) c.setRequestProperty("Range", e.getValue());
            }
            int code = c.getResponseCode();
            InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
            Map<String, String> h = new HashMap<String, String>();
            for (String k : new String[]{"Content-Range", "Content-Length", "Accept-Ranges", "Last-Modified"}) {
                String v = c.getHeaderField(k);
                if (v != null) h.put(k, v);
            }
            h.put("Cache-Control", "no-store");
            String type = c.getContentType();
            if (type == null) type = "application/octet-stream";
            String reason = c.getResponseMessage();
            if (reason == null || reason.isEmpty()) reason = code == 206 ? "Partial Content" : "OK";
            return new WebResourceResponse(type.split(";")[0].trim(), null, code, reason, h, in == null ? new ByteArrayInputStream(new byte[0]) : in);
        } catch (Exception e) {
            return notFound();
        }
    }

    class Bridge {
        @JavascriptInterface
        public void immersive(final boolean on) {
            runOnUiThread(new Runnable() { public void run() { goImmersive(on); } });
        }
        /* battery: the app is out of sight and nothing needs it running (no call, no video, no
           upload): stop the page's timers and drawing. Notifications, Intercom and music carry on
           in their own services; opening the app starts the page again. */
        @JavascriptInterface
        public void sleepWeb() {
            runOnUiThread(new Runnable() { public void run() {
                if (Watcher.appVisible || VideoActivity.inFront || web == null) return;
                webAsleep = true; web.onPause(); web.pauseTimers();
            } });
        }
        /* "Restart Sol Light": close the whole app (page, services, players) and open it fresh */
        @JavascriptInterface
        public void restartApp() {
            runOnUiThread(new Runnable() { public void run() {
                try {
                    stopService(new Intent(Main.this, Player.class));
                    android.content.Intent start = getPackageManager().getLaunchIntentForPackage(getPackageName());
                    startActivity(android.content.Intent.makeRestartActivityTask(start.getComponent()));
                } catch (Exception e) {}
                finishAffinity();
                android.os.Process.killProcess(android.os.Process.myPid());
                System.exit(0);
            } });
        }
        @JavascriptInterface
        public void watch(final String json, final boolean keep) {
            runOnUiThread(new Runnable() { public void run() { Watcher.start(Main.this, json, keep); } });
        }

        /* videos in the phone's own player (VideoActivity.java) */
        /* the clipboard's text, for the app's own Paste menu (the WebView won't let the page read it) */
        @JavascriptInterface
        public boolean clipSet(String text) {
            try {
                android.content.ClipboardManager cm = (android.content.ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm == null) return false;
                cm.setPrimaryClip(ClipData.newPlainText("Sol Light", text));
                return true;
            } catch (Exception e) { return false; }
        }
        @JavascriptInterface
        public String clipText() {
            try {
                android.content.ClipboardManager cm = (android.content.ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm == null || !cm.hasPrimaryClip()) return "";
                ClipData c = cm.getPrimaryClip();
                if (c == null || c.getItemCount() == 0) return "";
                CharSequence t = c.getItemAt(0).coerceToText(Main.this);
                return t == null ? "" : t.toString();
            } catch (Exception e) { return ""; }
        }

        /* other video apps on the phone (VLC, MX Player...): [{"pkg":..,"name":..}] */
        @JavascriptInterface
        public String videoApps() {
            JSONArray out = new JSONArray();
            try {
                Intent i = new Intent(Intent.ACTION_VIEW);
                i.setDataAndType(Uri.parse("https://example.com/video.mp4"), "video/*");
                PackageManager pm = getPackageManager();
                java.util.HashSet<String> seen = new java.util.HashSet<>();
                for (android.content.pm.ResolveInfo ri : pm.queryIntentActivities(i, 0)) {
                    String pkg = ri.activityInfo.packageName;
                    if (pkg.equals(getPackageName()) || !seen.add(pkg)) continue;
                    JSONObject o = new JSONObject();
                    o.put("pkg", pkg); o.put("name", String.valueOf(ri.loadLabel(pm)));
                    out.put(o);
                }
            } catch (Exception ignored) { }
            return out.toString();
        }

        /* play one video in another app. pkg "" = let Android ask which app */
        @JavascriptInterface
        public void playIn(final String pkg, final String url, final String title, final double start, final String lib, final String path, final double dur) {
            runOnUiThread(new Runnable() { public void run() {
                if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) return;
                Intent i = new Intent(Intent.ACTION_VIEW);
                i.setDataAndType(Uri.parse(url), "video/*");
                i.putExtra("title", title);
                i.putExtra("return_result", true); // MX Player: say where it stopped
                long ms = (long) (Math.max(0, start) * 1000);
                if (pkg != null && pkg.startsWith("org.videolan")) i.putExtra("position", ms); // VLC wants a long
                else i.putExtra("position", (int) ms); // MX Player and most others an int
                vaLib = lib; vaPath = path; vaDur = dur;
                try {
                    if (pkg != null && !pkg.isEmpty()) { i.setPackage(pkg); startActivityForResult(i, VIDEO_APP); }
                    else startActivityForResult(Intent.createChooser(i, "Play with"), VIDEO_APP);
                } catch (Exception e) {
                    Toast.makeText(Main.this, "That app isn't on this phone any more. Pick another in Settings.", Toast.LENGTH_LONG).show();
                }
            } });
        }

        @JavascriptInterface
        public void playVideo(final String json) { runOnUiThread(new Runnable() { public void run() { VideoActivity.open(Main.this, json); } }); }
        /* reading ebooks out loud (Speaker.java) */
        @JavascriptInterface
        public void ttsSpeak(String json) { Speaker.speak(Main.this, json); }
        @JavascriptInterface
        public void ttsStop() { Speaker.stop(); }
        @JavascriptInterface
        public String ttsVoices() { return Speaker.voices(Main.this); }
        @JavascriptInterface
        public void videoBubble(String who, String text) { VideoActivity.bubble(who, text); }
        @JavascriptInterface
        public void intercomPlay(boolean on) { IntercomPlayer.setWanted(Main.this, on); }
        @JavascriptInterface
        public boolean intercomNative() { return true; } // the phone plays intercom itself, as an alarm, even with the app open
        @JavascriptInterface
        public boolean dndAccess() {
            if (Build.VERSION.SDK_INT < 23) return true;
            return ((android.app.NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE)).isNotificationPolicyAccessGranted();
        }
        @JavascriptInterface
        public void askDndAccess() {
            runOnUiThread(new Runnable() { public void run() {
                try { startActivity(new Intent("android.settings.NOTIFICATION_POLICY_ACCESS_SETTINGS")); } catch (Exception ignored) { }
            } });
        }

        /* music that keeps playing with the screen off (Player.java) */
        @JavascriptInterface
        public void musicLoad(String json, int i, boolean repeat) { Player.load(Main.this, json, i, repeat); }
        @JavascriptInterface
        public void musicReorder(String json, int i) { Player.reorder(json, i); }
        @JavascriptInterface
        public void musicControl(String action, int ms) { Player.control(Main.this, action, ms); }
        @JavascriptInterface
        public String musicState() { return Player.state(); }
        @JavascriptInterface
        public String musicQueue() { return Player.queue(); }

        @JavascriptInterface
        public String takeShare() { String s = pendingShare; pendingShare = null; return s == null ? "" : s; }

        @JavascriptInterface
        public String takeRoom() { String r = pendingRoom; pendingRoom = null; return r == null ? "" : r; }

        @JavascriptInterface
        public void unwatch() {
            runOnUiThread(new Runnable() { public void run() { Watcher.stop(Main.this); } });
        }

        @JavascriptInterface
        public String watchStatus() {
            boolean exempt = true;
            if (Build.VERSION.SDK_INT >= 23) {
                android.os.PowerManager pm = (android.os.PowerManager) getSystemService(Context.POWER_SERVICE);
                exempt = pm.isIgnoringBatteryOptimizations(getPackageName());
            }
            return "{\"status\":\"" + Watcher.status + "\",\"battery\":" + exempt + "}";
        }

        @JavascriptInterface
        public void batteryExempt() {
            runOnUiThread(new Runnable() { public void run() {
                // Opens Sol Light's own page in Android Settings rather than asking for the
                // battery-exemption permission, which Play Protect flags in sideloaded apps.
                try {
                    startActivity(new Intent("android.settings.APPLICATION_DETAILS_SETTINGS", Uri.parse("package:" + getPackageName())));
                    Toast.makeText(Main.this, "Tap Battery, then Unrestricted", Toast.LENGTH_LONG).show();
                } catch (Exception e) {
                    try { startActivity(new Intent("android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS")); } catch (Exception ignored) { }
                }
            } });
        }

        @JavascriptInterface
        public void request(final String id, final String method, final String url, final String headers, final String body, final int timeout) {
            new Thread(new Runnable() { public void run() { hubRequest(id, method, url, headers, body, timeout); } }).start();
        }

        @JavascriptInterface
        public void cancel(String id) {
            HttpURLConnection c = open.remove(id);
            if (c != null) { try { c.disconnect(); } catch (Exception ignored) { } }
        }

        @JavascriptInterface
        public void openUrl(final String url) {
            runOnUiThread(new Runnable() { public void run() {
                if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) return;
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); } catch (Exception ignored) { }
            } });
        }

        @JavascriptInterface
        public void notify(final String title, final String body) {
            runOnUiThread(new Runnable() { public void run() { showNotification(title, body); } });
        }

        /* one-click updates: the new APK from the GitHub release, checked against the release's list,
           then Android's own installer asks. Android only installs it over this app if it's signed
           with the same key. */
        @JavascriptInterface
        public void installUpdate(final String url, final String sha256, final String version) {
            runOnUiThread(new Runnable() { public void run() { startUpdate(url, sha256, version); } });
        }

        /* big files (videos, books, comics) from the server: Android's own downloader, into Downloads/Sol Light */
        @JavascriptInterface
        public void downloadUrl(final String url, final String name) {
            runOnUiThread(new Runnable() { public void run() {
                try {
                    android.app.DownloadManager.Request q = new android.app.DownloadManager.Request(Uri.parse(url));
                    q.setTitle(name);
                    q.setNotificationVisibility(android.app.DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                    q.setDestinationInExternalPublicDir(android.os.Environment.DIRECTORY_DOWNLOADS, "Sol Light/" + name.replaceAll("[\\/:*?\"<>|]", "_"));
                    ((android.app.DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE)).enqueue(q);
                    Toast.makeText(Main.this, "Downloading " + name + " (see your notifications).", Toast.LENGTH_LONG).show();
                } catch (Exception e) {
                    Toast.makeText(Main.this, "Couldn't start that download.", Toast.LENGTH_LONG).show();
                }
            } });
        }

        @JavascriptInterface
        public void saveStart(final String name, final String type) {
            bigState = "wait";
            runOnUiThread(new Runnable() { public void run() {
                try {
                    Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType(type == null || type.isEmpty() ? "application/octet-stream" : type);
                    i.putExtra(Intent.EXTRA_TITLE, name);
                    startActivityForResult(i, SAVE_BIG);
                } catch (Exception e) { bigState = "no"; }
            } });
        }

        @JavascriptInterface
        public String saveState() { return bigState; }

        @JavascriptInterface
        public boolean saveChunk(String base64) {
            try { bigOut.write(Base64.decode(base64, Base64.DEFAULT)); return true; } catch (Exception e) { return false; }
        }

        @JavascriptInterface
        public void saveEnd(boolean ok) {
            try { if (bigOut != null) bigOut.close(); } catch (Exception ignored) { }
            bigOut = null; bigState = "";
            if (!ok && bigUri != null) { try { android.provider.DocumentsContract.deleteDocument(getContentResolver(), bigUri); } catch (Exception ignored) { } }
            bigUri = null;
        }

        @JavascriptInterface
        public void saveFile(final String name, final String base64, final String type) {
            runOnUiThread(new Runnable() {
                public void run() {
                    try {
                        pendingSave = Base64.decode(base64, Base64.DEFAULT);
                        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                        i.addCategory(Intent.CATEGORY_OPENABLE);
                        i.setType(type == null || type.isEmpty() ? "application/octet-stream" : type);
                        i.putExtra(Intent.EXTRA_TITLE, name);
                        startActivityForResult(i, SAVE);
                    } catch (Exception e) {
                        Toast.makeText(Main.this, "Couldn't save that here.", Toast.LENGTH_LONG).show();
                    }
                }
            });
        }
    }

    @Override
    protected void onActivityResult(int req, int code, Intent data) {
        if (req == PICK) {
            if (fileCallback == null) return;
            Uri[] result = null;
            if (code == RESULT_OK && data != null) {
                ClipData clip = data.getClipData();
                if (clip != null) {
                    result = new Uri[clip.getItemCount()];
                    for (int i = 0; i < clip.getItemCount(); i++) result[i] = clip.getItemAt(i).getUri();
                } else if (data.getData() != null) {
                    result = new Uri[]{data.getData()};
                }
            }
            fileCallback.onReceiveValue(result);
            fileCallback = null;
            return;
        }
        if (req == VIDEO_APP) { // VLC and MX Player say where they stopped; others say nothing
            if (data == null) return;
            long ms = -1, len = -1;
            Bundle x = data.getExtras();
            if (x != null) {
                Object p = x.containsKey("extra_position") ? x.get("extra_position") : x.get("position");
                Object d = x.containsKey("extra_duration") ? x.get("extra_duration") : x.get("duration");
                if (p instanceof Number) ms = ((Number) p).longValue();
                if (d instanceof Number) len = ((Number) d).longValue();
            }
            if (ms < 0) return;
            boolean ended = "playback_completion".equals(data.getStringExtra("end_by"));
            double dur = len > 0 ? len / 1000.0 : vaDur;
            final String js = "typeof Watch !== \"undefined\" && Watch.nativeDone && Watch.nativeDone(" + (ms / 1000.0) + "," + ended + "," + JSONObject.quote(vaLib) + "," + JSONObject.quote(vaPath) + "," + dur + ")";
            if (web != null) web.evaluateJavascript(js, null); else pendingVideo = js;
            return;
        }
        if (req == SAVE_BIG) {
            if (code != RESULT_OK || data == null || data.getData() == null) { bigState = "no"; return; }
            try { bigUri = data.getData(); bigOut = getContentResolver().openOutputStream(bigUri); bigState = "ready"; }
            catch (Exception e) { bigState = "no"; Toast.makeText(this, "Couldn't save there.", Toast.LENGTH_LONG).show(); }
            return;
        }
        if (req == SAVE) {
            byte[] bytes = pendingSave;
            pendingSave = null;
            if (code != RESULT_OK || data == null || data.getData() == null || bytes == null) return;
            try {
                OutputStream out = getContentResolver().openOutputStream(data.getData());
                out.write(bytes);
                out.close();
                Toast.makeText(this, "Saved.", Toast.LENGTH_SHORT).show();
            } catch (Exception e) {
                Toast.makeText(this, "Couldn't save that file.", Toast.LENGTH_LONG).show();
            }
            return;
        }
        super.onActivityResult(req, code, data);
    }

    @Override
    public void onBackPressed() {
        if (immersiveOn && web != null) { // full screen comic: Back comes out of it first
            web.evaluateJavascript("window.hlBack && hlBack()", null);
            goImmersive(false);
            return;
        }
        moveTaskToBack(true);
    }

    /* the page asks to fill the whole screen (comics), hiding the status and navigation bars;
       a swipe from the edge shows them for a moment */
    boolean immersiveOn = false;
    void goImmersive(boolean on) {
        immersiveOn = on;
        android.view.View d = getWindow().getDecorView(); // built against API 23: the older flags, which newer Androids still honour
        d.setSystemUiVisibility(on ? android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | android.view.View.SYSTEM_UI_FLAG_FULLSCREEN | android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | android.view.View.SYSTEM_UI_FLAG_LAYOUT_STABLE : 0);
    }


    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }
}
