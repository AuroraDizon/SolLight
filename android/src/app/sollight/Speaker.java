package app.sollight;

import android.content.Context;
import android.media.AudioAttributes;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Locale;

/* Reads ebooks out loud with the phone's own text-to-speech. The app hands over a chapter's worth of
   sentences at once, so it keeps reading with the screen off, and says which sentence it's on so the
   page can follow along. */
public class Speaker {
    static TextToSpeech tts;
    static volatile boolean ready = false;
    static String pending = null; // a speak() that came before the engine was ready
    static int last = -1, gen = 0;

    static void init(Context c) {
        if (tts != null) return;
        tts = new TextToSpeech(c.getApplicationContext(), new TextToSpeech.OnInitListener() {
            public void onInit(int status) {
                ready = status == TextToSpeech.SUCCESS;
                if (!ready) { js("error", -1, 0); return; }
                tts.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build());
                tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    public void onStart(String id) { int[] g = parse(id); if (g != null) js("start", g[1], g[0]); }
                    public void onDone(String id) { int[] g = parse(id); if (g != null && g[1] == last) js("end", g[1], g[0]); }
                    public void onError(String id) { int[] g = parse(id); if (g != null) js("error", g[1], g[0]); }
                });
                if (pending != null) { String p = pending; pending = null; speak(c, p); }
            }
        });
    }
    static int[] parse(String id) { try { String[] p = id.split(":"); return new int[]{Integer.parseInt(p[0]), Integer.parseInt(p[1])}; } catch (Exception e) { return null; } }

    static void js(String what, int i, int g) {
        final Main m = Main.current; if (m == null || m.web == null) return;
        final String code = "typeof Speak !== \"undefined\" && Speak._native(" + JSONObject.quote(what) + "," + i + "," + g + ")";
        m.runOnUiThread(new Runnable() { public void run() { if (m.web != null) m.web.evaluateJavascript(code, null); } });
    }

    /* json: {gen, chunks:[...], first, rate, voice} */
    static void speak(Context c, String json) {
        init(c);
        if (!ready) { pending = json; return; }
        try {
            JSONObject o = new JSONObject(json);
            JSONArray ch = o.getJSONArray("chunks");
            gen = o.optInt("gen", 0);
            tts.stop();
            tts.setSpeechRate((float) o.optDouble("rate", 1.0));
            String vn = o.optString("voice", "");
            Voice pick = null;
            if (vn.length() > 0 && tts.getVoices() != null) for (Voice v : tts.getVoices()) if (v.getName().equals(vn)) { pick = v; break; }
            if (pick == null) pick = best(); // nothing chosen (or that voice is gone): the most natural-sounding one
            if (pick != null) tts.setVoice(pick);
            int first = o.optInt("first", 0);
            last = ch.length() - 1;
            for (int i = first; i < ch.length(); i++) {
                Bundle b = new Bundle();
                tts.speak(ch.getString(i), TextToSpeech.QUEUE_ADD, b, gen + ":" + i);
            }
            if (first > last) js("end", last, gen);
        } catch (Exception e) { js("error", -1, gen); }
    }
    /* the best-sounding installed voice in the phone's language: natural (online) ones first, then by quality */
    static Voice best() {
        try {
            if (tts.getVoices() == null) return null;
            String lang = Locale.getDefault().getLanguage(), country = Locale.getDefault().getCountry();
            Voice top = null; int topScore = -1;
            for (Voice v : tts.getVoices()) {
                if (!v.getLocale().getLanguage().equals(lang)) continue;
                if (v.getFeatures() != null && v.getFeatures().contains("notInstalled")) continue;
                int sc = v.getQuality() + (v.isNetworkConnectionRequired() ? 1000 : 0) + (v.getLocale().getCountry().equals(country) ? 50 : 0);
                if (sc > topScore) { topScore = sc; top = v; }
            }
            return top;
        } catch (Exception e) { return null; }
    }
    static void stop() { pending = null; if (tts != null) tts.stop(); }

    static String voices(Context c) {
        init(c);
        JSONArray a = new JSONArray();
        try {
            if (ready && tts.getVoices() != null) {
                String lang = Locale.getDefault().getLanguage();
                for (Voice v : tts.getVoices()) {
                    if (v.isNetworkConnectionRequired() && v.getFeatures() != null && v.getFeatures().contains("notInstalled")) continue;
                    if (!v.getLocale().getLanguage().equals(lang)) continue;
                    JSONObject o = new JSONObject();
                    o.put("name", v.getName()); o.put("lang", v.getLocale().toLanguageTag());
                    o.put("q", v.getQuality()); o.put("net", v.isNetworkConnectionRequired());
                    a.put(o);
                }
            }
        } catch (Exception ignored) { }
        return a.toString();
    }
}
