package app.sollight;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/* After the phone restarts, start listening again (only if keys were kept on this device). */
public class Boot extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        if (!Intent.ACTION_BOOT_COMPLETED.equals(i.getAction()) && !"android.intent.action.MY_PACKAGE_REPLACED".equals(i.getAction())) return;
        String cfg = Watcher.prefs(c).getString("cfg", null);
        if (cfg != null && Watcher.prefs(c).getBoolean("on", false)) Watcher.start(c, cfg, true);
    }
}
