package app.musike.android;

import android.app.KeyguardManager;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.WindowManager;
import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;
import com.getcapacitor.BridgeActivity;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends BridgeActivity {

    /** Started by PlaybackService for Android Auto: the page loads (library, player) without covering the phone. */
    static final String EXTRA_BACKGROUND = "app.musike.android.background";
    /**
     * Started for Android Auto with the phone locked (PlaybackService.openOverLockScreen): it shows over the lock
     * screen until the music starts, then the lock screen comes back and the app goes on behind it.
     */
    static final String EXTRA_OVER_LOCK = "app.musike.android.overLock";
    /** At most this long over the lock screen, music or not. */
    private static final long OVER_LOCK_MAX_MS = 45_000;
    /** The music has started: this long more, so the first seconds don't stumble on the switch. */
    private static final long AFTER_MUSIC_MS = 1500;

    private static final Handler main = new Handler(Looper.getMainLooper());
    /** The app shown over the lock screen for the car, if it is. */
    private static MainActivity overLock;
    private static final Runnable leave = MainActivity::leaveLockScreen;

    private static final Pattern LINK = Pattern.compile("https?://\\S+");

    /**
     * Share > Musike sends text ("https://youtu.be/..." or a title and a link): turned into the same intent as a link
     * opened with Musike, which the App plugin hands to the page (appUrlOpen, getLaunchUrl). The page plays it.
     */
    private static void shareAsLink(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        Matcher link = LINK.matcher(text == null ? "" : text);
        if (!link.find()) return;
        intent.setAction(Intent.ACTION_VIEW);
        intent.setData(Uri.parse(link.group()));
    }

    /** Reopened from the recent apps, or restored after Android closed it: the link it was opened with has played. */
    private static void forgetPlayedLink(Intent intent, boolean restored) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) return;
        if (!restored && (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0) return;
        intent.setAction(Intent.ACTION_MAIN);
        intent.setData(null);
    }

    /** Opened for the car with the phone locked: shown over the lock screen (see EXTRA_OVER_LOCK). */
    private boolean showOverLock(Intent intent) {
        if (intent == null || !intent.getBooleanExtra(EXTRA_OVER_LOCK, false)) return false;
        intent.removeExtra(EXTRA_OVER_LOCK);
        if (Build.VERSION.SDK_INT >= 27) setShowWhenLocked(true);
        else getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
        overLock = this;
        main.removeCallbacks(leave);
        main.postDelayed(leave, OVER_LOCK_MAX_MS);
        PlaybackService.log("app over the lock screen for the car, until the music starts");
        return true;
    }

    /** The music started (or it took too long): the lock screen comes back, the app plays on behind it. */
    static void leaveLockScreen() {
        main.removeCallbacks(leave);
        MainActivity activity = overLock;
        overLock = null;
        if (activity == null || activity.isFinishing()) return;
        if (Build.VERSION.SDK_INT >= 27) activity.setShowWhenLocked(false);
        else activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
        KeyguardManager keyguard = (KeyguardManager) activity.getSystemService(KEYGUARD_SERVICE);
        // Unlocked meanwhile: the person is using the phone, the app stays where it is.
        if (keyguard != null && keyguard.isKeyguardLocked()) activity.moveTaskToBack(true);
        PlaybackService.log("lock screen back, the app goes on behind it");
    }

    /** Called as music starts playing (PlaybackService): over the lock screen, it can leave in a moment. */
    static void musicStarted() {
        if (overLock == null) return;
        main.removeCallbacks(leave);
        main.postDelayed(leave, AFTER_MUSIC_MS);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        shareAsLink(intent);
        showOverLock(intent);
        super.onNewIntent(intent);
    }

    @Override
    public void onDestroy() {
        if (overLock == this) {
            overLock = null;
            main.removeCallbacks(leave);
        }
        super.onDestroy();
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        shareAsLink(getIntent());
        forgetPlayedLink(getIntent(), savedInstanceState != null);
        registerPlugin(MusikePlaybackPlugin.class);
        registerPlugin(MusikeAudioPlugin.class);
        registerPlugin(MusikeDevicePlugin.class);
        registerPlugin(MusikeStoragePlugin.class);
        super.onCreate(savedInstanceState);
        // Downloaded songs play from the folder picked for them, seekable (see MediaWebViewClient).
        bridge.setWebViewClient(new MediaWebViewClient(bridge));
        // Draw behind the status and navigation bars on every Android version; the page pads itself
        // (env(safe-area-inset-*)) and the SystemBars plugin keeps the icons readable for the theme.
        EdgeToEdge.enable(this, SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT));
        // Only that first start: the page restored later (or reopened from the recent apps) shows normally. Over the
        // lock screen it stays in front until the music starts (it would be hidden by the lock screen anyway).
        if (savedInstanceState == null && getIntent() != null && getIntent().getBooleanExtra(EXTRA_BACKGROUND, false)) {
            getIntent().removeExtra(EXTRA_BACKGROUND);
            if (!showOverLock(getIntent())) moveTaskToBack(true);
        }
    }
}
