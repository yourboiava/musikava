package app.musikava.android;

import android.content.ContentResolver;
import android.content.Context;
import android.content.UriPermission;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Base64;
import android.util.Log;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The music itself, played by Android rather than by the page (web/src/lib/audio.ts drives it through MusikavaAudioPlugin,
 * as the iPhone's MusikavaAudio.swift): it starts and goes on whatever the page is doing, on screen or not, with the
 * phone locked or opened by the car, and it holds Android's audio focus like any music app (a call or another app
 * pauses it, a navigation prompt lowers it). The page keeps the queue and says what to play; this plays one URL at a
 * time and tells the page where it is.
 *
 * What it plays: YouTube's stream (with the page's User-Agent), a Musikava server's stream (straight, also when the page
 * reaches it through Capacitor's interceptor), or a file of the downloads' folder (/_musikava_media/..., the same
 * address the page uses, only under a folder the app was given). Everything here runs on the main thread.
 */
final class NativeAudio {

    interface Events {
        void emit(String event, JSONObject data);
    }

    private static final String TAG = "MusikavaAudio";
    private static final String PROXY = "/_capacitor_http_interceptor_?u=";
    private static final String MEDIA = "/_musikava_media/";
    private static final long TICK_MS = 500;
    /** Another app's short sound (a navigation prompt) over the music: this much of the volume. */
    private static final float DUCKED = 0.2f;

    static Events events;
    private static NativeAudio instance;

    private final Context app;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final AudioManager audio;
    private final AudioAttributes attributes = new AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
        .build();
    private MediaPlayer player;
    /** Counts the players made: a late callback of one already let go is ignored. */
    private int generation;
    private boolean prepared;
    /** The page wants it playing (play() since the last pause() or load). */
    private boolean wanted;
    private double pendingSeek = -1;
    private int bufferedPercent;
    private boolean local;
    private float volume = 1f;
    private boolean muted;
    private boolean hasFocus;
    private boolean ducked;
    /** Paused for a moment by another app (a call, a voice message): it goes on when that app is done. */
    private boolean resumeOnFocus;
    private Object focusRequest;
    private final AudioManager.OnAudioFocusChangeListener focusListener = this::focusChanged;
    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            if (player == null || !prepared) return;
            emitTime();
            if (player.isPlaying()) main.postDelayed(this, TICK_MS);
        }
    };

    private NativeAudio(Context context) {
        app = context.getApplicationContext();
        audio = (AudioManager) app.getSystemService(Context.AUDIO_SERVICE);
    }

    static NativeAudio get(Context context) {
        if (instance == null) instance = new NativeAudio(context);
        return instance;
    }

    /** The page is gone (the app closed): the music stops with it, as before. */
    static void shutdown() {
        NativeAudio a = instance;
        if (a == null) return;
        a.main.post(() -> {
            a.letGo();
            a.dropFocus();
        });
    }

    /** A command from the page: load, play, pause, seek, volume, muted. */
    void command(JSONObject m) {
        main.post(() -> {
            String cmd = m.optString("cmd", "");
            switch (cmd) {
                case "load":
                    load(m.optString("url", ""), m.optJSONObject("headers"));
                    break;
                case "play":
                    play();
                    break;
                case "pause":
                    pause();
                    break;
                case "seek":
                    seek(m.optDouble("to", 0));
                    break;
                case "volume":
                    volume = (float) Math.max(0, Math.min(1, m.optDouble("value", 1)));
                    applyVolume();
                    break;
                case "muted":
                    muted = m.optBoolean("value", false);
                    applyVolume();
                    break;
                default:
                    break;
            }
        });
    }

    private void load(String url, JSONObject headers) {
        letGo();
        wanted = false;
        pendingSeek = -1;
        bufferedPercent = 0;
        if (url.isEmpty()) return;
        Uri uri = resolve(url);
        if (uri == null) {
            emit("error", data("message", "Not something this player can open"));
            return;
        }
        local = !"http".equals(uri.getScheme()) && !"https".equals(uri.getScheme());
        int mine = ++generation;
        MediaPlayer p = new MediaPlayer();
        player = p;
        p.setAudioAttributes(attributes);
        p.setWakeMode(app, PowerManager.PARTIAL_WAKE_LOCK);
        p.setOnPreparedListener((mp) -> {
            if (mine != generation) return;
            prepared = true;
            applyVolume();
            if (pendingSeek >= 0) seekNow(pendingSeek);
            // A length only when Android knows it (a live or odd stream: none, and the page goes by the track's).
            double length = durationOf(mp);
            emit("ready", length > 0 ? data("duration", length) : new JSONObject());
            if (wanted) start();
        });
        p.setOnCompletionListener((mp) -> {
            if (mine != generation) return;
            wanted = false;
            main.removeCallbacks(tick);
            emitTime();
            emit("ended", new JSONObject());
        });
        p.setOnErrorListener((mp, what, extra) -> {
            if (mine != generation) return true;
            Log.w(TAG, "playback failed: " + what + "/" + extra);
            letGo();
            emit("error", data("message", "Android couldn't play it (" + what + "/" + extra + ")"));
            return true;
        });
        p.setOnBufferingUpdateListener((mp, percent) -> {
            if (mine == generation) bufferedPercent = percent;
        });
        p.setOnSeekCompleteListener((mp) -> {
            if (mine != generation) return;
            JSONObject d = data("position", mp.getCurrentPosition() / 1000.0);
            emit("seeked", d);
        });
        try {
            if (local) p.setDataSource(app, uri);
            else p.setDataSource(app, uri, headersOf(headers));
            p.prepareAsync();
        } catch (Exception e) {
            Log.w(TAG, "could not open " + uri.getScheme(), e);
            letGo();
            emit("error", data("message", "Couldn't open the stream: " + e.getMessage()));
        }
    }

    private void play() {
        wanted = true;
        resumeOnFocus = false;
        if (prepared) start();
    }

    private void start() {
        if (player == null || !prepared) return;
        if (!takeFocus()) {
            // Android said no (a call going on): it stays paused, as the page shows.
            wanted = false;
            emit("pause", new JSONObject());
            return;
        }
        player.start();
        emit("playing", new JSONObject());
        main.removeCallbacks(tick);
        main.post(tick);
    }

    private void pause() {
        wanted = false;
        resumeOnFocus = false;
        if (player != null && prepared && player.isPlaying()) player.pause();
        main.removeCallbacks(tick);
        if (prepared) emitTime();
    }

    private void seek(double to) {
        if (player != null && prepared) seekNow(to);
        else pendingSeek = to;
    }

    private void seekNow(double to) {
        pendingSeek = -1;
        long ms = Math.max(0, (long) (to * 1000));
        if (Build.VERSION.SDK_INT >= 26) player.seekTo(ms, MediaPlayer.SEEK_CLOSEST);
        else player.seekTo((int) ms);
    }

    private void letGo() {
        main.removeCallbacks(tick);
        generation++;
        prepared = false;
        if (player == null) return;
        try {
            player.reset();
            player.release();
        } catch (RuntimeException ignored) {
            // already gone
        }
        player = null;
    }

    private void applyVolume() {
        if (player == null) return;
        float v = muted ? 0f : volume * (ducked ? DUCKED : 1f);
        try {
            player.setVolume(v, v);
        } catch (RuntimeException ignored) {
            // not ready yet: set again once prepared
        }
    }

    // Android's audio focus: one music app at a time.

    private boolean takeFocus() {
        if (hasFocus) return true;
        int answer;
        if (Build.VERSION.SDK_INT >= 26) {
            if (focusRequest == null) {
                focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                    .setAudioAttributes(attributes)
                    .setOnAudioFocusChangeListener(focusListener, main)
                    .build();
            }
            answer = audio.requestAudioFocus((AudioFocusRequest) focusRequest);
        } else {
            answer = audio.requestAudioFocus(focusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
        }
        hasFocus = answer == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        return hasFocus;
    }

    private void dropFocus() {
        if (!hasFocus) return;
        hasFocus = false;
        if (Build.VERSION.SDK_INT >= 26 && focusRequest != null) audio.abandonAudioFocusRequest((AudioFocusRequest) focusRequest);
        else audio.abandonAudioFocus(focusListener);
    }

    private void focusChanged(int change) {
        switch (change) {
            case AudioManager.AUDIOFOCUS_GAIN:
                hasFocus = true;
                if (ducked) {
                    ducked = false;
                    applyVolume();
                }
                if (resumeOnFocus && player != null && prepared && !player.isPlaying()) {
                    resumeOnFocus = false;
                    wanted = true;
                    start();
                }
                break;
            case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK:
                ducked = true;
                applyVolume();
                break;
            case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT:
            case AudioManager.AUDIOFOCUS_LOSS:
                boolean playing = player != null && prepared && player.isPlaying();
                // For a moment (a call): back when it's over. For good (another music app): the page's watch for
                // that app going quiet takes it from here (MusikavaPlaybackPlugin.watchOtherAudio).
                resumeOnFocus = playing && change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT;
                if (change == AudioManager.AUDIOFOCUS_LOSS) hasFocus = false;
                if (playing) {
                    player.pause();
                    wanted = false;
                    main.removeCallbacks(tick);
                    emit("pause", new JSONObject());
                }
                break;
            default:
                break;
        }
    }

    // Where a URL of the page leads.

    /** The address the page gave, as Android can open it: null for anything else. */
    private Uri resolve(String url) {
        String u = url;
        int proxied = u.indexOf(PROXY);
        if (proxied >= 0) u = Uri.decode(u.substring(proxied + PROXY.length()));
        int media = u.indexOf(MEDIA);
        if (media >= 0 && (u.startsWith(MEDIA) || u.startsWith("https://localhost/") || u.startsWith("http://localhost/"))) {
            String rest = u.substring(media + MEDIA.length());
            int slash = rest.indexOf('/');
            String encoded = slash < 0 ? rest : rest.substring(0, slash);
            try {
                Uri file = Uri.parse(new String(Base64.decode(encoded, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING), StandardCharsets.UTF_8));
                return allowed(file) ? file : null;
            } catch (IllegalArgumentException e) {
                return null;
            }
        }
        if (u.startsWith("http://") || u.startsWith("https://")) return Uri.parse(u);
        return null;
    }

    /** Only documents under a folder picked for the app (a persisted permission), as MediaWebViewClient serves them. */
    private boolean allowed(Uri file) {
        if (!ContentResolver.SCHEME_CONTENT.equals(file.getScheme())) return false;
        String doc = file.toString();
        for (UriPermission p : app.getContentResolver().getPersistedUriPermissions()) {
            if (p.isReadPermission() && doc.startsWith(p.getUri().toString() + "/document/")) return true;
        }
        return false;
    }

    private static Map<String, String> headersOf(JSONObject headers) {
        Map<String, String> out = new HashMap<>();
        if (headers == null) return out;
        Iterator<String> keys = headers.keys();
        while (keys.hasNext()) {
            String k = keys.next();
            String v = headers.optString(k, "");
            if (!v.isEmpty()) out.put(k, v);
        }
        return out;
    }

    // What the page hears.

    private void emitTime() {
        if (player == null || !prepared) return;
        double duration = durationOf(player);
        double position = player.getCurrentPosition() / 1000.0;
        double buffered = local ? duration : duration * bufferedPercent / 100.0;
        JSONObject d = new JSONObject();
        try {
            d.put("position", position);
            if (duration > 0) d.put("duration", duration);
            d.put("buffered", Math.max(buffered, position));
        } catch (JSONException ignored) {
            // numbers always fit
        }
        emit("time", d);
    }

    private static double durationOf(MediaPlayer mp) {
        int ms = mp.getDuration();
        return ms > 0 ? ms / 1000.0 : 0;
    }

    private static JSONObject data(String key, Object value) {
        JSONObject d = new JSONObject();
        try {
            d.put(key, value);
        } catch (JSONException ignored) {
            // a plain key and value
        }
        return d;
    }

    private void emit(String event, JSONObject data) {
        Events e = events;
        if (e != null) e.emit(event, data);
    }
}
