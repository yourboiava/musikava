package app.musikava.android;

import android.app.PictureInPictureParams;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Rational;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;
import androidx.annotation.RequiresApi;
import com.getcapacitor.BridgeActivity;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends BridgeActivity {

    /** Started by PlaybackService for Android Auto: the page loads (library, player) without covering the phone. */
    static final String EXTRA_BACKGROUND = "app.musikava.android.background";

    private static final Pattern LINK = Pattern.compile("https?://\\S+");

    /** A video playing in the page (MusikavaPlaybackPlugin.setVideo): leaving the app shrinks it to a window. */
    private boolean videoPlaying = false;

    @RequiresApi(Build.VERSION_CODES.O)
    private PictureInPictureParams pipParams() {
        PictureInPictureParams.Builder b = new PictureInPictureParams.Builder().setAspectRatio(new Rational(16, 9));
        // Android 12 and later go into the window on their own, smoothly, from the home gesture too.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) b.setAutoEnterEnabled(videoPlaying);
        return b.build();
    }

    void videoChanged(boolean on) {
        videoPlaying = on;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                setPictureInPictureParams(pipParams());
            } catch (IllegalStateException | IllegalArgumentException ignored) {
                // Picture-in-picture turned off for the app in the system settings.
            }
        }
    }

    /** Home or Recents with a video on (before Android 12, which does it from the params): the video in a window. */
    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (!videoPlaying || Build.VERSION.SDK_INT < Build.VERSION_CODES.O || Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) return;
        try {
            enterPictureInPictureMode(pipParams());
        } catch (IllegalStateException | IllegalArgumentException ignored) {
            // Not allowed for the app (system settings): the video stops as before.
        }
    }

    /** The page shows only the video while in the window (components/Video.tsx, PipVideo). */
    @Override
    public void onPictureInPictureModeChanged(boolean inPip, Configuration newConfig) {
        super.onPictureInPictureModeChanged(inPip, newConfig);
        if (bridge != null) bridge.triggerWindowJSEvent("musikavaPip", "{\"on\":" + inPip + "}");
    }

    /**
     * Share > Musikava sends text ("https://youtu.be/..." or a title and a link): turned into the same intent as a link
     * opened with Musikava, which the App plugin hands to the page (appUrlOpen, getLaunchUrl). The page plays it.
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

    @Override
    protected void onNewIntent(Intent intent) {
        shareAsLink(intent);
        super.onNewIntent(intent);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        shareAsLink(getIntent());
        forgetPlayedLink(getIntent(), savedInstanceState != null);
        registerPlugin(MusikavaPlaybackPlugin.class);
        registerPlugin(MusikavaAudioPlugin.class);
        registerPlugin(MusikavaDevicePlugin.class);
        registerPlugin(MusikavaStoragePlugin.class);
        registerPlugin(MusikavaLanPlugin.class);
        super.onCreate(savedInstanceState);
        // Downloaded songs play from the folder picked for them, seekable (see MediaWebViewClient).
        bridge.setWebViewClient(new MediaWebViewClient(bridge));
        // The page keeps working with the screen off: while the phone controls another device it plays nothing itself,
        // and a page out of sight was held back, so the lock screen kept the old track until the app was opened again.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            bridge.getWebView().setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        }
        // Draw behind the status and navigation bars on every Android version; the page pads itself
        // (env(safe-area-inset-*)) and the SystemBars plugin keeps the icons readable for the theme.
        EdgeToEdge.enable(this, SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT));
        // Only that first start: the page restored later (or reopened from the recent apps) shows normally.
        if (savedInstanceState == null && getIntent() != null && getIntent().getBooleanExtra(EXTRA_BACKGROUND, false)) {
            getIntent().removeExtra(EXTRA_BACKGROUND);
            moveTaskToBack(true);
        }
    }
}
