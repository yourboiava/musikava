package app.musikava.android;

import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.net.wifi.WifiManager;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Rooms on the local network, the Android side (web/src/native/lanRooms.ts; docs/rooms.md). Only the transport is here:
 * finding rooms with mDNS (Android's NsdManager, service _musikava._tcp, the one the desktop app uses), advertising this
 * phone's room, and a small HTTP server whose requests go to the page, which runs the room (server/src/rooms.ts) and
 * answers them. Guests' requests to other rooms go through Capacitor's HTTP, from the page.
 */
@CapacitorPlugin(name = "MusikavaLan")
public class MusikavaLanPlugin extends Plugin {

    private static final String TYPE = "_musikava._tcp";
    private static final int MAX_BODY = 64 * 1024;
    private static final int MAX_HEAD = 8 * 1024;
    /** Longer than the page's long poll (25 s): it always answers before. */
    private static final long ANSWER_MS = 35_000;
    private static final int MAX_CONNECTIONS = 64;

    private NsdManager nsd;
    private WifiManager.MulticastLock multicast;
    private String ownId = "";

    // ---- Finding rooms ----
    private NsdManager.DiscoveryListener discovery;
    /** Found rooms by service name: id, name, who, address, port. */
    private final Map<String, JSObject> found = new LinkedHashMap<>();
    /** Services to resolve, one at a time (older Android refuses a second resolve while one runs). */
    private final ArrayDeque<NsdServiceInfo> toResolve = new ArrayDeque<>();
    private boolean resolving = false;

    // ---- Hosting ----
    private ServerSocket server;
    private NsdManager.RegistrationListener registration;
    private final ExecutorService connections = new ThreadPoolExecutor(1, MAX_CONNECTIONS, 30, TimeUnit.SECONDS, new SynchronousQueue<>());
    private final AtomicInteger nextRequest = new AtomicInteger();
    private final Map<Integer, CompletableFuture<JSObject>> pending = new ConcurrentHashMap<>();

    @Override
    public void load() {
        nsd = (NsdManager) getContext().getSystemService(Context.NSD_SERVICE);
    }

    /** Starts looking for rooms on the Wi-Fi; `id` is this device's (its own room isn't listed). */
    @PluginMethod
    public void start(PluginCall call) {
        String id = call.getString("id", "");
        if (id == null || !id.matches("[\\w-]{8,64}")) {
            call.reject("bad id");
            return;
        }
        ownId = id.substring(0, Math.min(24, id.length()));
        if (discovery == null && nsd != null) {
            try {
                WifiManager wifi = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wifi != null) {
                    multicast = wifi.createMulticastLock("musikava-rooms");
                    multicast.setReferenceCounted(false);
                    multicast.acquire();
                }
            } catch (RuntimeException e) {
                // Without the lock some phones hear fewer answers; discovery still runs.
            }
            discovery = new Discovery();
            try {
                nsd.discoverServices(TYPE, NsdManager.PROTOCOL_DNS_SD, discovery);
            } catch (RuntimeException e) {
                discovery = null;
            }
        }
        emitRooms();
        call.resolve();
    }

    /** Opens this phone's room on the Wi-Fi: the HTTP server, then the mDNS advert. Resolves with the port. */
    @PluginMethod
    public void host(PluginCall call) {
        String name = clip(call.getString("name", ""), 60);
        String who = clip(call.getString("who", ""), 60);
        try {
            if (server == null) {
                server = new ServerSocket();
                server.setReuseAddress(true);
                server.bind(new InetSocketAddress(0));
                ServerSocket s = server;
                Thread accept = new Thread(() -> acceptLoop(s), "musikava-room");
                accept.setDaemon(true);
                accept.start();
            }
            advertise(name, who, server.getLocalPort());
            JSObject r = new JSObject();
            r.put("port", server.getLocalPort());
            call.resolve(r);
        } catch (IOException | RuntimeException e) {
            unhostNow();
            call.reject("could not open the room", e);
        }
    }

    /** Closes this phone's room on the Wi-Fi. */
    @PluginMethod
    public void unhost(PluginCall call) {
        unhostNow();
        call.resolve();
    }

    /** The page's answer to a request (see "request" events). */
    @PluginMethod
    public void respond(PluginCall call) {
        Integer rid = call.getInt("rid");
        CompletableFuture<JSObject> f = rid == null ? null : pending.remove(rid);
        if (f != null) f.complete(call.getData());
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        unhostNow();
        if (discovery != null && nsd != null) {
            try {
                nsd.stopServiceDiscovery(discovery);
            } catch (RuntimeException ignored) {
                // Already stopped.
            }
            discovery = null;
        }
        if (multicast != null && multicast.isHeld()) multicast.release();
        super.handleOnDestroy();
    }

    // ---- Finding rooms ----

    private class Discovery implements NsdManager.DiscoveryListener {
        @Override
        public void onDiscoveryStarted(String type) {}

        @Override
        public void onDiscoveryStopped(String type) {}

        @Override
        public void onStartDiscoveryFailed(String type, int error) {
            discovery = null;
        }

        @Override
        public void onStopDiscoveryFailed(String type, int error) {}

        @Override
        public void onServiceFound(NsdServiceInfo info) {
            synchronized (found) {
                toResolve.add(info);
            }
            resolveNext();
        }

        @Override
        public void onServiceLost(NsdServiceInfo info) {
            synchronized (found) {
                found.remove(info.getServiceName());
            }
            emitRooms();
        }
    }

    private void resolveNext() {
        NsdServiceInfo next;
        synchronized (found) {
            if (resolving || toResolve.isEmpty()) return;
            resolving = true;
            next = toResolve.poll();
        }
        try {
            nsd.resolveService(next, new NsdManager.ResolveListener() {
                @Override
                public void onResolveFailed(NsdServiceInfo info, int error) {
                    done();
                }

                @Override
                public void onServiceResolved(NsdServiceInfo info) {
                    resolved(info);
                    done();
                }
            });
        } catch (RuntimeException e) {
            done();
        }
    }

    private void done() {
        synchronized (found) {
            resolving = false;
        }
        resolveNext();
    }

    private void resolved(NsdServiceInfo info) {
        Map<String, byte[]> txt = info.getAttributes();
        String id = clip(attr(txt, "id"), 24);
        InetAddress host = info.getHost();
        if (id.isEmpty() || id.equals(ownId) || host == null) return;
        JSObject room = new JSObject();
        room.put("id", id);
        room.put("name", clip(attr(txt, "name"), 60));
        room.put("who", clip(attr(txt, "who"), 60));
        room.put("address", host.getHostAddress());
        room.put("port", info.getPort());
        synchronized (found) {
            found.put(info.getServiceName(), room);
        }
        emitRooms();
    }

    private void emitRooms() {
        JSArray list = new JSArray();
        synchronized (found) {
            for (JSObject r : found.values()) list.put(r);
        }
        JSObject data = new JSObject();
        data.put("rooms", list);
        notifyListeners("rooms", data);
    }

    // ---- Hosting ----

    private void advertise(String name, String who, int port) {
        if (nsd == null) return;
        if (registration != null) {
            try {
                nsd.unregisterService(registration);
            } catch (RuntimeException ignored) {
                // Not registered yet.
            }
            registration = null;
        }
        NsdServiceInfo info = new NsdServiceInfo();
        info.setServiceName(ownId);
        info.setServiceType(TYPE);
        info.setPort(port);
        info.setAttribute("id", ownId);
        info.setAttribute("name", name);
        info.setAttribute("who", who);
        info.setAttribute("v", "1");
        registration = new NsdManager.RegistrationListener() {
            @Override
            public void onServiceRegistered(NsdServiceInfo i) {}

            @Override
            public void onRegistrationFailed(NsdServiceInfo i, int error) {}

            @Override
            public void onServiceUnregistered(NsdServiceInfo i) {}

            @Override
            public void onUnregistrationFailed(NsdServiceInfo i, int error) {}
        };
        nsd.registerService(info, NsdManager.PROTOCOL_DNS_SD, registration);
    }

    private void unhostNow() {
        if (registration != null && nsd != null) {
            try {
                nsd.unregisterService(registration);
            } catch (RuntimeException ignored) {
                // Not registered.
            }
        }
        registration = null;
        if (server != null) {
            try {
                server.close();
            } catch (IOException ignored) {
                // Closing anyway.
            }
        }
        server = null;
        for (CompletableFuture<JSObject> f : pending.values()) f.cancel(true);
        pending.clear();
    }

    private void acceptLoop(ServerSocket s) {
        while (!s.isClosed()) {
            try {
                Socket c = s.accept();
                try {
                    connections.execute(() -> serve(c));
                } catch (RuntimeException full) {
                    close(c);
                }
            } catch (IOException e) {
                return;
            }
        }
    }

    /** One request: read it, hand it to the page, write its answer. HTTP/1.1, one request per connection. */
    private void serve(Socket c) {
        try {
            c.setSoTimeout(10_000);
            InputStream in = c.getInputStream();
            String head = readHead(in);
            if (head == null) {
                write(c, 400, "");
                return;
            }
            String[] lines = head.split("\r\n");
            String[] first = lines[0].split(" ");
            if (first.length < 2) {
                write(c, 400, "");
                return;
            }
            String auth = "";
            int length = 0;
            for (int i = 1; i < lines.length; i++) {
                int colon = lines[i].indexOf(':');
                if (colon <= 0) continue;
                String key = lines[i].substring(0, colon).trim().toLowerCase(Locale.ROOT);
                String value = lines[i].substring(colon + 1).trim();
                if (key.equals("authorization")) auth = value;
                if (key.equals("content-length")) {
                    try {
                        length = Integer.parseInt(value);
                    } catch (NumberFormatException e) {
                        length = -1;
                    }
                }
            }
            if (length < 0 || length > MAX_BODY) {
                write(c, 413, "");
                return;
            }
            byte[] body = new byte[length];
            for (int got = 0; got < length; ) {
                int n = in.read(body, got, length - got);
                if (n < 0) throw new IOException("short body");
                got += n;
            }
            int rid = nextRequest.incrementAndGet();
            CompletableFuture<JSObject> answer = new CompletableFuture<>();
            pending.put(rid, answer);
            JSObject req = new JSObject();
            req.put("rid", rid);
            req.put("method", first[0]);
            req.put("path", first[1]);
            req.put("auth", auth);
            req.put("body", new String(body, StandardCharsets.UTF_8));
            notifyListeners("request", req);
            JSObject reply;
            try {
                reply = answer.get(ANSWER_MS, TimeUnit.MILLISECONDS);
            } catch (Exception e) {
                pending.remove(rid);
                write(c, 503, "");
                return;
            }
            write(c, reply.getInteger("status", 500), reply.getString("body", ""));
        } catch (IOException e) {
            // The guest went away.
        } finally {
            close(c);
        }
    }

    /** The request line and headers, up to the blank line; null if too long or cut. */
    private static String readHead(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        int matched = 0;
        while (out.size() < MAX_HEAD) {
            int b = in.read();
            if (b < 0) return null;
            out.write(b);
            matched = (b == '\r' && (matched == 0 || matched == 2)) || (b == '\n' && (matched == 1 || matched == 3)) ? matched + 1 : 0;
            if (matched == 4) {
                String s = out.toString("UTF-8");
                return s.substring(0, s.length() - 4);
            }
        }
        return null;
    }

    private static void write(Socket c, int status, String body) throws IOException {
        byte[] data = (body == null ? "" : body).getBytes(StandardCharsets.UTF_8);
        String head = "HTTP/1.1 " + status + " " + (status < 300 ? "OK" : "Error") + "\r\n"
            + "Content-Type: application/json\r\n"
            + "Cache-Control: no-store\r\n"
            + "Content-Length: " + data.length + "\r\n"
            + "Connection: close\r\n\r\n";
        OutputStream out = c.getOutputStream();
        out.write(head.getBytes(StandardCharsets.US_ASCII));
        out.write(data);
        out.flush();
    }

    private static void close(Socket c) {
        try {
            c.close();
        } catch (IOException ignored) {
            // Closed.
        }
    }

    private static String attr(Map<String, byte[]> txt, String key) {
        byte[] v = txt == null ? null : txt.get(key);
        return v == null ? "" : new String(v, StandardCharsets.UTF_8);
    }

    private static String clip(String s, int max) {
        if (s == null) return "";
        String t = s.trim();
        return t.length() > max ? t.substring(0, max) : t;
    }
}
