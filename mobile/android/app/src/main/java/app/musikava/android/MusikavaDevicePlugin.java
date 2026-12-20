package app.musikava.android;

import android.app.Activity;
import android.app.UiModeManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * What kind of device the app runs on (web/src/native/android.ts): the same APK serves phones and Android TV. And the
 * cinema view's full screen, which the web view can't keep on its own.
 */
@CapacitorPlugin(name = "MusikavaDevice")
public class MusikavaDevicePlugin extends Plugin {

    /**
     * The launcher entries, one per ready-made accent (AndroidManifest.xml, activity-alias ".Launcher<Id>"): one is on
     * at a time, so the launcher shows the icon in that colour. Same ids as ACCENTS in web/src/stores/appearance.ts, plus "rainbow" (the default accent).
     */
    static final String[] ICONS = { "rainbow", "red", "volt", "mint", "aqua", "sky", "violet", "pink", "coral", "amber" };
    private static final String PREFS = "musikava_icon";
    private static final String WANTED = "wanted";

    /**
     * The certificate an https:// server shows ("fingerprint", SHA-256) and whether the app accepts it already
     * ("trusted"): a Musikava desktop app's own certificate is accepted once the person confirms it (trust).
     */
    @PluginMethod
    public void certificate(PluginCall call) {
        String url = call.getString("url", "");
        new Thread(
            () -> {
                try {
                    String[] seen = Pins.inspect(url);
                    JSObject r = new JSObject();
                    r.put("fingerprint", seen[0]);
                    r.put("trusted", Boolean.parseBoolean(seen[1]));
                    call.resolve(r);
                } catch (Exception e) {
                    call.reject("No certificate from " + url + " (" + e.getClass().getSimpleName() + ")");
                }
            },
            "musikava-certificate"
        ).start();
    }

    /** Accepts the certificate with this fingerprint from now on (see Pins). */
    @PluginMethod
    public void trust(PluginCall call) {
        try {
            Pins.add(getContext(), call.getString("fingerprint", ""));
            call.resolve();
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
        }
    }

    /** The icon to show: switched when the app goes to the background, as the launcher redraws (and may close menus). */
    @PluginMethod
    public void setIcon(PluginCall call) {
        String id = call.getString("id", "rainbow");
        if (!java.util.Arrays.asList(ICONS).contains(id)) {
            call.reject("unknown icon");
            return;
        }
        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(WANTED, id).apply();
        call.resolve();
    }

    @Override
    protected void handleOnStop() {
        super.handleOnStop();
        applyIcon(getContext());
    }

    /** Turns on the launcher entry of the icon asked for and off the others; nothing when it is already so. */
    static void applyIcon(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String wanted = prefs.getString(WANTED, null);
        if (wanted == null) return;
        PackageManager pm = context.getPackageManager();
        try {
            // The new entry first: never a moment with no icon at all.
            set(pm, context, wanted, PackageManager.COMPONENT_ENABLED_STATE_ENABLED);
            for (String id : ICONS) if (!id.equals(wanted)) set(pm, context, id, PackageManager.COMPONENT_ENABLED_STATE_DISABLED);
        } catch (IllegalArgumentException missing) {
            // An APK without these entries: the icon stays as it is.
        }
    }

    private static void set(PackageManager pm, Context context, String id, int state) {
        ComponentName alias = new ComponentName(context, "app.musikava.android.Launcher" + Character.toUpperCase(id.charAt(0)) + id.substring(1));
        if (pm.getComponentEnabledSetting(alias) != state) pm.setComponentEnabledSetting(alias, state, PackageManager.DONT_KILL_APP);
    }

    @PluginMethod
    public void info(PluginCall call) {
        Context context = getContext();
        UiModeManager uiMode = (UiModeManager) context.getSystemService(Context.UI_MODE_SERVICE);
        boolean tv =
            (uiMode != null && uiMode.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION) ||
            context.getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK);
        JSObject result = new JSObject();
        result.put("tv", tv);
        call.resolve(result);
    }

    /**
     * On: the status and navigation bars hide (a swipe from an edge shows them for a moment) and, for a landscape clip,
     * the screen turns sideways even with auto-rotate off. Off: the bars come back and the rotation follows the phone's
     * setting again. The page pads itself for the bars (env(safe-area-inset-*)), so hiding them gives it the room.
     */
    @PluginMethod
    public void fullscreen(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        boolean landscape = Boolean.TRUE.equals(call.getBoolean("landscape", false));
        getBridge().executeOnMainThread(() -> {
            Activity activity = getActivity();
            WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(activity.getWindow(), activity.getWindow().getDecorView());
            if (on) {
                bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                bars.hide(WindowInsetsCompat.Type.systemBars());
            } else {
                bars.show(WindowInsetsCompat.Type.systemBars());
            }
            activity.setRequestedOrientation(
                on && landscape ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            );
            call.resolve();
        });
    }
}
