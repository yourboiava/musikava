package app.musikava.android;

import android.content.Context;
import android.graphics.PixelFormat;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;

/**
 * Opening Musikava from the background (Android Auto asking for it with the app closed). Android lets an app do that
 * when it has a window on screen, or "display over other apps" granted; recent versions are stricter about the
 * second (from Android 15 a foreground service, for one, needs the overlay window actually showing). So, when the
 * permission is there and the screen is unlocked, a 1-pixel transparent window shows for a few seconds around the
 * start: the app then has a window on screen, which every version accepts. With the phone locked an overlay doesn't
 * show (it would sit under the lock screen): the permission alone has to do.
 */
final class BackgroundStart {

    private static final long SHOWN_MS = 4000;
    private static final long WAIT_MS = 1500;

    private BackgroundStart() {}

    static void run(Context context, boolean locked, Runnable start) {
        Context app = context.getApplicationContext();
        if (locked || Build.VERSION.SDK_INT < 26 || !Settings.canDrawOverlays(app)) {
            start.run();
            return;
        }
        WindowManager windows = (WindowManager) app.getSystemService(Context.WINDOW_SERVICE);
        Handler main = new Handler(Looper.getMainLooper());
        main.post(() -> {
            boolean[] done = { false };
            Runnable once = () -> {
                if (done[0]) return;
                done[0] = true;
                start.run();
            };
            View dot = new View(app) {
                @Override
                protected void onWindowVisibilityChanged(int visibility) {
                    super.onWindowVisibilityChanged(visibility);
                    // On screen: the start counts as coming from a visible app.
                    if (visibility == VISIBLE) main.postDelayed(once, 100);
                }
            };
            WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                1,
                1,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                    | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
                    | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                PixelFormat.TRANSLUCENT
            );
            params.gravity = Gravity.TOP | Gravity.START;
            try {
                windows.addView(dot, params);
            } catch (RuntimeException e) {
                once.run();
                return;
            }
            // Never shown (a system that hides overlays): started anyway.
            main.postDelayed(once, WAIT_MS);
            main.postDelayed(() -> {
                try {
                    windows.removeView(dot);
                } catch (RuntimeException ignored) {
                    // already gone
                }
            }, SHOWN_MS);
        });
    }
}
