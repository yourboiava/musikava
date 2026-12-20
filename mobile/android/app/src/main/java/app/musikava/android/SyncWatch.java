package app.musikava.android;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONObject;

/**
 * The lock screen following another device of the account while the page can't: Android freezes the page of a locked
 * phone (its web view runs in a process of its own), not this app's playback service. The page hands this over when
 * it goes out of view following another device, and takes it back when it comes back (MusikavaPlaybackPlugin.follow).
 * What plays comes from the server's GET /api/sync/watch; the lock screen's buttons go to POST /api/sync/command.
 */
final class SyncWatch {

    /** Gets what the server says plays (on this class's thread). */
    interface Sink {
        void watched(JSONObject watched);
    }

    /** The server sends a comment every 25 s: nothing for this long and the connection is gone. */
    private static final int READ_TIMEOUT_MS = 70_000;
    private static final int CONNECT_TIMEOUT_MS = 15_000;
    private static final long RETRY_MIN_MS = 2_000;
    private static final long RETRY_MAX_MS = 60_000;
    /** The page's names for the buttons that go to the playing device; "previous" is "prev" there. */
    private static final Set<String> SENT = new HashSet<>(Arrays.asList("play", "pause", "next", "previous", "seek"));

    private static final class Session {
        final String server;
        final String token;
        volatile boolean running = true;
        volatile HttpURLConnection connection;

        Session(String server, String token) {
            this.server = server;
            this.token = token;
        }
    }

    private static Session current;
    /** The playing device is another one (not this phone, and something plays somewhere): see PlaybackService.followed. */
    static volatile boolean elsewhere;

    private SyncWatch() {}

    static synchronized boolean on() {
        return current != null;
    }

    /** A button the playing device gets from here while following (the page frozen would get it only later). */
    static boolean sends(String action) {
        return elsewhere && on() && SENT.contains(action);
    }

    static synchronized void start(String server, String token, Sink sink) {
        if (current != null && current.server.equals(server) && current.token.equals(token)) return;
        stop();
        Session s = new Session(server, token);
        current = s;
        new Thread(() -> run(s, sink), "musikava-follow").start();
    }

    static synchronized void stop() {
        Session s = current;
        current = null;
        elsewhere = false;
        if (s == null) return;
        s.running = false;
        HttpURLConnection c = s.connection;
        // Closing a TLS connection writes to it: not on the caller's thread, which may be the main one.
        if (c != null) new Thread(c::disconnect, "musikava-follow-stop").start();
        PlaybackService.log("native: following handed back to the page");
    }

    private static HttpURLConnection open(Session s, String path) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(s.server + path).openConnection();
        c.setConnectTimeout(CONNECT_TIMEOUT_MS);
        c.setRequestProperty("Authorization", "Bearer " + s.token);
        c.setRequestProperty("User-Agent", "Musikava Android");
        return c;
    }

    private static void run(Session s, Sink sink) {
        long wait = RETRY_MIN_MS;
        while (s.running) {
            HttpURLConnection c = null;
            try {
                c = open(s, "/api/sync/watch");
                c.setReadTimeout(READ_TIMEOUT_MS);
                c.setRequestProperty("Accept", "text/event-stream");
                s.connection = c;
                int code = c.getResponseCode();
                if (code == 401 || code == 403 || code == 404) {
                    // Signed out, or a server without it: nothing to follow until the page hands it over again.
                    PlaybackService.log("native: the server won't be followed (" + code + ")");
                    break;
                }
                if (code != 200) throw new IOException("HTTP " + code);
                PlaybackService.log("native: following the account's devices from the server");
                wait = RETRY_MIN_MS;
                BufferedReader in = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8));
                String line;
                while (s.running && (line = in.readLine()) != null) {
                    if (line.startsWith("data: ")) sink.watched(new JSONObject(line.substring(6)));
                }
            } catch (Exception e) {
                // The class only: a message could carry the address.
                if (s.running) PlaybackService.log("native: following dropped (" + e.getClass().getSimpleName() + ")");
            } finally {
                if (c != null) c.disconnect();
            }
            if (!s.running) break;
            try {
                Thread.sleep(wait);
            } catch (InterruptedException e) {
                break;
            }
            wait = Math.min(wait * 2, RETRY_MAX_MS);
        }
        synchronized (SyncWatch.class) {
            if (current == s) {
                current = null;
                elsewhere = false;
            }
        }
    }

    /** A lock screen button for the playing device; position in seconds, for "seek". */
    static void command(String action, double position) {
        Session s;
        synchronized (SyncWatch.class) {
            s = current;
        }
        if (s == null) return;
        new Thread(
            () -> {
                HttpURLConnection c = null;
                try {
                    JSONObject command = new JSONObject().put("action", action.equals("previous") ? "prev" : action);
                    if (action.equals("seek")) command.put("position", Math.max(0, position));
                    byte[] body = new JSONObject().put("command", command).toString().getBytes(StandardCharsets.UTF_8);
                    c = open(s, "/api/sync/command");
                    c.setReadTimeout(CONNECT_TIMEOUT_MS);
                    c.setRequestMethod("POST");
                    c.setDoOutput(true);
                    c.setRequestProperty("Content-Type", "application/json");
                    try (OutputStream out = c.getOutputStream()) {
                        out.write(body);
                    }
                    PlaybackService.log("native: " + action + " sent to the playing device (" + c.getResponseCode() + ")");
                } catch (Exception e) {
                    PlaybackService.log("native: " + action + " not sent (" + e.getClass().getSimpleName() + ")");
                } finally {
                    if (c != null) c.disconnect();
                }
            },
            "musikava-command"
        ).start();
    }
}
