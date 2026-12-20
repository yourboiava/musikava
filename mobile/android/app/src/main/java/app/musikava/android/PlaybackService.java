package app.musikava.android;

import android.annotation.SuppressLint;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.drawable.Icon;
import android.media.AudioManager;
import android.media.MediaDescription;
import android.media.MediaMetadata;
import android.media.browse.MediaBrowser.MediaItem;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.Process;
import android.os.SystemClock;
import android.provider.Settings;
import android.service.media.MediaBrowserService;
import android.util.Log;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayDeque;
import java.util.Date;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Keeps Musikava alive while music plays and connects it to the system: the media notification, the lock screen,
 * headphone and Bluetooth buttons, and pausing when headphones are unplugged. The music itself plays in the
 * WebView; this service only mirrors what the app reports (see MusikavaPlaybackPlugin) and relays the buttons back.
 * Everything here runs on the main thread.
 *
 * It is also what Android Auto connects to (a media browser): the car lists the queue, favorites, playlists and
 * recent items, which the app provides (web/src/native/car.ts), and plays what is picked there.
 */
// A media-session notification doesn't need the notification permission (Android 13+ exempts it).
@SuppressLint("NotificationPermission")
public class PlaybackService extends MediaBrowserService {

    private static final String TAG = "MusikavaPlayback";
    private static final String CHANNEL = "playback";
    private static final int NOTIFICATION_ID = 1;
    /**
     * Channel of the full-screen notification that tried to open the app over the lock screen for the car: Android
     * Auto showed it on the car's screen, where opening it is blocked while driving. Removed from older installs.
     */
    private static final String OLD_CAR_CHANNEL = "car_start";
    private static final String ACTION = "app.musikava.android.action.";
    /**
     * The service is exported (Android Auto binds to it), so other apps could start it too: the buttons' intents
     * carry this, known only to this process, and others are ignored.
     */
    private static final String SECRET = UUID.randomUUID().toString();
    private static final String EXTRA_SECRET = "app.musikava.android.secret";
    /** Apps allowed to browse the library: Android Auto, Google's assistant, and this app. */
    private static final Set<String> BROWSERS = new HashSet<>(
        Arrays.asList(
            "com.google.android.projection.gearhead",
            "com.google.android.googlequicksearchbox",
            "com.google.android.carassistant",
            "com.google.android.apps.automotive.templates.host"
        )
    );
    /** Of those, the car itself: opening Musikava there resumes the music (and starts the app if it's closed). */
    private static final Set<String> CARS = new HashSet<>(
        Arrays.asList("com.google.android.projection.gearhead", "com.google.android.apps.automotive.templates.host")
    );
    private static final String ROOT = "root";
    /** The car's buttons next to play, pause and skip (see playbackState), in the order they show. */
    private static final Set<String> CUSTOM = new HashSet<>(Arrays.asList("favorite", "radio", "lyrics", "shuffle", "repeat"));
    /** The queue changes all the time: always asked afresh, never kept. */
    private static final String QUEUE = "queue";
    /** Lists kept for the car (the most recently shown), saved so they show even before the app opens. */
    private static final int KEPT_LISTS = 60;
    private static final String LISTS_FILE = "car-lists.json";
    private static final String NOT_OPEN = "not-open";
    /** How long the app gets to answer what a folder holds. */
    private static final long BROWSE_TIMEOUT_MS = 8000;

    /** What the app last reported. */
    static final class NowPlaying {
        String title = "";
        String artist = "";
        String album = "";
        String artwork = "";
        boolean playing;
        long positionMs;
        /** When positionMs was measured (elapsedRealtime), so the system can keep the clock moving on its own. */
        long positionAt = SystemClock.elapsedRealtime();
        long durationMs;
        /**
         * The car's extra buttons, once the app reports them (an older page doesn't): whether the track is a
         * favorite (null: it can't be one, a file of your own), shuffle, repeat ("off", "all", "one"), and the
         * synced lyrics shown under the title ("lyrics" on, the line being sung).
         */
        boolean extras;
        Boolean favorite;
        boolean shuffle;
        String repeat = "off";
        boolean lyrics;
        String line = "";

        long currentPositionMs() {
            return playing ? positionMs + (SystemClock.elapsedRealtime() - positionAt) : positionMs;
        }
    }

    /** Receives the buttons pressed in the notification, on the lock screen, on headphones or in the car. */
    interface Listener {
        /**
         * position is in seconds, or negative when the action has none; value is what the car picked or searched
         * ("playItem", "search"), or null.
         */
        void onAction(String action, double position, String value);
    }

    /** Asks the app what a folder holds, for the car; it answers through deliver(). */
    interface Browser {
        void onBrowse(String request, String parent);
    }

    /** The car's own requests: "open" (Musikava opened in the car), "playItem", "search". */
    interface Car {
        void onCar(String action, String value);
    }

    /** A folder the car asked for: answered once the app replies (result), or already answered from the kept list. */
    private static final class Pending {
        final String parent;
        final Result<List<MediaItem>> result;
        final long at = SystemClock.elapsedRealtime();

        Pending(String parent, Result<List<MediaItem>> result) {
            this.parent = parent;
            this.result = result;
        }
    }

    /** One entry of a folder, as the app describes it. */
    static final class Entry {
        final String id;
        final String title;
        final String subtitle;
        final boolean browsable;
        /** The cover's address (YouTube's), shown next to it in the car; "" for none. */
        final String art;

        Entry(String id, String title, String subtitle, boolean browsable, String art) {
            this.id = id;
            this.title = title;
            this.subtitle = subtitle;
            this.browsable = browsable;
            this.art = art;
        }
    }

    static final NowPlaying state = new NowPlaying();
    static Listener listener;
    static Browser browser;
    static Car car;
    private static PlaybackService instance;
    private static int requests;
    /** Folders asked by the car, waiting for the app's answer. */
    private static final Map<String, Pending> pending = new HashMap<>();
    /** The lists as the app last gave them, most recently used last. */
    private static final LinkedHashMap<String, List<Entry>> lists = new LinkedHashMap<>(16, 0.75f, true);
    private static boolean listsLoaded;
    /** What the car asked while the app was closed: handed over when it opens. */
    private static final List<String[]> waiting = new ArrayList<>();
    /** What happened with the car lately, shown in the app (Settings > Android Auto) to be sent along. */
    private static final ArrayDeque<String> journal = new ArrayDeque<>();

    private final Handler main = new Handler(Looper.getMainLooper());
    private MediaSession session;
    private NotificationManager notifications;
    private PowerManager.WakeLock wakeLock;
    /** Wi-Fi kept awake while playing, the screen off: napping, it left the next track (and the plays) unsent. */
    private WifiManager.WifiLock wifiLock;
    private boolean foreground;
    /** Started (not only bound by Android Auto): it can then stay in the foreground on its own. */
    private boolean started;
    private boolean noisyRegistered;
    private String artworkUrl = "";
    private Bitmap artwork;
    private long lastLaunch;
    /** When the car last asked for something: while it's recent, the car is waiting for the app to open. */
    private long carAskedAt;
    /** Opening attempts since the car started waiting (see launchApp). */
    private int launchTries;
    private static final long[] RELAUNCH_MS = { 6_000, 15_000, 40_000, 90_000 };
    private static final long CAR_WAITS_MS = 4 * 60_000;
    private final Runnable relaunch = () -> {
        if (!appOpen() && carWaiting()) launchApp();
    };
    /** Unlocking the phone while the car waits: the app opens right then (Android allows it more readily). */
    private final BroadcastReceiver onUnlock = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (appOpen() || !carWaiting()) return;
            log("phone unlocked, the car is waiting: opening the app");
            lastLaunch = 0;
            launchApp();
        }
    };
    private final Runnable saveLists = this::writeLists;

    /**
     * Diagnostics: the native side's own clock, once a minute, to tell whether Android froze the whole app or only its
     * page (the web view runs in a process of its own). A gap begun with the wake lock held: the app was frozen. Gaps,
     * and a line every 10 minutes, go into the journal; the page copies them into its log when it comes back.
     */
    private long beatAt;
    private boolean beatAwake;
    private int beats;
    private final Runnable beat = new Runnable() {
        @Override
        public void run() {
            long now = System.currentTimeMillis();
            if (beatAt > 0 && now - beatAt > 150_000) {
                log("native: nothing from " + clock(beatAt) + " to " + clock(now) + " (wake lock then: " + beatAwake + ")");
            } else if (++beats % 10 == 0) {
                log("native: running, wake lock " + wakeLock.isHeld() + ", foreground " + foreground + ", following " + inStep);
            }
            beatAt = now;
            beatAwake = wakeLock.isHeld();
            main.postDelayed(this, 60_000);
        }
    };

    private static String clock(long at) {
        return new SimpleDateFormat("HH:mm:ss", Locale.ROOT).format(new Date(at));
    }

    /**
     * The app follows other devices of the account (sync.ts): paused, the service stays in the foreground, so Android
     * doesn't freeze the app and the lock screen keeps up with the device that plays. No wake lock: what the server
     * sends wakes the phone.
     */
    static boolean inStep;

    /** Shows what the app reported, starting the service when music starts. */
    static void refresh(Context context) {
        if (instance != null) {
            instance.render();
            return;
        }
        if (!state.playing) return;
        Intent intent = new Intent(context, PlaybackService.class);
        try {
            if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent);
            else context.startService(intent);
        } catch (RuntimeException e) {
            // Android may refuse while the app is in the background; the next report from the app tries again.
            Log.w(TAG, "Could not start the playback service", e);
        }
    }

    static void shutdown(Context context) {
        context.stopService(new Intent(context, PlaybackService.class));
    }

    /** The app's answer to a folder the car asked for. */
    static void deliver(String request, List<Entry> entries) {
        Pending p = pending.remove(request);
        if (p == null) {
            log("answer " + request + " came too late");
            return;
        }
        long ms = SystemClock.elapsedRealtime() - p.at;
        boolean changed = !same(lists.get(p.parent), entries);
        remember(p.parent, entries);
        if (p.result != null) {
            p.result.sendResult(items(entries));
            log(p.parent + ": " + entries.size() + " from the app in " + ms + " ms");
        } else if (changed && instance != null) {
            instance.notifyChildrenChanged(p.parent);
            log(p.parent + ": updated, " + entries.size() + " (" + ms + " ms)");
        }
    }

    /** The app is open: what the car asked meanwhile goes to it, and the car's lists are refreshed. */
    static void appReady() {
        log("app ready" + (waiting.isEmpty() ? "" : ", " + waiting.size() + " waiting"));
        if (instance != null) {
            instance.launchTries = 0;
            instance.main.removeCallbacks(instance.relaunch);
        }
        if (car != null) for (String[] w : waiting) car.onCar(w[0], w[1]);
        waiting.clear();
        if (instance != null) instance.notifyChildrenChanged(ROOT);
    }

    private static void toCar(String action, String value) {
        if (car != null) car.onCar(action, value);
        else waiting.add(new String[] { action, value });
    }

    static synchronized void log(String line) {
        Log.i(TAG, "car: " + line);
        journal.addLast(new SimpleDateFormat("HH:mm:ss", Locale.ROOT).format(new Date()) + " " + line);
        while (journal.size() > 80) journal.removeFirst();
    }

    static synchronized List<String> journal() {
        return new ArrayList<>(journal);
    }

    /** Android lets an app open itself from the background only with "display over other apps" granted. */
    static boolean canStartInBackground(Context context) {
        return Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(context);
    }

    /** No battery limits for the app: Android doesn't hold it back in the background (network, starting services). */
    static boolean unrestrictedBattery(Context context) {
        PowerManager power = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        return Build.VERSION.SDK_INT < 23 || (power != null && power.isIgnoringBatteryOptimizations(context.getPackageName()));
    }

    private static List<MediaItem> items(List<Entry> entries) {
        List<MediaItem> items = new ArrayList<>();
        for (Entry e : entries) items.add(item(e.id, e.title, e.subtitle, e.browsable, e.art));
        return items;
    }

    private static boolean same(List<Entry> a, List<Entry> b) {
        if (a == null || a.size() != b.size()) return false;
        for (int i = 0; i < a.size(); i++) {
            Entry x = a.get(i);
            Entry y = b.get(i);
            if (!x.id.equals(y.id) || !x.title.equals(y.title) || !x.subtitle.equals(y.subtitle) || x.browsable != y.browsable || !x.art.equals(y.art)) return false;
        }
        return true;
    }

    private static void remember(String parent, List<Entry> entries) {
        if (parent.startsWith("search:")) return;
        lists.put(parent, entries);
        Iterator<String> oldest = lists.keySet().iterator();
        while (lists.size() > KEPT_LISTS && oldest.hasNext()) {
            oldest.next();
            oldest.remove();
        }
        if (instance != null && !QUEUE.equals(parent)) {
            instance.main.removeCallbacks(instance.saveLists);
            instance.main.postDelayed(instance.saveLists, 2000);
        }
    }

    private void readLists() {
        if (listsLoaded) return;
        listsLoaded = true;
        File file = new File(getFilesDir(), LISTS_FILE);
        if (!file.exists()) return;
        try {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            try (InputStream in = new FileInputStream(file)) {
                byte[] buffer = new byte[16384];
                for (int n; (n = in.read(buffer)) > 0; ) bytes.write(buffer, 0, n);
            }
            JSONObject all = new JSONObject(bytes.toString("UTF-8"));
            for (Iterator<String> it = all.keys(); it.hasNext(); ) {
                String parent = it.next();
                JSONArray array = all.getJSONArray(parent);
                List<Entry> entries = new ArrayList<>();
                for (int i = 0; i < array.length(); i++) {
                    JSONObject o = array.getJSONObject(i);
                    entries.add(new Entry(o.optString("id"), o.optString("title"), o.optString("subtitle"), o.optBoolean("browsable"), o.optString("art")));
                }
                if (!lists.containsKey(parent)) lists.put(parent, entries);
            }
        } catch (Exception e) {
            Log.w(TAG, "Could not read the car's lists", e);
        }
    }

    private void writeLists() {
        String json;
        try {
            JSONObject all = new JSONObject();
            for (Map.Entry<String, List<Entry>> list : lists.entrySet()) {
                if (QUEUE.equals(list.getKey())) continue;
                JSONArray array = new JSONArray();
                for (Entry e : list.getValue()) {
                    array.put(new JSONObject().put("id", e.id).put("title", e.title).put("subtitle", e.subtitle).put("browsable", e.browsable).put("art", e.art));
                }
                all.put(list.getKey(), array);
            }
            json = all.toString();
        } catch (Exception e) {
            return;
        }
        File file = new File(getFilesDir(), LISTS_FILE);
        new Thread(
            () -> {
                File tmp = new File(file.getPath() + ".tmp");
                try (FileOutputStream out = new FileOutputStream(tmp)) {
                    out.write(json.getBytes(StandardCharsets.UTF_8));
                } catch (Exception e) {
                    return;
                }
                if (!tmp.renameTo(file)) tmp.delete();
            },
            "musikava-car-lists"
        ).start();
    }

    /**
     * Musikava opened in the car while the app is closed: it's started in the background (its page holds the library
     * and plays the music), if Android lets it. With a window on screen when "display over other apps" is granted
     * (see BackgroundStart); tried again a few times while the car waits (Android may refuse, the page may be slow
     * to come up), and right away when the phone is unlocked.
     */
    private void launchApp() {
        if (appOpen()) return;
        long now = SystemClock.elapsedRealtime();
        if (now - lastLaunch < 4_000) return;
        lastLaunch = now;
        KeyguardManager keyguard = (KeyguardManager) getSystemService(KEYGUARD_SERVICE);
        boolean locked = keyguard != null && keyguard.isKeyguardLocked();
        boolean allowed = canStartInBackground(this);
        int attempt = ++launchTries;
        Intent intent = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK).putExtra(MainActivity.EXTRA_BACKGROUND, true);
        // No notification for this, ever: Android Auto shows it on the car's screen and blocks it while driving.
        // Locked, Android may refuse: the app then opens when the phone is unlocked (onUnlock).
        BackgroundStart.run(this, locked, () -> {
            if (appOpen()) return;
            try {
                startActivity(intent);
                log(
                    "opening the app in the background, try " + attempt + " (Android " + Build.VERSION.SDK_INT +
                    (locked ? ", phone locked" : "") +
                    (allowed ? "" : ", \"display over other apps\" off: Android may block it") + ")"
                );
            } catch (RuntimeException e) {
                log("could not open the app: " + e.getMessage());
            }
        });
        main.removeCallbacks(relaunch);
        if (attempt <= RELAUNCH_MS.length) main.postDelayed(relaunch, RELAUNCH_MS[attempt - 1]);
        else log("the app didn't open: open it on the phone (or unlock it)");
    }

    /** The car asked for something lately (and the app is closed): it waits for it. */
    private boolean carWaiting() {
        return carAskedAt > 0 && SystemClock.elapsedRealtime() - carAskedAt < CAR_WAITS_MS;
    }

    /** The car asks: a new round of attempts to open the app if the last ones are over. */
    private void carAsks() {
        if (!carWaiting()) launchTries = 0;
        carAskedAt = SystemClock.elapsedRealtime();
    }

    private boolean appOpen() {
        return listener != null && browser != null;
    }

    private static MediaItem item(String id, String title, String subtitle, boolean browsable, String art) {
        // The cover, from ArtProvider: the car takes a picture only from a content:// address.
        MediaDescription description = new MediaDescription.Builder()
            .setMediaId(id)
            .setTitle(title)
            .setSubtitle(subtitle)
            .setIconUri(ArtProvider.uriFor(art))
            .build();
        return new MediaItem(description, browsable ? MediaItem.FLAG_BROWSABLE : MediaItem.FLAG_PLAYABLE);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        readLists();
        notifications = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        wakeLock = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Musikava:playback");
        wakeLock.setReferenceCounted(false);
        WifiManager wifi = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
        if (wifi != null) {
            wifiLock = wifi.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "Musikava:playback");
            wifiLock.setReferenceCounted(false);
        }

        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, getString(R.string.playback_channel), NotificationManager.IMPORTANCE_LOW);
            channel.setShowBadge(false);
            notifications.createNotificationChannel(channel);
            notifications.deleteNotificationChannel(OLD_CAR_CHANNEL);
        }

        IntentFilter unlock = new IntentFilter(Intent.ACTION_USER_PRESENT);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(onUnlock, unlock, RECEIVER_NOT_EXPORTED);
        else registerReceiver(onUnlock, unlock);

        Pins.install(this);
        log("native: service started");
        main.post(beat);

        session = new MediaSession(this, "Musikava");
        session.setSessionActivity(openApp());
        if (Build.VERSION.SDK_INT < 26) {
            session.setFlags(MediaSession.FLAG_HANDLES_MEDIA_BUTTONS | MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS);
        }
        session.setCallback(
            new MediaSession.Callback() {
                @Override
                public void onPlay() {
                    // From the car or the headphones with the app closed: it opens and resumes the last track.
                    if (!appOpen()) {
                        toCar("open", null);
                        launchApp();
                        return;
                    }
                    emit("play", -1);
                }

                @Override
                public void onPause() {
                    emit("pause", -1);
                }

                @Override
                public void onStop() {
                    emit("pause", -1);
                }

                @Override
                public void onSkipToNext() {
                    emit("next", -1);
                }

                @Override
                public void onSkipToPrevious() {
                    emit("previous", -1);
                }

                @Override
                public void onSeekTo(long positionMs) {
                    seekTo(positionMs);
                }

                @Override
                public void onPlayFromMediaId(String mediaId, Bundle extras) {
                    if (appOpen()) emit("playItem", -1, mediaId);
                    else {
                        toCar("playItem", mediaId);
                        launchApp();
                    }
                }

                @Override
                public void onCustomAction(String action, Bundle extras) {
                    // The car's own buttons (see playbackState): the app does them, so only while it's open.
                    if (CUSTOM.contains(action) && appOpen()) emit(action, -1);
                }

                @Override
                public void onPlayFromSearch(String query, Bundle extras) {
                    String q = query == null ? "" : query;
                    if (appOpen()) emit("search", -1, q);
                    else {
                        toCar("search", q);
                        launchApp();
                    }
                }
            },
            main
        );
        session.setActive(true);
        setSessionToken(session.getSessionToken());
    }

    // Android Auto.

    @Override
    public BrowserRoot onGetRoot(String clientPackageName, int clientUid, Bundle rootHints) {
        if (clientUid != Process.myUid() && !BROWSERS.contains(clientPackageName)) return null;
        // "Recent" playback for the system's resume controls: only while the app runs, so not offered.
        if (rootHints != null && rootHints.getBoolean(BrowserRoot.EXTRA_RECENT)) return null;
        if (CARS.contains(clientPackageName)) {
            // Musikava opened in the car: the last track plays (the app opens first if it's closed).
            log("opened in the car" + (appOpen() ? "" : ", app closed"));
            CarLink.browserSays(this, true);
            carAsks();
            toCar("open", null);
            if (!appOpen()) launchApp();
        }
        Bundle extras = new Bundle();
        // Playlists and albums as a grid of covers, songs as a list with theirs.
        extras.putInt("android.media.browse.CONTENT_STYLE_BROWSABLE_HINT", 2);
        extras.putInt("android.media.browse.CONTENT_STYLE_PLAYABLE_HINT", 1);
        return new BrowserRoot(ROOT, extras);
    }

    @Override
    public void onLoadChildren(String parentId, Result<List<MediaItem>> result) {
        ask(parentId, result);
    }

    /**
     * The app holds the library and plays the music. A list it gave before shows at once (and its new answer
     * refreshes it); a new one waits for the app. With the app closed, the kept lists show while it opens.
     */
    private void ask(String parent, Result<List<MediaItem>> result) {
        List<Entry> kept = QUEUE.equals(parent) ? null : lists.get(parent);
        if (!appOpen()) {
            carAsks();
            launchApp();
            if (kept != null) {
                result.sendResult(items(kept));
                log(parent + ": " + kept.size() + " kept (app closed)");
                return;
            }
            List<MediaItem> items = new ArrayList<>();
            if (ROOT.equals(parent)) items.add(item(NOT_OPEN, getString(R.string.car_open_app), getString(R.string.car_open_app_hint), true, ""));
            result.sendResult(items);
            log(parent + ": app closed, nothing kept");
            return;
        }
        String request = String.valueOf(++requests);
        if (kept != null) {
            result.sendResult(items(kept));
            pending.put(request, new Pending(parent, null));
        } else {
            result.detach();
            pending.put(request, new Pending(parent, result));
        }
        browser.onBrowse(request, parent);
        main.postDelayed(
            () -> {
                Pending late = pending.remove(request);
                if (late == null) return;
                log(parent + ": no answer from the app in " + BROWSE_TIMEOUT_MS + " ms");
                if (late.result != null) late.result.sendResult(new ArrayList<>());
            },
            BROWSE_TIMEOUT_MS
        );
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        started = true;
        String action = intent == null ? null : intent.getAction();
        if (action != null && action.startsWith(ACTION)) {
            if (!SECRET.equals(intent.getStringExtra(EXTRA_SECRET))) {
                // Not from this app's notification.
                render();
                return START_NOT_STICKY;
            }
            String name = action.substring(ACTION.length());
            if (listener == null) {
                // A leftover notification from an app Android already closed: there is no music to control.
                stopSelf();
                return START_NOT_STICKY;
            }
            if (name.equals("dismiss")) {
                if (!state.playing) stopSelf();
            } else if (name.equals(SKIP_BACK) || name.equals(SKIP_FORWARD)) {
                seekTo(state.currentPositionMs() + (name.equals(SKIP_BACK) ? -SKIP_MS : SKIP_MS));
            } else {
                emit(name, -1);
            }
        } else {
            // Started by the app with startForegroundService: Android requires startForeground right away,
            // even if the music was paused again in the meantime.
            goForeground(buildNotification());
        }
        render();
        return START_NOT_STICKY;
    }

    /** Every browser let go (the car disconnected): where Android Auto doesn't say so itself, the car is gone. */
    @Override
    public boolean onUnbind(Intent intent) {
        CarLink.browserSays(this, false);
        return super.onUnbind(intent);
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // Swiping Musikava away closes the page that plays the music, so the controls have nothing left to control.
        stopSelf();
    }

    @Override
    public void onDestroy() {
        instance = null;
        for (Pending p : pending.values()) if (p.result != null) p.result.sendResult(new ArrayList<>());
        pending.clear();
        main.removeCallbacks(saveLists);
        main.removeCallbacks(relaunch);
        main.removeCallbacks(beat);
        log("native: service stopped");
        try {
            unregisterReceiver(onUnlock);
        } catch (RuntimeException ignored) {
            // never registered
        }
        releaseWakeLock();
        setNoisyReceiver(false);
        session.setActive(false);
        session.release();
        stopForeground(STOP_FOREGROUND_REMOVE);
        notifications.cancel(NOTIFICATION_ID);
        super.onDestroy();
    }

    private void emit(String action, double position) {
        emit(action, position, null);
    }

    private void emit(String action, double position, String value) {
        // Following another device with the page frozen: the button goes to that device from here (SyncWatch).
        if (SyncWatch.sends(action)) SyncWatch.command(action, position);
        else if (listener != null) listener.onAction(action, position, value);
    }

    /**
     * The account's playing device, from SyncWatch while the page is frozen: shown as the page shows it (its track,
     * playing or not, where). This phone itself, or nothing playing anywhere: left as it is.
     */
    static void followed(Context context, JSONObject watched, String server, String me) {
        JSONObject s = watched.optJSONObject("state");
        JSONObject t = s == null ? null : s.optJSONObject("track");
        SyncWatch.elsewhere = !watched.isNull("device") && !me.equals(watched.optString("device")) && t != null;
        if (!SyncWatch.elsewhere) return;
        String title = text(t, "title");
        boolean playing = s.optBoolean("playing");
        if (!title.equals(state.title) || playing != state.playing) log("native: lock screen " + title + ", playing " + playing);
        String art = text(t, "art");
        if (art.isEmpty()) art = text(t, "thumb");
        // A file on the server: its cover is the server's.
        if (art.startsWith("/")) art = server + art;
        double position = s.optDouble("position", 0) + (playing ? s.optLong("age", 0) / 1000.0 : 0);
        state.title = title;
        state.artist = text(t, "artist");
        state.album = text(t, "album");
        state.artwork = art;
        state.playing = playing;
        state.durationMs = Math.max(0, Math.round(s.optDouble("duration", 0) * 1000));
        state.positionMs = Math.max(0, Math.round(position * 1000));
        state.positionAt = SystemClock.elapsedRealtime();
        refresh(context);
    }

    /** A string of the JSON, "" when missing or null (optString gives "null" for a null). */
    private static String text(JSONObject o, String key) {
        return o.isNull(key) ? "" : o.optString(key, "");
    }

    private void render() {
        loadArtwork(state.artwork);
        session.setMetadata(metadata());
        session.setPlaybackState(playbackState());
        Notification notification = buildNotification();
        if (state.playing) {
            if (!started) startSelf();
            // Renewed by every progress report from the app; lapses if the app stops reporting.
            wakeLock.acquire(30 * 60 * 1000L);
            if (wifiLock != null) wifiLock.acquire();
            setNoisyReceiver(true);
            goForeground(notification);
        } else {
            releaseWakeLock();
            setNoisyReceiver(false);
            if (foreground && !inStep) {
                // Paused: the notification stays (and can be swiped away), but Android may reclaim the service.
                stopForeground(STOP_FOREGROUND_DETACH);
                foreground = false;
            }
            notifications.notify(NOTIFICATION_ID, notification);
        }
    }

    /** Bound by Android Auto only, music starting: started too, so it stays when the car disconnects. */
    private void startSelf() {
        started = true;
        Intent intent = new Intent(this, PlaybackService.class);
        try {
            if (Build.VERSION.SDK_INT >= 26) startForegroundService(intent);
            else startService(intent);
        } catch (RuntimeException e) {
            Log.w(TAG, "Could not start the playback service", e);
        }
    }

    private void goForeground(Notification notification) {
        if (foreground) {
            notifications.notify(NOTIFICATION_ID, notification);
            return;
        }
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            else startForeground(NOTIFICATION_ID, notification);
            foreground = true;
        } catch (RuntimeException e) {
            // Resuming from the background can be refused on recent Android; keep the controls up regardless.
            Log.w(TAG, "Could not enter the foreground", e);
            notifications.notify(NOTIFICATION_ID, notification);
        }
    }

    private MediaMetadata metadata() {
        MediaMetadata.Builder b = new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, state.title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, state.artist)
            .putString(MediaMetadata.METADATA_KEY_ALBUM, state.album)
            .putLong(MediaMetadata.METADATA_KEY_DURATION, state.durationMs > 0 ? state.durationMs : -1);
        if (artwork != null) b.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, artwork);
        // The lyrics in the car: the line being sung under the title, in place of the artist (the "display"
        // fields, which the car shows when they're there; the artist stays the artist for everything else).
        if (state.lyrics && !state.line.isEmpty()) {
            b.putString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE, state.title);
            b.putString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE, state.line);
        }
        return b.build();
    }

    private PlaybackState playbackState() {
        long actions =
            PlaybackState.ACTION_PLAY |
            PlaybackState.ACTION_PAUSE |
            PlaybackState.ACTION_PLAY_PAUSE |
            PlaybackState.ACTION_STOP |
            PlaybackState.ACTION_SKIP_TO_NEXT |
            PlaybackState.ACTION_SKIP_TO_PREVIOUS |
            PlaybackState.ACTION_SEEK_TO |
            PlaybackState.ACTION_PLAY_FROM_MEDIA_ID |
            PlaybackState.ACTION_PLAY_FROM_SEARCH;
        PlaybackState.Builder b = new PlaybackState.Builder()
            .setActions(actions)
            .setState(
                state.playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
                state.positionMs,
                state.playing ? 1f : 0f,
                state.positionAt
            );
        if (state.extras) {
            // The car shows these next to play, pause and skip (the first four), the rest under its "more" button.
            // Android 13 and later also show the first two (favorite, radio) in the phone's media controls.
            if (state.favorite != null) {
                b.addCustomAction(
                    custom(
                        "favorite",
                        state.favorite ? R.string.car_unfavorite : R.string.car_favorite,
                        state.favorite ? R.drawable.ic_car_favorite_on : R.drawable.ic_car_favorite
                    )
                );
            }
            b.addCustomAction(custom("radio", R.string.car_radio, R.drawable.ic_car_radio));
            b.addCustomAction(
                custom("lyrics", state.lyrics ? R.string.car_lyrics_off : R.string.car_lyrics_on, state.lyrics ? R.drawable.ic_car_lyrics_on : R.drawable.ic_car_lyrics)
            );
            b.addCustomAction(
                custom("shuffle", state.shuffle ? R.string.car_shuffle_off : R.string.car_shuffle_on, state.shuffle ? R.drawable.ic_car_shuffle_on : R.drawable.ic_car_shuffle)
            );
            b.addCustomAction(
                custom(
                    "repeat",
                    "all".equals(state.repeat) ? R.string.car_repeat_one : "one".equals(state.repeat) ? R.string.car_repeat_off : R.string.car_repeat_all,
                    "all".equals(state.repeat) ? R.drawable.ic_car_repeat_all : "one".equals(state.repeat) ? R.drawable.ic_car_repeat_one : R.drawable.ic_car_repeat
                )
            );
        }
        return b.build();
    }

    /** A button of the car's: its label says what pressing it does, its icon how things are now. */
    private PlaybackState.CustomAction custom(String action, int label, int icon) {
        return new PlaybackState.CustomAction.Builder(action, getString(label), icon).build();
    }

    private Notification buildNotification() {
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        b.setSmallIcon(R.drawable.ic_stat_musikava)
            .setContentTitle(state.title)
            .setContentText(state.artist)
            .setLargeIcon(artwork)
            .setContentIntent(openApp())
            .setDeleteIntent(command("dismiss"))
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setShowWhen(false)
            .setOngoing(state.playing)
            // No colour of its own: a red one tinted the lock screen's player and glowed over it.
            .addAction(action(R.drawable.ic_media_previous, R.string.playback_previous, "previous"))
            .addAction(
                state.playing
                    ? action(R.drawable.ic_media_pause, R.string.playback_pause, "pause")
                    : action(R.drawable.ic_media_play, R.string.playback_play, "play")
            )
            .addAction(action(R.drawable.ic_media_next, R.string.playback_next, "next"))
            .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0, 1, 2));
        return b.build();
    }

    private Notification.Action action(int icon, int label, String name) {
        return new Notification.Action.Builder(Icon.createWithResource(this, icon), getString(label), command(name)).build();
    }

    private PendingIntent command(String name) {
        return command(this, name);
    }

    /** A button's press sent to this service (the notification's, the video window's in MainActivity). */
    static PendingIntent command(Context context, String name) {
        Intent intent = new Intent(context, PlaybackService.class).setAction(ACTION + name).putExtra(EXTRA_SECRET, SECRET);
        return PendingIntent.getService(context, name.hashCode(), intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    /** The video window's -10 s and +10 s. */
    static final String SKIP_BACK = "back10";
    static final String SKIP_FORWARD = "forward10";
    private static final long SKIP_MS = 10_000;

    /** To a point of the track (within it); shown right away, the app confirms it once the audio gets there. */
    private void seekTo(long positionMs) {
        long to = Math.max(0, state.durationMs > 0 ? Math.min(positionMs, state.durationMs - 1000) : positionMs);
        state.positionMs = to;
        state.positionAt = SystemClock.elapsedRealtime();
        render();
        emit("seek", to / 1000.0);
    }

    private PendingIntent openApp() {
        Intent intent = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private void releaseWakeLock() {
        if (wakeLock.isHeld()) wakeLock.release();
        if (wifiLock != null && wifiLock.isHeld()) wifiLock.release();
    }

    // Audio focus (calls, other players) is left to the WebView: it takes focus when the music starts and pauses
    // or resumes it on its own. Asking for focus here too would take it away from the WebView, which then pauses.

    // Headphones unplugged or Bluetooth disconnected: pause instead of playing out loud.

    private final BroadcastReceiver onNoisy = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            // Following another device, the music isn't here: the headphones going don't pause it.
            if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction()) && state.playing && !SyncWatch.elsewhere) emit("pause", -1);
        }
    };

    private void setNoisyReceiver(boolean on) {
        if (on == noisyRegistered) return;
        if (on) {
            IntentFilter filter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
            if (Build.VERSION.SDK_INT >= 33) registerReceiver(onNoisy, filter, RECEIVER_NOT_EXPORTED);
            else registerReceiver(onNoisy, filter);
        } else {
            unregisterReceiver(onNoisy);
        }
        noisyRegistered = on;
    }

    // Cover art for the notification and the lock screen, downloaded once per track.

    private void loadArtwork(String url) {
        if (url.equals(artworkUrl)) return;
        artworkUrl = url;
        artwork = null;
        if (url.isEmpty()) return;
        new Thread(
            () -> {
                Bitmap bitmap = download(url);
                main.post(() -> {
                    if (instance != this || !url.equals(artworkUrl) || bitmap == null) return;
                    artwork = bitmap;
                    render();
                });
            },
            "musikava-artwork"
        ).start();
    }

    /** Also ArtProvider's, for the car's lists. */
    static Bitmap download(String url) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(url).openConnection();
            connection.setConnectTimeout(10_000);
            connection.setReadTimeout(10_000);
            try (InputStream in = connection.getInputStream()) {
                Bitmap bitmap = BitmapFactory.decodeStream(in);
                if (bitmap == null) return null;
                // Large bitmaps can exceed what the system accepts for a notification.
                int max = 512;
                int side = Math.max(bitmap.getWidth(), bitmap.getHeight());
                if (side <= max) return bitmap;
                float scale = (float) max / side;
                return Bitmap.createScaledBitmap(bitmap, Math.round(bitmap.getWidth() * scale), Math.round(bitmap.getHeight() * scale), true);
            }
        } catch (Exception e) {
            Log.w(TAG, "Could not load the cover art", e);
            return null;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }
}
