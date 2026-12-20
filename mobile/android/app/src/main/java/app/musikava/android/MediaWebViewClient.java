package app.musikava.android;

import android.content.ContentResolver;
import android.content.UriPermission;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.util.Base64;
import android.net.http.SslError;
import android.webkit.SslErrorHandler;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import java.io.FileInputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * The page plays a downloaded file (or one of the person's own) from https://localhost/_musikava_media/<the file's
 * uri, base64url>/<name>: served from the folder picked for the downloads, with real Range answers, so seeking
 * anywhere in a long track works (Capacitor's own content:// serving always starts at the top). Only files under a
 * folder the app was given access to.
 */
public class MediaWebViewClient extends BridgeWebViewClient {

    static final String PREFIX = "/_musikava_media/";
    private final Bridge bridge;

    public MediaWebViewClient(Bridge bridge) {
        super(bridge);
        this.bridge = bridge;
    }

    /** A Musikava desktop app's own certificate, its fingerprint confirmed when connecting (Pins): accepted. */
    @Override
    public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
        if (Pins.isPinned(Pins.derOf(error.getCertificate()))) handler.proceed();
        else super.onReceivedSslError(view, handler, error);
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri url = request.getUrl();
        String path = url.getPath();
        if (path == null || !path.startsWith(PREFIX) || !bridge.getHost().equals(url.getHost())) {
            return super.shouldInterceptRequest(view, request);
        }
        try {
            String rest = path.substring(PREFIX.length());
            int slash = rest.indexOf('/');
            String encoded = slash < 0 ? rest : rest.substring(0, slash);
            String name = slash < 0 ? "" : rest.substring(slash + 1);
            Uri file = Uri.parse(new String(Base64.decode(encoded, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING), StandardCharsets.UTF_8));
            if (!allowed(file)) return status(403);
            return serve(file, name, request.getRequestHeaders());
        } catch (Exception e) {
            return status(404);
        }
    }

    /** Only documents under a folder picked for Musikava (a persisted permission). */
    private boolean allowed(Uri file) {
        if (!"content".equals(file.getScheme())) return false;
        String doc = file.toString();
        for (UriPermission p : resolver().getPersistedUriPermissions()) {
            if (!p.isReadPermission()) continue;
            // content://<authority>/tree/<tree id>  ->  content://<authority>/tree/<tree id>/document/<doc id>
            if (doc.startsWith(p.getUri().toString() + "/document/")) return true;
        }
        return false;
    }

    private WebResourceResponse serve(Uri file, String name, Map<String, String> headers) throws IOException {
        ParcelFileDescriptor fd = resolver().openFileDescriptor(file, "r");
        if (fd == null) return status(404);
        long size = fd.getStatSize();
        FileInputStream in = new FileInputStream(fd.getFileDescriptor());
        String range = headers.get("Range");
        if (range == null) range = headers.get("range");
        long start = 0;
        long end = size - 1;
        boolean partial = false;
        if (range != null && range.startsWith("bytes=") && size > 0) {
            String[] parts = range.substring(6).split("-", 2);
            try {
                String from = parts[0].trim();
                String to = parts.length > 1 ? parts[1].trim() : "";
                if (from.isEmpty()) {
                    // bytes=-N: the last N bytes (an MP4's index at its end)
                    if (to.isEmpty()) throw new NumberFormatException();
                    start = Math.max(0, size - Long.parseLong(to));
                } else {
                    start = Long.parseLong(from);
                    if (!to.isEmpty()) end = Math.min(Long.parseLong(to), size - 1);
                }
                partial = true;
            } catch (NumberFormatException ignored) {
                // a range not understood: the whole file
            }
        }
        if (start > end || start >= size) {
            in.close();
            fd.close();
            Map<String, String> h = new HashMap<>();
            h.put("Content-Range", "bytes */" + size);
            return new WebResourceResponse(mimeOf(name), null, 416, "Range Not Satisfiable", h, null);
        }
        // The stream goes from the file's top: WebView skips to the range's start itself (InputStreamReader::Seek,
        // sized by available()), so a stream already moved there was skipped twice and any range past its own
        // length failed ("Failed to fetch", seeks far into a track, an MP4's index at its end).
        long length = end - start + 1;
        Map<String, String> h = new HashMap<>();
        h.put("Accept-Ranges", "bytes");
        h.put("Content-Length", String.valueOf(length));
        h.put("Cache-Control", "no-store");
        if (partial) h.put("Content-Range", "bytes " + start + "-" + end + "/" + size);
        InputStream body = new Limited(in, end + 1, fd);
        return new WebResourceResponse(mimeOf(name), null, partial ? 206 : 200, partial ? "Partial Content" : "OK", h, body);
    }

    private ContentResolver resolver() {
        return bridge.getContext().getContentResolver();
    }

    private static WebResourceResponse status(int code) {
        return new WebResourceResponse("text/plain", "utf-8", code, code == 403 ? "Forbidden" : "Not Found", new HashMap<>(), null);
    }

    private static String mimeOf(String name) {
        String n = name.toLowerCase(Locale.ROOT);
        if (n.endsWith(".webm")) return "audio/webm";
        if (n.endsWith(".mp3")) return "audio/mpeg";
        if (n.endsWith(".ogg") || n.endsWith(".oga") || n.endsWith(".opus")) return "audio/ogg";
        if (n.endsWith(".flac")) return "audio/flac";
        if (n.endsWith(".wav")) return "audio/wav";
        if (n.endsWith(".aac")) return "audio/aac";
        return "audio/mp4";
    }

    /** At most `left` bytes of `in`; closes the file with the stream. */
    private static class Limited extends FilterInputStream {
        private long left;
        private final ParcelFileDescriptor fd;

        Limited(InputStream in, long left, ParcelFileDescriptor fd) {
            super(in);
            this.left = left;
            this.fd = fd;
        }

        @Override
        public int read() throws IOException {
            if (left <= 0) return -1;
            int b = super.read();
            if (b >= 0) left--;
            return b;
        }

        @Override
        public int read(byte[] buffer, int offset, int count) throws IOException {
            if (left <= 0) return -1;
            int n = super.read(buffer, offset, (int) Math.min(count, left));
            if (n > 0) left -= n;
            return n;
        }

        @Override
        public long skip(long n) throws IOException {
            long skipped = super.skip(Math.min(n, Math.max(0, left)));
            if (skipped > 0) left -= skipped;
            return skipped;
        }

        /** WebView takes this as the stream's whole size: a document's own may say 0. */
        @Override
        public int available() {
            return (int) Math.min(Math.max(0, left), Integer.MAX_VALUE);
        }

        @Override
        public void close() throws IOException {
            try {
                super.close();
            } finally {
                fd.close();
            }
        }
    }
}
