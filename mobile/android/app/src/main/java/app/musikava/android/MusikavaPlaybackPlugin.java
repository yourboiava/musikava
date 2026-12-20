package app.musikava.android;

import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.AudioPlaybackConfiguration;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;

/**
 * The app's side of PlaybackService (web/src/native/media.ts): the player reports the track and its progress
 * through update(), and the buttons pressed outside the app come back as "action" events.
 */
@CapacitorPlugin(name = "MusikavaPlayback")
public class MusikavaPlaybackPlugin extends Plugin {

    private final Handler main = new Handler(Looper.getMainLooper());

    /** How long the other app has to be quiet before the music comes back (a video ending, the next one starting). */
    private static final long QUIET_MS = 1500;
    /** Past this, an interruption is forgotten: the person has moved on. */
    private static final long WATCH_MAX_MS = 30 * 60 * 1000;
    /** Set while watching for the end of another app's sound (see watchOtherAudio). */
    private Object otherAudio;
    private boolean heardOthers;
    private final Runnable othersQuiet = () -> {
        stopWatching();
        JSObject event = new JSObject();
        event.put("action", "otherAudioEnded");
        notifyListeners("action", event);
    };
    private final Runnable watchExpired = this::stopWatching;

    @Override
    public void load() {
        PlaybackService.listener = (action, position, value) -> {
            JSObject event = new JSObject();
            event.put("action", action);
            if (position >= 0) event.put("position", position);
            if (value != null) event.put("value", value);
            notifyListeners("action", event);
        };
        PlaybackService.browser = (request, parent) -> {
            JSObject event = new JSObject();
            event.put("request", request);
            event.put("parent", parent);
            notifyListeners("browse", event);
        };
        // Kept until the page listens (native/car.ts): the car may ask before the page has started.
        PlaybackService.car = (action, value) -> {
            JSObject event = new JSObject();
            event.put("action", action);
            if (value != null) event.put("value", value);
            notifyListeners("car", event, true);
        };
        // In the car or not (no video in the car): now, and at each change.
        CarLink.listener = (connected) -> {
            JSObject event = new JSObject();
            event.put("connected", connected);
            notifyListeners("carConnection", event, true);
        };
        CarLink.watch(getContext());
        main.post(PlaybackService::appReady);
    }

    @PluginMethod
    public void carConnection(PluginCall call) {
        JSObject answer = new JSObject();
        answer.put("connected", CarLink.connected());
        call.resolve(answer);
    }

    /** A line in the car's log from the page: what it did with what the car asked (Settings > Android Auto). */
    @PluginMethod
    public void carLog(PluginCall call) {
        String line = call.getString("line", "");
        if (line != null && !line.isEmpty()) PlaybackService.log("page: " + (line.length() > 300 ? line.substring(0, 300) : line));
        call.resolve();
    }

    /** Settings > Android Auto: whether the app can open itself from the car, and what happened lately. */
    @PluginMethod
    public void carInfo(PluginCall call) {
        JSObject info = new JSObject();
        info.put("background", PlaybackService.canStartInBackground(getContext()));
        info.put("battery", PlaybackService.unrestrictedBattery(getContext()));
        info.put("xiaomi", "xiaomi".equalsIgnoreCase(Build.MANUFACTURER));
        JSArray log = new JSArray();
        for (String line : PlaybackService.journal()) log.put(line);
        info.put("log", log);
        call.resolve(info);
    }

    /**
     * The system page for what Settings > Android Auto asks: "background" (opening from the car; on Xiaomi its
     * own permissions), "battery" (no battery limits).
     */
    @PluginMethod
    public void openCarSettings(PluginCall call) {
        Context context = getContext();
        String pkg = context.getPackageName();
        String which = call.getString("which", "background");
        boolean xiaomi = "xiaomi".equalsIgnoreCase(Build.MANUFACTURER);
        List<Intent> tries = new ArrayList<>();
        Intent appSettings = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + pkg));
        Intent miui = new Intent("miui.intent.action.APP_PERM_EDITOR").putExtra("extra_pkgname", pkg);
        if ("autostart".equals(which)) {
            // Xiaomi's autostart: without it MIUI and HyperOS keep Android Auto from reaching the app while it's closed.
            tries.add(
                new Intent().setComponent(
                    new android.content.ComponentName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity")
                )
            );
            tries.add(miui);
        } else if ("battery".equals(which)) {
            if (Build.VERSION.SDK_INT >= 23 && !PlaybackService.unrestrictedBattery(context)) {
                tries.add(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + pkg)));
            }
            if (Build.VERSION.SDK_INT >= 23) tries.add(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
        } else {
            if (xiaomi) tries.add(miui);
            if (Build.VERSION.SDK_INT >= 23) tries.add(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + pkg)));
        }
        tries.add(appSettings);
        for (Intent intent : tries) {
            try {
                context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                call.resolve();
                return;
            } catch (RuntimeException e) {
                // not on this phone: the next one
            }
        }
        call.reject("unavailable");
    }

    /** What a folder holds, for Android Auto (the answer to a "browse" event). */
    @PluginMethod
    public void browseResult(PluginCall call) {
        String request = call.getString("request");
        JSArray items = call.getArray("items");
        List<PlaybackService.Entry> entries = new ArrayList<>();
        if (items != null) {
            for (int i = 0; i < items.length(); i++) {
                JSONObject o = items.optJSONObject(i);
                if (o == null || o.optString("id").isEmpty()) continue;
                entries.add(
                    new PlaybackService.Entry(
                        o.optString("id"),
                        o.optString("title"),
                        o.optString("subtitle"),
                        o.optBoolean("browsable"),
                        o.optString("art")
                    )
                );
            }
        }
        if (request != null) main.post(() -> PlaybackService.deliver(request, entries));
        call.resolve();
    }

    /** Other devices of the account to keep up with (see PlaybackService.inStep). */
    @PluginMethod
    public void stayInStep(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        main.post(() -> {
            if (PlaybackService.inStep == on) return;
            PlaybackService.inStep = on;
            PlaybackService.refresh(getContext());
        });
        call.resolve();
    }

    /**
     * Following another device out of view (server, token and this device's id: on), or back in view (none: off).
     * On, the playback service follows it from the server itself, the page being frozen on a locked phone (SyncWatch).
     */
    @PluginMethod
    public void follow(PluginCall call) {
        String server = call.getString("server");
        String token = call.getString("token");
        String device = call.getString("device");
        if (server == null || server.isEmpty() || token == null || token.isEmpty() || device == null) {
            SyncWatch.stop();
        } else {
            SyncWatch.start(server, token, (w) -> main.post(() -> PlaybackService.followed(getContext(), w, server, device)));
        }
        call.resolve();
    }

    /** A video playing in the page or not: with one, leaving the app shows it in a small window (MainActivity). */
    @PluginMethod
    public void setVideo(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        main.post(() -> {
            if (getActivity() instanceof MainActivity) ((MainActivity) getActivity()).videoChanged(on);
        });
        call.resolve();
    }

    @PluginMethod
    public void update(PluginCall call) {
        String title = call.getString("title");
        String artist = call.getString("artist");
        String album = call.getString("album");
        String artwork = call.getString("artwork");
        Boolean playing = call.getBoolean("playing");
        Double position = call.getDouble("position");
        Double duration = call.getDouble("duration");
        // The car's buttons and lyrics (absent: unchanged). "favorite" present but null: the track can't be one.
        boolean hasFavorite = call.getData().has("favorite");
        Boolean favorite = call.getBoolean("favorite");
        Boolean shuffle = call.getBoolean("shuffle");
        String repeat = call.getString("repeat");
        Boolean lyrics = call.getBoolean("lyrics");
        String line = call.getString("line");
        main.post(() -> {
            PlaybackService.NowPlaying state = PlaybackService.state;
            long now = SystemClock.elapsedRealtime();
            if (position != null) {
                state.positionMs = Math.max(0, Math.round(position * 1000));
            } else {
                state.positionMs = state.currentPositionMs();
            }
            state.positionAt = now;
            if (title != null) state.title = title;
            if (artist != null) state.artist = artist;
            if (album != null) state.album = album;
            if (artwork != null) state.artwork = artwork;
            if (playing != null) state.playing = playing;
            if (duration != null) state.durationMs = Math.max(0, Math.round(duration * 1000));
            else if (title != null) state.durationMs = 0; // a new track, not loaded yet
            if (hasFavorite || shuffle != null || repeat != null || lyrics != null) state.extras = true;
            if (hasFavorite) state.favorite = favorite;
            if (shuffle != null) state.shuffle = shuffle;
            if (repeat != null) state.repeat = repeat;
            if (lyrics != null) state.lyrics = lyrics;
            if (line != null) state.line = line;
            PlaybackService.refresh(getContext());
        });
        call.resolve();
    }

    /**
     * Another app took the sound (Instagram or Facebook playing a video with sound: the web view's player gives up
     * the audio for good and never takes it back). With on, this watches the phone's playback: once something else
     * played and then went quiet for a moment, an "otherAudioEnded" action tells the player it can go on. Off (or
     * once told) it stops watching. Android 8 and later; on older phones it does nothing.
     *
     * Apps only see the players actually playing, and from Android 14 a muted one doesn't count: a video left on
     * without sound lets the music come back, on older versions only once it stops.
     */
    @PluginMethod
    public void watchOtherAudio(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        main.post(() -> {
            if (on) startWatching();
            else stopWatching();
        });
        call.resolve();
    }

    private void startWatching() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || otherAudio != null) return;
        AudioManager audio = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (audio == null) return;
        heardOthers = false;
        AudioManager.AudioPlaybackCallback callback = new AudioManager.AudioPlaybackCallback() {
            @Override
            public void onPlaybackConfigChanged(List<AudioPlaybackConfiguration> configs) {
                othersChanged(configs);
            }
        };
        otherAudio = callback;
        audio.registerAudioPlaybackCallback(callback, main);
        main.postDelayed(watchExpired, WATCH_MAX_MS);
        othersChanged(audio.getActivePlaybackConfigurations());
    }

    private void stopWatching() {
        main.removeCallbacks(othersQuiet);
        main.removeCallbacks(watchExpired);
        if (otherAudio == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        AudioManager audio = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (audio != null) audio.unregisterAudioPlaybackCallback((AudioManager.AudioPlaybackCallback) otherAudio);
        otherAudio = null;
    }

    private void othersChanged(List<AudioPlaybackConfiguration> configs) {
        if (otherAudio == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        boolean playing = false;
        for (AudioPlaybackConfiguration config : configs) {
            if (takesThePlace(config.getAudioAttributes().getUsage())) {
                playing = true;
                break;
            }
        }
        main.removeCallbacks(othersQuiet);
        if (playing) heardOthers = true;
        else if (heardOthers) main.postDelayed(othersQuiet, QUIET_MS);
    }

    /** Sounds that play over music rather than instead of it (a notification, a key's click) don't count. */
    private static boolean takesThePlace(int usage) {
        return usage != AudioAttributes.USAGE_NOTIFICATION
            && usage != AudioAttributes.USAGE_NOTIFICATION_EVENT
            && usage != AudioAttributes.USAGE_ASSISTANCE_SONIFICATION;
    }

    @Override
    protected void handleOnDestroy() {
        stopWatching();
        PlaybackService.listener = null;
        PlaybackService.browser = null;
        PlaybackService.car = null;
        CarLink.listener = null;
        CarLink.unwatch();
        PlaybackService.shutdown(getContext());
    }
}
