package app.musikava.android;

import android.content.BroadcastReceiver;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

/**
 * Whether the phone shows the app in a car (Android Auto). Asked to Android Auto itself, the way the Car App Library
 * does (its content provider "androidx.car.app.connection" and its broadcast when that changes); where it doesn't
 * answer, the car's media browser connecting to PlaybackService and letting go counts instead. The page plays music
 * only while it's true (see the player's inCar): no video in the car.
 */
final class CarLink {

    interface Listener {
        void onChange(boolean connected);
    }

    private static final String AUTHORITY = "androidx.car.app.connection";
    private static final String STATE = "CarConnectionState";
    private static final String UPDATED = "androidx.car.app.connection.action.CAR_CONNECTION_UPDATED";
    private static final int NOT_CONNECTED = 0;

    static Listener listener;
    private static boolean connected;
    /** Android Auto answered at least once: from then on its answer counts, not the media browser's. */
    private static boolean answered;
    private static Context app;
    private static BroadcastReceiver receiver;
    private static final Handler main = new Handler(Looper.getMainLooper());

    private CarLink() {}

    static boolean connected() {
        return connected;
    }

    /** From the page's start: Android Auto asked now, and again whenever it says something changed. */
    static void watch(Context context) {
        app = context.getApplicationContext();
        if (receiver == null) {
            receiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context c, Intent intent) {
                    ask();
                }
            };
            IntentFilter filter = new IntentFilter(UPDATED);
            try {
                // Sent by Android Auto, another app; all it does here is ask Android Auto again.
                if (Build.VERSION.SDK_INT >= 33) app.registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED);
                else app.registerReceiver(receiver, filter);
            } catch (RuntimeException e) {
                receiver = null;
            }
        }
        ask();
    }

    static void unwatch() {
        if (receiver == null || app == null) return;
        try {
            app.unregisterReceiver(receiver);
        } catch (RuntimeException ignored) {
            // already gone
        }
        receiver = null;
    }

    /** The car's media browser connected (true) or let go (false): Android Auto asked again, or this counts. */
    static void browserSays(Context context, boolean on) {
        if (app == null) app = context.getApplicationContext();
        if (answered) ask();
        else set(on, "the car's media browser");
    }

    /** Android Auto's answer, read off the main thread (another app's provider), told on the main thread. */
    private static void ask() {
        Context context = app;
        if (context == null) return;
        new Thread(() -> {
            int type = query(context);
            main.post(() -> {
                if (type < 0) return; // Android Auto not installed, or not answering
                answered = true;
                // 2: projected (Android Auto); 1: running in the car itself (Android Automotive).
                set(type != NOT_CONNECTED, "Android Auto");
            });
        }, "musikava-car-link").start();
    }

    private static int query(Context context) {
        Uri uri = new Uri.Builder().scheme(ContentResolver.SCHEME_CONTENT).authority(AUTHORITY).build();
        try (Cursor cursor = context.getContentResolver().query(uri, new String[] { STATE }, null, null, null)) {
            if (cursor == null || !cursor.moveToNext()) return -1;
            int column = cursor.getColumnIndex(STATE);
            return column < 0 ? -1 : cursor.getInt(column);
        } catch (RuntimeException e) {
            return -1;
        }
    }

    private static void set(boolean on, String from) {
        if (on == connected) return;
        connected = on;
        PlaybackService.log(on ? "in the car (" + from + "): music only, no video" : "out of the car (" + from + ")");
        if (listener != null) listener.onChange(on);
    }
}
