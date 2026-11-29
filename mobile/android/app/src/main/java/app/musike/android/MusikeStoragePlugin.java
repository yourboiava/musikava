package app.musike.android;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.UriPermission;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.os.StatFs;
import android.provider.DocumentsContract;
import android.system.Os;
import android.system.StructStatVfs;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * The folder the downloads go to (web/src/native/downloads.ts): any folder the person picks with Android's own picker,
 * on the phone or on the SD card, kept across restarts (a persisted permission). Everything goes through the Storage
 * Access Framework, so no storage permission is needed and the files stay visible and outlive the app.
 *
 * Paths are relative to the picked folder ("Musike/Artist/Album/01 - Title.m4a"). The page plays a file through
 * MediaWebViewClient (/_musike_media/...), which serves it with proper Range answers.
 */
@CapacitorPlugin(name = "MusikeStorage")
public class MusikeStoragePlugin extends Plugin {

    private static final String DIR_MIME = DocumentsContract.Document.MIME_TYPE_DIR;
    /** Files are made with this type so that the provider keeps the name as given (no extension of its own). */
    private static final String RAW_MIME = "application/octet-stream";
    private static final int MAX_LISTED = 20000;
    private static final String[] AUDIO = { "mp3", "m4a", "aac", "flac", "ogg", "oga", "opus", "wav", "webm", "mp4", "alac" };

    private final ExecutorService io = Executors.newFixedThreadPool(2);
    private final Map<String, AtomicBoolean> stops = new ConcurrentHashMap<>();
    /** Folder document ids already found, by tree and path: walking down a folder each time costs a query per level. */
    private final Map<String, String> folders = new ConcurrentHashMap<>();

    // ---- The folder -------------------------------------------------------------------------------------------

    @PluginMethod
    public void pickFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION |
            Intent.FLAG_GRANT_WRITE_URI_PERMISSION |
            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION |
            Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
        );
        startActivityForResult(call, intent, "folderPicked");
    }

    @ActivityCallback
    private void folderPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            call.resolve(new JSObject());
            return;
        }
        Uri tree = data.getData();
        try {
            resolver().takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        } catch (SecurityException e) {
            call.reject("No access to this folder", "no_access");
            return;
        }
        JSObject r = new JSObject();
        r.put("tree", tree.toString());
        r.put("name", displayName(DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))));
        call.resolve(r);
    }

    /** Whether the folder can still be written to (the permission is gone if the SD card was swapped, for one). */
    @PluginMethod
    public void canWrite(PluginCall call) {
        String tree = call.getString("tree", "");
        JSObject r = new JSObject();
        r.put("ok", writable(tree));
        call.resolve(r);
    }

    /** Free space on the volume the folder is on, in bytes (null when it can't be told). */
    @PluginMethod
    public void freeBytes(PluginCall call) {
        String tree = call.getString("tree", "");
        String probe = call.getString("probe", "");
        io.execute(() -> {
            JSObject r = new JSObject();
            try {
                Uri tu = Uri.parse(tree);
                Long free = null;
                String id = probe.isEmpty() ? null : find(tu, probe);
                if (id != null) {
                    try (ParcelFileDescriptor fd = resolver().openFileDescriptor(DocumentsContract.buildDocumentUriUsingTree(tu, id), "r")) {
                        StructStatVfs st = Os.fstatvfs(fd.getFileDescriptor());
                        free = st.f_bavail * st.f_frsize;
                    } catch (Exception ignored) {
                        // try the volume below
                    }
                }
                if (free == null) free = volumeFree(tu);
                if (free == null) r.put("bytes", JSObject.NULL);
                else r.put("bytes", (long) free);
                call.resolve(r);
            } catch (Exception e) {
                r.put("bytes", JSObject.NULL);
                call.resolve(r);
            }
        });
    }

    // ---- Downloads --------------------------------------------------------------------------------------------

    /**
     * Downloads `url` into `dir`/`name` (+ the extension its type calls for), as `name`.part until it's whole: a cut
     * download never passes for a song. Progress comes as "progress" events ({id, bytes, total}).
     */
    @PluginMethod
    public void download(PluginCall call) {
        final String id = call.getString("id", "");
        final String tree = call.getString("tree", "");
        final String dir = call.getString("dir", "");
        final String name = clean(call.getString("name", "track"));
        final String url = call.getString("url", "");
        final JSObject headers = call.getObject("headers", new JSObject());
        final AtomicBoolean stop = new AtomicBoolean(false);
        stops.put(id, stop);
        io.execute(() -> {
            Uri part = null;
            HttpURLConnection http = null;
            try {
                Uri tu = Uri.parse(tree);
                String folder = mkdirs(tu, dir);
                http = (HttpURLConnection) new URL(url).openConnection();
                http.setInstanceFollowRedirects(true);
                http.setConnectTimeout(20000);
                http.setReadTimeout(30000);
                Iterator<String> keys = headers.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    http.setRequestProperty(k, headers.getString(k));
                }
                int code = http.getResponseCode();
                if (code != 200 && code != 206) throw new IOException("HTTP " + code);
                String type = http.getContentType() == null ? "" : http.getContentType().toLowerCase(Locale.ROOT);
                // An error page answered with 200 (a captive portal, a proxy): not a song.
                if (type.startsWith("text/") || type.contains("json")) throw new IOException("Not audio: " + type);
                String mime = mimeOf(http.getContentType(), url);
                long total = http.getContentLengthLong();

                Uri parent = DocumentsContract.buildDocumentUriUsingTree(tu, folder);
                String old = child(tu, folder, name + ".part");
                if (old != null) DocumentsContract.deleteDocument(resolver(), DocumentsContract.buildDocumentUriUsingTree(tu, old));
                part = DocumentsContract.createDocument(resolver(), parent, RAW_MIME, name + ".part");
                if (part == null) throw new IOException("Can't create the file");

                long bytes = 0;
                long told = 0;
                byte[] head = new byte[12];
                int headLength = 0;
                try (InputStream in = http.getInputStream(); OutputStream out = resolver().openOutputStream(part, "w")) {
                    if (out == null) throw new IOException("Can't write the file");
                    byte[] buffer = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(buffer)) > 0) {
                        if (stop.get()) throw new Stopped();
                        out.write(buffer, 0, n);
                        if (headLength < head.length) {
                            int take = Math.min(n, head.length - headLength);
                            System.arraycopy(buffer, 0, head, headLength, take);
                            headLength += take;
                        }
                        bytes += n;
                        long now = System.currentTimeMillis();
                        if (now - told > 400) {
                            told = now;
                            JSObject p = new JSObject();
                            p.put("id", id);
                            p.put("bytes", bytes);
                            p.put("total", total);
                            notifyListeners("progress", p);
                        }
                    }
                }
                if (total > 0 && bytes < total) throw new IOException("Cut short: " + bytes + " of " + total);
                // What the bytes say beats what the headers said: the extension players go by.
                String sniffed = sniff(head, headLength);
                if (sniffed != null) mime = sniffed;
                String finalName = name + "." + extensionOf(mime);

                // In place of an earlier copy, under its real name.
                String existing = child(tu, folder, finalName);
                if (existing != null) DocumentsContract.deleteDocument(resolver(), DocumentsContract.buildDocumentUriUsingTree(tu, existing));
                Uri done = DocumentsContract.renameDocument(resolver(), part, finalName);
                if (done == null) done = part;
                part = null;

                JSObject r = new JSObject();
                r.put("uri", done.toString());
                r.put("path", dir.isEmpty() ? finalName : dir + "/" + finalName);
                r.put("bytes", bytes);
                r.put("mime", mime);
                call.resolve(r);
            } catch (Stopped e) {
                call.reject("Cancelled", "cancelled");
            } catch (IOException e) {
                folders.clear(); // a folder removed by hand meanwhile: found again next time
                String why = e.getMessage() == null ? "" : e.getMessage();
                call.reject(why, why.contains("ENOSPC") || why.toLowerCase(Locale.ROOT).contains("no space") ? "no_space" : "failed");
            } catch (Exception e) {
                folders.clear();
                call.reject(String.valueOf(e.getMessage()), "failed");
            } finally {
                if (http != null) http.disconnect();
                if (part != null) {
                    try {
                        DocumentsContract.deleteDocument(resolver(), part);
                    } catch (Exception ignored) {
                        // a half file left behind is cleaned up by the next try of the same track
                    }
                }
                stops.remove(id);
            }
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        AtomicBoolean stop = stops.get(call.getString("id", ""));
        if (stop != null) stop.set(true);
        call.resolve();
    }

    /**
     * A file the app made (by its uri, or its `path` in the tree). Its folder `dir` goes too when nothing is left in
     * it, and so on up, but never `keep` or above it ("Musike"): no empty album folders left behind.
     */
    @PluginMethod
    public void remove(PluginCall call) {
        String uri = call.getString("uri", "");
        String path = call.getString("path", "");
        String tree = call.getString("tree", "");
        String dir = call.getString("dir", "");
        String keep = call.getString("keep", "");
        io.execute(() -> {
            try {
                Uri file = null;
                if (!uri.isEmpty()) {
                    file = Uri.parse(uri);
                } else if (!path.isEmpty()) {
                    Uri tu = Uri.parse(tree);
                    String id = find(tu, path);
                    if (id != null) file = DocumentsContract.buildDocumentUriUsingTree(tu, id);
                }
                if (file != null) DocumentsContract.deleteDocument(resolver(), file);
            } catch (Exception ignored) {
                // gone already
            }
            try {
                Uri tu = Uri.parse(tree);
                String at = dir;
                while (!at.isEmpty() && !at.equals(keep) && at.startsWith(keep.isEmpty() ? "" : keep + "/")) {
                    String id = find(tu, at);
                    if (id == null || hasChildren(tu, id)) break;
                    DocumentsContract.deleteDocument(resolver(), DocumentsContract.buildDocumentUriUsingTree(tu, id));
                    folders.remove(tu.toString() + "/" + at);
                    int slash = at.lastIndexOf('/');
                    at = slash < 0 ? "" : at.substring(0, slash);
                }
            } catch (Exception ignored) {
                // an empty folder left behind is harmless
            }
            call.resolve();
        });
    }

    private boolean hasChildren(Uri tree, String docId) {
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId);
        try (Cursor c = resolver().query(children, new String[] { DocumentsContract.Document.COLUMN_DOCUMENT_ID }, null, null, null)) {
            return c == null || c.moveToNext();
        }
    }

    // ---- Small text files: the index and the playlists (.m3u8) -------------------------------------------------

    @PluginMethod
    public void writeText(PluginCall call) {
        String tree = call.getString("tree", "");
        String path = call.getString("path", "");
        String text = call.getString("text", "");
        io.execute(() -> {
            try {
                Uri tu = Uri.parse(tree);
                int slash = path.lastIndexOf('/');
                String dir = slash < 0 ? "" : path.substring(0, slash);
                String name = slash < 0 ? path : path.substring(slash + 1);
                String folder = mkdirs(tu, dir);
                // Written next to it, then swapped in: never half an index.
                String tmpName = name + ".tmp";
                String stale = child(tu, folder, tmpName);
                if (stale != null) DocumentsContract.deleteDocument(resolver(), DocumentsContract.buildDocumentUriUsingTree(tu, stale));
                Uri tmp = DocumentsContract.createDocument(resolver(), DocumentsContract.buildDocumentUriUsingTree(tu, folder), RAW_MIME, tmpName);
                if (tmp == null) throw new IOException("Can't create " + tmpName);
                try (OutputStream out = resolver().openOutputStream(tmp, "w")) {
                    if (out == null) throw new IOException("Can't write " + tmpName);
                    out.write(text.getBytes(StandardCharsets.UTF_8));
                }
                String existing = child(tu, folder, name);
                if (existing != null) DocumentsContract.deleteDocument(resolver(), DocumentsContract.buildDocumentUriUsingTree(tu, existing));
                DocumentsContract.renameDocument(resolver(), tmp, name);
                call.resolve();
            } catch (Exception e) {
                folders.clear();
                call.reject(String.valueOf(e.getMessage()), "failed");
            }
        });
    }

    @PluginMethod
    public void readText(PluginCall call) {
        String tree = call.getString("tree", "");
        String path = call.getString("path", "");
        io.execute(() -> {
            JSObject r = new JSObject();
            try {
                Uri tu = Uri.parse(tree);
                String id = find(tu, path);
                if (id == null) {
                    r.put("text", JSObject.NULL);
                } else {
                    try (InputStream in = resolver().openInputStream(DocumentsContract.buildDocumentUriUsingTree(tu, id))) {
                        ByteArrayOutputStream all = new ByteArrayOutputStream();
                        byte[] buffer = new byte[16 * 1024];
                        int n;
                        while (in != null && (n = in.read(buffer)) > 0) all.write(buffer, 0, n);
                        r.put("text", all.toString("UTF-8"));
                    }
                }
                call.resolve(r);
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()), "failed");
            }
        });
    }

    // ---- What's in the folder: the audio files, the app's and the person's own ----------------------------------

    @PluginMethod
    public void list(PluginCall call) {
        String tree = call.getString("tree", "");
        io.execute(() -> {
            try {
                Uri tu = Uri.parse(tree);
                JSArray files = new JSArray();
                walk(tu, DocumentsContract.getTreeDocumentId(tu), "", files, 0);
                JSObject r = new JSObject();
                r.put("files", files);
                call.resolve(r);
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()), "failed");
            }
        });
    }

    private void walk(Uri tree, String docId, String path, JSArray out, int depth) {
        if (depth > 12 || out.length() >= MAX_LISTED) return;
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId);
        String[] cols = {
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED,
        };
        List<String[]> dirs = new ArrayList<>();
        try (Cursor c = resolver().query(children, cols, null, null, null)) {
            if (c == null) return;
            while (c.moveToNext() && out.length() < MAX_LISTED) {
                String id = c.getString(0);
                String name = c.getString(1);
                String mime = c.getString(2);
                if (name == null || name.startsWith(".")) continue;
                String p = path.isEmpty() ? name : path + "/" + name;
                if (DIR_MIME.equals(mime)) {
                    dirs.add(new String[] { id, p });
                } else if (isAudio(name, mime)) {
                    JSObject f = new JSObject();
                    f.put("uri", DocumentsContract.buildDocumentUriUsingTree(tree, id).toString());
                    f.put("path", p);
                    f.put("name", name);
                    f.put("size", c.isNull(3) ? 0 : c.getLong(3));
                    f.put("mime", mime == null ? "" : mime);
                    f.put("modified", c.isNull(4) ? 0 : c.getLong(4));
                    out.put(f);
                }
            }
        } catch (Exception ignored) {
            // a folder that can't be read is skipped
        }
        for (String[] d : dirs) walk(tree, d[0], d[1], out, depth + 1);
    }

    // ---- Keeping the app alive while downloading ---------------------------------------------------------------

    /** On: a notification ("Downloading 3 of 40") keeps the downloads going with the app in the background. */
    @PluginMethod
    public void keepAwake(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        String text = call.getString("text", "");
        Context context = getContext();
        try {
            if (on) DownloadService.show(context, text);
            else DownloadService.hide(context);
        } catch (RuntimeException ignored) {
            // refused from the background on recent Android: the downloads go on while the app is open
        }
        call.resolve();
    }

    // ---- Helpers ----------------------------------------------------------------------------------------------

    private ContentResolver resolver() {
        return getContext().getContentResolver();
    }

    private boolean writable(String tree) {
        if (tree == null || tree.isEmpty()) return false;
        for (UriPermission p : resolver().getPersistedUriPermissions()) {
            if (p.getUri().toString().equals(tree) && p.isWritePermission()) return true;
        }
        return false;
    }

    private String displayName(Uri doc) {
        try (Cursor c = resolver().query(doc, new String[] { DocumentsContract.Document.COLUMN_DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) return c.getString(0);
        } catch (Exception ignored) {
            // no name to show
        }
        return "";
    }

    /**
     * Free space on the volume of a folder from the phone's own storage provider ("primary:Music" is the phone,
     * "1A2B-3C4D:Music" an SD card), when no file in it can be asked yet.
     */
    private static Long volumeFree(Uri tree) {
        try {
            String id = DocumentsContract.getTreeDocumentId(tree);
            int colon = id.indexOf(':');
            if (colon < 0) return null;
            String volume = id.substring(0, colon);
            File root = "primary".equalsIgnoreCase(volume) ? Environment.getExternalStorageDirectory() : new File("/storage/" + volume);
            return new StatFs(root.getPath()).getAvailableBytes();
        } catch (Exception e) {
            return null;
        }
    }

    /** The document id of a child of `parentId` named `name`, or null. */
    private String child(Uri tree, String parentId, String name) {
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parentId);
        String[] cols = { DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME };
        try (Cursor c = resolver().query(children, cols, null, null, null)) {
            if (c == null) return null;
            while (c.moveToNext()) {
                if (name.equals(c.getString(1))) return c.getString(0);
            }
        }
        return null;
    }

    /** The document id at `path` under the tree (folders and file), or null. */
    private String find(Uri tree, String path) {
        String id = DocumentsContract.getTreeDocumentId(tree);
        if (path == null || path.isEmpty()) return id;
        for (String part : path.split("/")) {
            if (part.isEmpty()) continue;
            id = child(tree, id, part);
            if (id == null) return null;
        }
        return id;
    }

    /** The folder at `path` under the tree, made where missing: its document id. */
    private String mkdirs(Uri tree, String path) throws IOException {
        String id = DocumentsContract.getTreeDocumentId(tree);
        if (path == null || path.isEmpty()) return id;
        StringBuilder at = new StringBuilder(tree.toString());
        for (String raw : path.split("/")) {
            String part = clean(raw);
            if (part.isEmpty()) continue;
            at.append('/').append(part);
            String key = at.toString();
            String known = folders.get(key);
            if (known != null) {
                id = known;
                continue;
            }
            String found = child(tree, id, part);
            if (found == null) {
                Uri made = DocumentsContract.createDocument(resolver(), DocumentsContract.buildDocumentUriUsingTree(tree, id), DIR_MIME, part);
                if (made == null) throw new IOException("Can't create the folder " + part);
                found = DocumentsContract.getDocumentId(made);
            }
            folders.put(key, found);
            id = found;
        }
        return id;
    }

    /** A name every file system takes (the SD card's FAT too): no / \ : * ? " < > |, no trailing dots or spaces. */
    static String clean(String name) {
        String s = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", " ").replaceAll("\\s+", " ").trim();
        while (s.endsWith(".")) s = s.substring(0, s.length() - 1).trim();
        if (s.length() > 120) s = s.substring(0, 120).trim();
        return s.isEmpty() ? "_" : s;
    }

    private static String mimeOf(String contentType, String url) {
        String m = contentType == null ? "" : contentType.split(";")[0].trim().toLowerCase(Locale.ROOT);
        if (m.startsWith("audio/") || m.startsWith("video/")) return m;
        // googlevideo says it in the URL (mime=audio%2Fwebm)
        int at = url.indexOf("mime=");
        if (at >= 0) {
            String v = Uri.decode(url.substring(at + 5).split("&")[0]).toLowerCase(Locale.ROOT);
            if (v.startsWith("audio/") || v.startsWith("video/")) return v;
        }
        return "audio/mp4";
    }

    /** The type from a file's first bytes, or null when they don't say. */
    static String sniff(byte[] h, int n) {
        if (n >= 4 && (h[0] & 0xff) == 0x1a && (h[1] & 0xff) == 0x45 && (h[2] & 0xff) == 0xdf && (h[3] & 0xff) == 0xa3) return "audio/webm";
        if (n >= 8 && h[4] == 'f' && h[5] == 't' && h[6] == 'y' && h[7] == 'p') return "audio/mp4";
        if (n >= 4 && h[0] == 'O' && h[1] == 'g' && h[2] == 'g' && h[3] == 'S') return "audio/ogg";
        if (n >= 4 && h[0] == 'f' && h[1] == 'L' && h[2] == 'a' && h[3] == 'C') return "audio/flac";
        if (n >= 3 && h[0] == 'I' && h[1] == 'D' && h[2] == '3') return "audio/mpeg";
        return null;
    }

    private static String extensionOf(String mime) {
        if (mime.contains("webm")) return "webm";
        if (mime.contains("mpeg")) return "mp3";
        if (mime.contains("ogg") || mime.contains("opus")) return "ogg";
        if (mime.contains("flac")) return "flac";
        return "m4a";
    }

    private static boolean isAudio(String name, String mime) {
        if (mime != null && mime.startsWith("audio/")) return true;
        int dot = name.lastIndexOf('.');
        if (dot < 0) return false;
        String ext = name.substring(dot + 1).toLowerCase(Locale.ROOT);
        for (String a : AUDIO) if (a.equals(ext)) return true;
        return false;
    }

    /** Thrown to stop a download that was cancelled. */
    private static class Stopped extends IOException {}
}
