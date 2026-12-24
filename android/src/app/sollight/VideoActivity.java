package app.sollight;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.TextView;
import android.widget.Toast;
import android.widget.VideoView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Locale;

/* The phone's own video player. Plays straight from the server with the phone's hardware; if a way of
   playing it fails, it tries the next one the app gave it (the server converting the sound, then the
   picture too). Big play/pause and skip buttons in the middle. After the phone sleeps it comes back
   paused at the same spot. When it closes, or the phone sleeps, it tells the app how far you got. */
public class VideoActivity extends Activity implements MediaPlayer.OnPreparedListener, MediaPlayer.OnErrorListener, MediaPlayer.OnCompletionListener {
    VideoView v;
    String thumbUrl = "";   // where the server makes preview pictures ("&t=seconds" picks the moment)
    android.widget.ImageView peek; int peekAt = -1, peekWant = -1;
    SeekBar bar;           // the whole video, start to end, even while the server is still converting it
    boolean dragging = false;
    LinearLayout pad, bottom, bubbles;
    static volatile VideoActivity current; // the player that's open, for chat bubbles
    static volatile boolean inFront = false; // on the screen now (not behind Home or a dark screen)
    TextView playBtn, timeTxt;
    JSONArray tries; // ways to play it, in order: {url, base (where it starts, seconds), seek}
    double dur = 0;  // the whole video's length, seconds (0: not known)
    String lib = "", path = ""; // which video, so Watch can note where it stopped even if it has forgotten
    int ticks = 0;
    int at = 0;
    double base = 0;      // where the current stream starts in the video, seconds
    int pendingMs = 0;    // where to go once it's ready (inside the current stream)
    boolean autoStart = true, ended = false, done = false;
    double savedPos = -1; boolean wasPlaying = false;
    final Handler ui = new Handler(Looper.getMainLooper());
    final Runnable hide = new Runnable() { public void run() { if (v != null && v.isPlaying()) { pad.setVisibility(View.GONE); bottom.setVisibility(View.GONE); } } };
    final Runnable clock = new Runnable() { public void run() { tickTime(); if (++ticks % 30 == 0 && v != null && v.isPlaying()) report(false); ui.postDelayed(this, 1000); } };

    static void open(Context c, String json) {
        Intent i = new Intent(c, VideoActivity.class);
        i.putExtra("json", json);
        c.startActivity(i);
    }

    int dp(float x) { return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, x, getResources().getDisplayMetrics()); }
    TextView roundBtn(String label, int sizeDp, float textSp) {
        TextView b = new TextView(this);
        b.setText(label); b.setTextColor(Color.WHITE); b.setTextSize(textSp); b.setGravity(Gravity.CENTER);
        GradientDrawable g = new GradientDrawable(); g.setShape(GradientDrawable.OVAL); g.setColor(0x99000000); g.setStroke(dp(2), 0x66FFFFFF);
        b.setBackground(g);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(sizeDp), dp(sizeDp));
        lp.setMargins(dp(18), 0, dp(18), 0);
        b.setLayoutParams(lp);
        return b;
    }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        try {
            JSONObject o = new JSONObject(getIntent().getStringExtra("json"));
            tries = o.getJSONArray("tries");
            dur = o.optDouble("dur", 0);
            lib = o.optString("lib", ""); path = o.optString("path", "");
            thumbUrl = o.optString("thumb", "");
            if (tries.length() == 0) throw new Exception();
        } catch (Exception e) { finish(); return; }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON | WindowManager.LayoutParams.FLAG_FULLSCREEN);
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        v = new VideoView(this);
        root.addView(v, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT, Gravity.CENTER));

        // the big buttons in the middle
        pad = new LinearLayout(this);
        pad.setOrientation(LinearLayout.VERTICAL); pad.setGravity(Gravity.CENTER);
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL); row.setGravity(Gravity.CENTER);
        TextView back = roundBtn("−10", 72, 20), fwd = roundBtn("+30", 72, 20);
        playBtn = roundBtn("❚❚", 112, 38);
        row.addView(back); row.addView(playBtn); row.addView(fwd);
        timeTxt = new TextView(this);
        timeTxt.setTextColor(Color.WHITE); timeTxt.setTextSize(16); timeTxt.setGravity(Gravity.CENTER);
        timeTxt.setShadowLayer(6, 0, 0, Color.BLACK); timeTxt.setPadding(0, dp(14), 0, 0);
        bar = new SeekBar(this);
        bar.setMax(dur > 0 ? (int) dur : 1);
        bar.setPadding(dp(16), dp(10), dp(16), dp(10));
        bar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            public void onProgressChanged(SeekBar sb, int p, boolean user) { if (user) { timeTxt.setText(clockOf(p) + (dur > 0 ? " / " + clockOf(dur) : "")); showPad(); preview(p); } }
            public void onStartTrackingTouch(SeekBar sb) { dragging = true; ui.removeCallbacks(hide); }
            public void onStopTrackingTouch(SeekBar sb) { dragging = false; peek.setVisibility(View.GONE); peekWant = -1; jumpTo(sb.getProgress()); }
        });
        LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        blp.setMargins(dp(24), dp(6), dp(24), 0);
        pad.addView(row);
        root.addView(pad, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
        // the time and the bar along the bottom, over a soft shadow so they read on bright pictures
        bottom = new LinearLayout(this);
        bottom.setOrientation(LinearLayout.VERTICAL);
        bottom.setPadding(0, dp(28), 0, dp(14));
        bottom.setBackground(new GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, new int[]{0xCC000000, 0x00000000}));
        timeTxt.setPadding(dp(24), 0, dp(24), 0); timeTxt.setGravity(Gravity.START);
        peek = new android.widget.ImageView(this);
        peek.setScaleType(android.widget.ImageView.ScaleType.CENTER_CROP);
        peek.setVisibility(View.GONE);
        GradientDrawable pb = new GradientDrawable(); pb.setColor(0xFF000000); pb.setStroke(dp(1), 0x66FFFFFF); pb.setCornerRadius(dp(6));
        peek.setBackground(pb); peek.setPadding(dp(2), dp(2), dp(2), dp(2));
        LinearLayout.LayoutParams plp = new LinearLayout.LayoutParams(dp(192), dp(108));
        plp.gravity = Gravity.CENTER_HORIZONTAL; plp.bottomMargin = dp(8);
        bottom.addView(peek, plp);
        bottom.addView(timeTxt); bottom.addView(bar, blp);
        root.addView(bottom, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM));
        playBtn.setOnClickListener(new View.OnClickListener() { public void onClick(View x) { toggle(); } });
        back.setOnClickListener(new View.OnClickListener() { public void onClick(View x) { seekBy(-10); } });
        fwd.setOnClickListener(new View.OnClickListener() { public void onClick(View x) { seekBy(30); } });
        // chat messages pop up in the top corner while you watch (Settings › Chat turns them off)
        bubbles = new LinearLayout(this);
        bubbles.setOrientation(LinearLayout.VERTICAL);
        bubbles.setPadding(dp(14), dp(14), dp(14), 0);
        FrameLayout.LayoutParams bl = new FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.TOP | Gravity.START);
        root.addView(bubbles, bl);
        current = this;
        setContentView(root);
        root.setSystemUiVisibility(View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);

        // one tap on the picture pauses or plays (and shows the controls); no first tap just to wake them
        v.setOnTouchListener(new View.OnTouchListener() {
            float x0, y0; long t0;
            public boolean onTouch(View x, MotionEvent e) {
                if (e.getAction() == MotionEvent.ACTION_DOWN) { x0 = e.getX(); y0 = e.getY(); t0 = e.getEventTime(); return true; }
                if (e.getAction() == MotionEvent.ACTION_UP && Math.abs(e.getX() - x0) < dp(24) && Math.abs(e.getY() - y0) < dp(24) && e.getEventTime() - t0 < 500) toggle();
                return true;
            }
        });
        v.setOnPreparedListener(this);
        v.setOnErrorListener(this);
        v.setOnCompletionListener(this);
        load(0);
        ui.post(clock);
    }

    boolean isStream() { JSONObject t = tries.optJSONObject(at); return t != null && t.optString("url").contains("/hub/media/stream"); }

    void load(int i) {
        at = i;
        JSONObject t = tries.optJSONObject(i);
        base = t.optDouble("base", 0);
        pendingMs = (int) (t.optDouble("seek", 0) * 1000);
        v.setVideoURI(Uri.parse(t.optString("url")));
    }
    /* a converted stream can't jump, so ask the server to start it again from the new spot */
    void restartAt(double sec) {
        try {
            JSONObject t = tries.getJSONObject(at);
            String u = t.getString("url").replaceAll("start=[0-9.]+", "start=" + String.format(Locale.US, "%.3f", sec));
            t.put("url", u); t.put("base", sec);
            base = sec; pendingMs = 0;
            v.setVideoURI(Uri.parse(u));
        } catch (Exception ignored) { }
    }
    /* while dragging the bar: a picture of that moment from the server, every 10 seconds of video */
    void preview(int sec) {
        if (thumbUrl.isEmpty()) return;
        final int at = sec / 10 * 10;
        peek.setVisibility(View.VISIBLE);
        if (at == peekWant) return;
        peekWant = at;
        ui.removeCallbacks(fetchPeek); ui.postDelayed(fetchPeek, 150);
    }
    final Runnable fetchPeek = new Runnable() { public void run() {
        final int at = peekWant; if (at < 0 || at == peekAt) return;
        final String u = thumbUrl + "&t=" + at;
        new Thread(new Runnable() { public void run() {
            try {
                java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(u).openConnection();
                c.setConnectTimeout(5000); c.setReadTimeout(20000);
                if (c.getResponseCode() != 200) return;
                final android.graphics.Bitmap b = android.graphics.BitmapFactory.decodeStream(c.getInputStream());
                c.disconnect();
                if (b == null) return;
                ui.post(new Runnable() { public void run() { if (peekWant == at && dragging) { peekAt = at; peek.setImageBitmap(b); } } });
            } catch (Exception ignored) { }
        } }).start();
    } };
    void seekBy(double d) { jumpTo(position() + d); }
    /* go to any spot in the video: the file jumps there; a converted stream starts again from there */
    void jumpTo(double target) {
        target = Math.max(0, target);
        int ms = 0; try { ms = v.getDuration(); } catch (Exception ignored) { }
        double end = dur > 0 ? dur : (!isStream() && ms > 0 ? base + ms / 1000.0 : 0);
        if (end > 0) target = Math.min(target, end - 1);
        if (!isStream()) v.seekTo((int) ((target - base) * 1000));
        else { autoStart = v.isPlaying() || autoStart; restartAt(target); }
        showPad();
    }
    void toggle() {
        if (v.isPlaying()) { v.pause(); autoStart = false; } else { v.start(); autoStart = true; }
        showPad();
    }
    void showPad() {
        pad.setVisibility(View.VISIBLE); bottom.setVisibility(View.VISIBLE);
        playBtn.setText(v.isPlaying() ? "❚❚" : "▶");
        tickTime();
        ui.removeCallbacks(hide); if (!dragging) ui.postDelayed(hide, 3500);
    }
    void tickTime() {
        if (timeTxt == null) return;
        double p = position();
        if (dragging) return;
        int ms = 0; try { ms = v.getDuration(); } catch (Exception ignored) { }
        double end = dur > 0 ? dur : (!isStream() && ms > 0 ? base + ms / 1000.0 : 0);
        String s = clockOf(p);
        if (end > 0) { s += " / " + clockOf(end); if (bar.getMax() != (int) end) bar.setMax((int) end); }
        bar.setProgress((int) p);
        timeTxt.setText(s);
        playBtn.setText(v.isPlaying() ? "❚❚" : "▶");
    }
    static String clockOf(double sec) {
        int t = (int) sec, h = t / 3600, m = t / 60 % 60, s = t % 60;
        return h > 0 ? String.format(Locale.US, "%d:%02d:%02d", h, m, s) : String.format(Locale.US, "%d:%02d", m, s);
    }

    @Override public void onPrepared(MediaPlayer mp) {
        if (pendingMs > 0) { v.seekTo(pendingMs); pendingMs = 0; }
        if (autoStart) v.start(); else v.pause();
        showPad();
    }

    @Override public boolean onError(MediaPlayer mp, int what, int extra) {
        if (at + 1 < tries.length()) {
            Toast.makeText(this, at == 0 ? "Asking the server for a version this phone can play…" : "Trying a smaller converted version…", Toast.LENGTH_SHORT).show();
            load(at + 1);
            return true;
        }
        Toast.makeText(this, "This video won't play on this phone.", Toast.LENGTH_LONG).show();
        finish();
        return true;
    }

    /* "finished": only believe it near the end. Stopping well before means the stream gave out,
       so carry on another way from the same spot. */
    @Override public void onCompletion(MediaPlayer mp) {
        double p = position();
        if (dur > 0 && p < dur - 15) {
            if (at + 1 < tries.length()) {
                try { JSONObject t = tries.getJSONObject(at + 1); if (t.getString("url").contains("/hub/media/stream")) { t.put("url", t.getString("url").replaceAll("start=[0-9.]+", "start=" + String.format(Locale.US, "%.3f", p))); t.put("base", p); } else t.put("seek", p); } catch (Exception ignored) { }
                Toast.makeText(this, "The video stopped early. Trying another way from the same spot…", Toast.LENGTH_SHORT).show();
                load(at + 1);
                return;
            }
            Toast.makeText(this, "The video stopped early and won't go on. Press play in Watch to try again.", Toast.LENGTH_LONG).show();
            finish();
            return;
        }
        ended = true; finish();
    }

    double position() {
        int ms = 0;
        try { ms = v.getCurrentPosition(); } catch (Exception ignored) { }
        return base + (ms > 0 ? ms : pendingMs) / 1000.0;
    }

    void report(boolean last) {
        if (done) return;
        if (last) done = true;
        final Main m = Main.current;
        if (m == null || m.web == null) return;
        final String code = "typeof Watch !== \"undefined\" && Watch.nativeDone && Watch.nativeDone(" + position() + "," + (last && ended) + "," + JSONObject.quote(lib) + "," + JSONObject.quote(path) + "," + dur + ")";
        Main.pendingVideo = code; // run again when Sol Light is back in front, in case it was asleep
        m.runOnUiThread(new Runnable() { public void run() { if (m.web != null) m.web.evaluateJavascript(code, null); } });
    }

    /* the phone going to sleep (or another app): remember the spot, and come back paused there */
    @Override protected void onPause() {
        super.onPause();
        inFront = false; ui.removeCallbacks(clock); // nothing to tick while nobody's looking
        if (Main.current != null) Main.current.videoFront(false);
        if (isFinishing()) { report(true); return; }
        savedPos = position(); wasPlaying = v.isPlaying();
        v.pause();
        report(false);
    }
    @Override protected void onResume() {
        super.onResume();
        inFront = true; ui.removeCallbacks(clock); ui.post(clock);
        if (Main.current != null) Main.current.videoFront(true);
        if (savedPos < 0) return;
        double p = savedPos; savedPos = -1;
        autoStart = false;
        if (isStream()) restartAt(p);
        else { pendingMs = (int) ((p - base) * 1000); v.seekTo(pendingMs); }
        showPad();
    }
    /* a new chat message: a small bubble over the video that fades away after a few seconds */
    static void bubble(final String who, final String text) {
        final VideoActivity a = current;
        if (a == null) return;
        a.ui.post(new Runnable() { public void run() {
            if (a.bubbles == null || a.isFinishing()) return;
            final TextView t = new TextView(a);
            android.text.SpannableString sp = new android.text.SpannableString(who + "\n" + text);
            sp.setSpan(new android.text.style.StyleSpan(android.graphics.Typeface.BOLD), 0, who.length(), 0);
            t.setText(sp); t.setTextColor(Color.WHITE); t.setTextSize(15); t.setMaxLines(4);
            t.setEllipsize(android.text.TextUtils.TruncateAt.END);
            t.setMaxWidth((int) (a.getResources().getDisplayMetrics().widthPixels * 0.6));
            GradientDrawable g = new GradientDrawable(); g.setColor(0xCC000000); g.setCornerRadius(a.dp(14)); g.setStroke(a.dp(1), 0x44FFFFFF);
            t.setBackground(g); t.setPadding(a.dp(12), a.dp(8), a.dp(12), a.dp(8));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            lp.setMargins(0, 0, 0, a.dp(8));
            a.bubbles.addView(t, lp);
            while (a.bubbles.getChildCount() > 4) a.bubbles.removeViewAt(0);
            a.ui.postDelayed(new Runnable() { public void run() {
                t.animate().alpha(0f).setDuration(1200).withEndAction(new Runnable() { public void run() { a.bubbles.removeView(t); } }).start();
            } }, 9000);
        } });
    }
    @Override public void finish() { if (current == this){ current = null; inFront = false; } report(true); ui.removeCallbacksAndMessages(null); super.finish(); }
}
