package app.musikava.android;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.util.Base64;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Comparator;
import java.util.Locale;

/**
 * Covers for Android Auto's lists. The car shows a list item's picture only from a content:// address, so each cover
 * is served here: content://<package>.art/<the image's https address, base64url>, fetched once and kept in the cache.
 * The car's app reads it from another process, so the provider is exported: only YouTube's image hosts are fetched,
 * never an address another app could pick.
 */
public class ArtProvider extends ContentProvider {
    private static String authority = "";
    /** Covers kept, the oldest deleted past this many. */
    private static final int KEPT = 400;

    @Override
    public boolean onCreate() {
        authority = getContext().getPackageName() + ".art";
        return true;
    }

    /** The car's address for an image, or null when it isn't one of YouTube's (a file of your own, say). */
    static Uri uriFor(String url) {
        if (url == null || authority.isEmpty() || !allowed(url)) return null;
        String path = Base64.encodeToString(url.getBytes(StandardCharsets.UTF_8), Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
        return new Uri.Builder().scheme("content").authority(authority).appendPath(path).build();
    }

    static boolean allowed(String url) {
        Uri u = Uri.parse(url);
        String host = u.getHost() == null ? "" : u.getHost().toLowerCase(Locale.ROOT);
        return "https".equals(u.getScheme())
            && (host.endsWith(".ytimg.com") || host.endsWith(".googleusercontent.com") || host.endsWith(".ggpht.com"));
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        String url;
        try {
            url = new String(Base64.decode(uri.getLastPathSegment(), Base64.URL_SAFE), StandardCharsets.UTF_8);
        } catch (RuntimeException e) {
            throw new FileNotFoundException("not a cover");
        }
        if (!allowed(url)) throw new FileNotFoundException("not a cover");
        File dir = new File(getContext().getCacheDir(), "car-art");
        File file = new File(dir, name(url) + ".jpg");
        if (!file.exists()) {
            Bitmap bitmap = PlaybackService.download(url);
            if (bitmap == null) throw new FileNotFoundException("cover not loaded");
            dir.mkdirs();
            File tmp = new File(dir, file.getName() + ".tmp");
            try (FileOutputStream out = new FileOutputStream(tmp)) {
                bitmap.compress(Bitmap.CompressFormat.JPEG, 85, out);
            } catch (Exception e) {
                tmp.delete();
                throw new FileNotFoundException("cover not kept");
            }
            if (!tmp.renameTo(file)) tmp.delete();
            prune(dir);
        }
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    private static String name(String url) {
        try {
            byte[] hash = MessageDigest.getInstance("SHA-1").digest(url.getBytes(StandardCharsets.UTF_8));
            StringBuilder s = new StringBuilder();
            for (byte b : hash) s.append(String.format(Locale.ROOT, "%02x", b));
            return s.toString();
        } catch (Exception e) {
            return Integer.toHexString(url.hashCode());
        }
    }

    private static void prune(File dir) {
        File[] files = dir.listFiles();
        if (files == null || files.length <= KEPT) return;
        Arrays.sort(files, Comparator.comparingLong(File::lastModified));
        for (int i = 0; i < files.length - KEPT; i++) files[i].delete();
    }

    @Override
    public String getType(Uri uri) {
        return "image/jpeg";
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        return null;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        return null;
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        return 0;
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        return 0;
    }
}
