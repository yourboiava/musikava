package app.musikava.android;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Fetches a track's audio for a download (MusikavaStoragePlugin.download) in pieces, the way yt-dlp does: Range
 * requests of 4 MB. Asked for whole, YouTube sends the first seconds fast and the rest at a trickle (a track in
 * ten minutes); a piece at a time keeps it fast. A piece that crawls (under 48 KB/s for 12 seconds) or breaks is
 * asked again on a new connection, from the byte it got to. After a few new connections the source is given up
 * (SlowSource: the page then tries the other one: the phone's own YouTube link instead of the server's, or the
 * other way round), unless `patient`, when it goes on at whatever speed it gets. A server that ignores ranges is
 * read whole.
 *
 * Plain Java (no Android), so it's tried on a computer too.
 */
final class RangeDownload {

    static long chunk = 4L * 1024 * 1024;
    static long slowBytesPerSecond = 48 * 1024;
    static long slowMs = 12000;
    static int maxReconnects = 6;
    static int readTimeoutMs = 30000;

    interface Progress {
        void on(long bytes, long total);
    }

    static final class Result {
        long bytes;
        /** As the first answer said it (null: it didn't). */
        String contentType;
        /** The first bytes, for the type (MusikavaStoragePlugin.sniff). */
        final byte[] head = new byte[12];
        int headLength;
        /** New connections it took (pieces asked again). */
        int reconnects;
    }

    /** A download cancelled. */
    static final class Stopped extends IOException {
        private static final long serialVersionUID = 1L;
    }

    /** The source stayed too slow, or kept breaking. */
    static final class SlowSource extends IOException {
        private static final long serialVersionUID = 1L;
    }

    private RangeDownload() {}

    static Result fetch(String url, Map<String, String> headers, OutputStream out, AtomicBoolean stop, boolean patient, Progress progress)
        throws IOException {
        Result r = new Result();
        long total = -1;
        boolean ranged = true;
        long told = 0;
        byte[] buffer = new byte[64 * 1024];

        while (total < 0 || r.bytes < total) {
            if (stop.get()) throw new Stopped();
            long from = r.bytes;
            long end = from + chunk - 1;
            if (total > 0) end = Math.min(end, total - 1);
            HttpURLConnection http = (HttpURLConnection) new URL(url).openConnection();
            http.setInstanceFollowRedirects(true);
            http.setConnectTimeout(20000);
            http.setReadTimeout(readTimeoutMs);
            for (Map.Entry<String, String> h : headers.entrySet()) http.setRequestProperty(h.getKey(), h.getValue());
            if (ranged) http.setRequestProperty("Range", "bytes=" + from + "-" + end);
            long got = 0;
            boolean again = false;
            try {
                int code = http.getResponseCode();
                // Asked past the end of a stream whose length wasn't said: it's all there.
                if (code == 416 && from > 0 && total < 0) break;
                if (code != 200 && code != 206) throw new IOException("HTTP " + code);
                String type = http.getContentType() == null ? "" : http.getContentType().toLowerCase(Locale.ROOT);
                // An error page answered with 200 (a captive portal, a proxy): not a song.
                if (type.startsWith("text/") || type.contains("json")) throw new IOException("Not audio: " + type);
                if (r.contentType == null && !type.isEmpty()) r.contentType = http.getContentType();
                if (code == 206) {
                    long whole = totalOf(http.getHeaderField("Content-Range"));
                    if (whole > 0) total = whole;
                } else if (from > 0) {
                    // Pieces until now, the whole file this time: it can't go on from the middle.
                    throw new IOException("The server stopped answering ranges");
                } else {
                    ranged = false;
                    total = http.getContentLengthLong();
                }
                long windowStart = System.currentTimeMillis();
                long windowBytes = 0;
                try (InputStream in = http.getInputStream()) {
                    int n;
                    while ((n = in.read(buffer)) > 0) {
                        if (stop.get()) throw new Stopped();
                        out.write(buffer, 0, n);
                        if (r.headLength < r.head.length) {
                            int take = Math.min(n, r.head.length - r.headLength);
                            System.arraycopy(buffer, 0, r.head, r.headLength, take);
                            r.headLength += take;
                        }
                        r.bytes += n;
                        got += n;
                        windowBytes += n;
                        long now = System.currentTimeMillis();
                        if (now - told > 400) {
                            told = now;
                            progress.on(r.bytes, total);
                        }
                        if (now - windowStart >= slowMs) {
                            boolean crawling = windowBytes * 1000 / (now - windowStart) < slowBytesPerSecond;
                            if (crawling && ranged && (!patient || r.reconnects < maxReconnects)) {
                                again = true;
                                break;
                            }
                            windowStart = now;
                            windowBytes = 0;
                        }
                    }
                }
            } catch (SocketTimeoutException | SocketException e) {
                // A piece that stalled or broke: asked again from where it got to.
                if (!ranged) throw e;
                again = true;
            } finally {
                http.disconnect();
            }

            if (!ranged) {
                if (total > 0 && r.bytes < total) throw new IOException("Cut short: " + r.bytes + " of " + total);
                break;
            }
            if (again) {
                r.reconnects += 1;
                if (r.reconnects > maxReconnects && !patient) throw new SlowSource();
                continue;
            }
            if (got == 0) {
                if (total < 0 && from > 0) break; // nothing past the end
                throw new IOException("Nothing at " + from);
            }
            // The length never said: a piece shorter than asked was the last one.
            if (total < 0 && got < end - from + 1) break;
        }
        progress.on(r.bytes, r.bytes);
        if (total > 0 && r.bytes < total) throw new IOException("Cut short: " + r.bytes + " of " + total);
        return r;
    }

    /** The whole length from "bytes 0-4194303/5234567"; -1 when it says "*" or nothing. */
    static long totalOf(String contentRange) {
        if (contentRange == null) return -1;
        int slash = contentRange.lastIndexOf('/');
        if (slash < 0) return -1;
        try {
            return Long.parseLong(contentRange.substring(slash + 1).trim());
        } catch (NumberFormatException e) {
            return -1;
        }
    }
}
