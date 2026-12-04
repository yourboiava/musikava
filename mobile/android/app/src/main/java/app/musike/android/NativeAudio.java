package app.musike.android;

import android.content.ContentResolver;
import android.content.Context;
import android.content.UriPermission;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.util.Log;
import androidx.annotation.OptIn;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The music itself, played by Android rather than by the page (web/src/lib/audio.ts drives it through MusikeAudioPlugin,
 * as the iPhone's MusikeAudio.swift): it starts and goes on whatever the page is doing, on screen or not, with the
 * phone locked or opened by the car, and it holds Android's audio focus like any music app (a call or another app
 * pauses it, a navigation prompt lowers it). The page keeps the queue and says what to play; this plays one URL at a
 * time and tells the page where it is.
 *
 * What it plays: YouTube's stream (with the page's User-Agent), a Musike server's stream (straight, also when the page
 * reaches it through Capacitor's interceptor), or a file of the downloads' folder (/_musike_media/..., the same
 * address the page uses, only under a folder the app was given). Everything here runs on the main thread.
 *
 * Played by Media3's ExoPlayer: it starts as soon as it has under a second of music. Android's MediaPlayer, used
 * before, waited for five seconds of it (fifteen after a pause for data), which a stream arriving at its own pace
 * (YouTube's, through the server) made a long wait for every new song.
 */
@OptIn(markerClass = UnstableApi.class)
final class NativeAudio {

    interface Events {
        void emit(String event, JSONObject data);
    }

    private static final String TAG = "MusikeAudio";
    private static final String PROXY = "/_capacitor_http_interceptor_?u=";
    private static final String MEDIA = "/_musike_media/";
    private static final long TICK_MS = 500;
    /** Another app's short sound (a navigation prompt) over the music: this much of the volume. */
    private static final float DUCKED = 0.2f;
    /** Music it starts with, and starts again with after running out (ms): short, as a browser does. */
    private static final int START_MS = 700;
    private static final int RESTART_MS = 2000;
    /** How much it keeps ahead (ms). */
    private static final int AHEAD_MIN_MS = 15_000;
    private static final int AHEAD_MAX_MS = 60_000;

    static Events events;
    private static NativeAudio instance;

    private final Context app;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final AudioManager audio;
    private final android.media.AudioAttributes attributes = new android.media.AudioAttributes.Builder()
        .setUsage(android.media.AudioAttributes.USAGE_MEDIA)
        .setContentType(android.media.AudioAttributes.CONTENT_TYPE_MUSIC)
        .build();
    /** The page's User-Agent and any other header a stream needs, set for each load. */
    private final DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
        .setAllowCrossProtocolRedirects(true)
        .setConnectTimeoutMs(15_000)
        .setReadTimeoutMs(20_000);
    /** Made once, used for every track. */
    private ExoPlayer player;
    /** Counts the loads: a late event of a track already let go (its media id is an older count) is ignored. */
    private int generation;
    /** The track loaded has something to play (it said "ready" to the page). */
    private boolean prepared;
    /** The page wants it playing (play() since the last pause() or load). */
    private boolean wanted;
    private double pendingSeek = -1;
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
            if (player.getPlayWhenReady()) main.postDelayed(this, TICK_MS);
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
            if (a.player != null) {
                a.player.release();
                a.player = null;
            }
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

    private ExoPlayer player() {
        if (player != null) return player;
        DefaultLoadControl buffering = new DefaultLoadControl.Builder()
            .setBufferDurationsMs(AHEAD_MIN_MS, AHEAD_MAX_MS, START_MS, RESTART_MS)
            .build();
        player = new ExoPlayer.Builder(app)
            .setLoadControl(buffering)
            .setMediaSourceFactory(new DefaultMediaSourceFactory(new DefaultDataSource.Factory(app, http)))
            // Audio focus stays ours (focusChanged): the page has to hear about every pause.
            .setAudioAttributes(new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), false)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build();
        player.addListener(new Player.Listener() {
            @Override
            public void onPlaybackStateChanged(int state) {
                if (!current()) return;
                if (state == Player.STATE_READY && !prepared) ready();
                else if (state == Player.STATE_ENDED) ended();
            }

            @Override
            public void onPlayerError(PlaybackException error) {
                if (!current()) return;
                Log.w(TAG, "playback failed: " + error.getErrorCodeName(), error);
                letGo();
                emit("error", data("message", "Android couldn't play it (" + error.getErrorCodeName() + ")"));
            }
        });
        return player;
    }

    /** The events are about the track loaded last. */
    private boolean current() {
        MediaItem item = player == null ? null : player.getCurrentMediaItem();
        return item != null && String.valueOf(generation).equals(item.mediaId);
    }

    private void ready() {
        prepared = true;
        applyVolume();
        if (pendingSeek >= 0) seekNow(pendingSeek, false);
        // A length only when it's known (a live or odd stream: none, and the page goes by the track's).
        double length = durationOf(player);
        emit("ready", length > 0 ? data("duration", length) : new JSONObject());
        if (wanted) start();
    }

    private void ended() {
        wanted = false;
        player.setPlayWhenReady(false);
        main.removeCallbacks(tick);
        emitTime();
        emit("ended", new JSONObject());
    }

    private void load(String url, JSONObject headers) {
        letGo();
        wanted = false;
        pendingSeek = -1;
        if (url.isEmpty()) return;
        Uri uri = resolve(url);
        if (uri == null) {
            emit("error", data("message", "Not something this player can open"));
            return;
        }
        local = !"http".equals(uri.getScheme()) && !"https".equals(uri.getScheme());
        Map<String, String> asked = headersOf(headers);
        String agent = asked.remove("User-Agent");
        http.setUserAgent(agent);
        http.setDefaultRequestProperties(asked);
        int mine = ++generation;
        try {
            ExoPlayer p = player();
            p.setPlayWhenReady(false);
            p.setMediaItem(new MediaItem.Builder().setUri(uri).setMediaId(String.valueOf(mine)).build());
            p.prepare();
        } catch (RuntimeException e) {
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
        player.setPlayWhenReady(true);
        emit("playing", new JSONObject());
        main.removeCallbacks(tick);
        main.post(tick);
    }

    private void pause() {
        wanted = false;
        resumeOnFocus = false;
        if (player != null && player.getPlayWhenReady()) player.setPlayWhenReady(false);
        main.removeCallbacks(tick);
        if (prepared) emitTime();
    }

    /** Before it's ready too: it then starts fetching from there (a track picked up where it was left). */
    private void seek(double to) {
        if (player != null && current()) seekNow(to, prepared);
        else pendingSeek = to;
    }

    /** ExoPlayer is at the new place at once (it fetches from there meanwhile): the page hears so right away. */
    private void seekNow(double to, boolean say) {
        pendingSeek = -1;
        player.seekTo(Math.max(0, (long) (to * 1000)));
        if (say) emit("seeked", data("position", player.getCurrentPosition() / 1000.0));
    }

    /** Stops the track loaded (the player itself is kept for the next one). */
    private void letGo() {
        main.removeCallbacks(tick);
        generation++;
        prepared = false;
        if (player == null) return;
        try {
            player.stop();
            player.clearMediaItems();
        } catch (RuntimeException ignored) {
            // already stopped
        }
    }

    private void applyVolume() {
        if (player == null) return;
        player.setVolume(muted ? 0f : volume * (ducked ? DUCKED : 1f));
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
                if (resumeOnFocus && player != null && prepared && !player.getPlayWhenReady()) {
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
                boolean playing = player != null && prepared && player.getPlayWhenReady();
                // For a moment (a call): back when it's over. For good (another music app): the page's watch for
                // that app going quiet takes it from here (MusikePlaybackPlugin.watchOtherAudio).
                resumeOnFocus = playing && change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT;
                if (change == AudioManager.AUDIOFOCUS_LOSS) hasFocus = false;
                if (playing) {
                    player.setPlayWhenReady(false);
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
        double buffered = local ? duration : player.getBufferedPosition() / 1000.0;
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

    private static double durationOf(ExoPlayer p) {
        long ms = p.getDuration();
        return ms != C.TIME_UNSET && ms > 0 ? ms / 1000.0 : 0;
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
