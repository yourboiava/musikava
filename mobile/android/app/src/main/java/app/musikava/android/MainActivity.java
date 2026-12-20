package app.musikava.android;

import android.app.PictureInPictureParams;
import android.app.RemoteAction;
import android.graphics.drawable.Icon;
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
import java.util.Arrays;
import java.util.List;
import java.util.regex.Pattern;

public class MainActivity extends BridgeActivity {

    /** Started by PlaybackService for Android Auto: the page loads (library, player) without covering the phone. */
    static final String EXTRA_BACKGROUND = "app.musikava.android.background";

    private static final Pattern LINK = Pattern.compile("https?://\\S+");

    /** A video playing in the page (MusikavaPlaybackPlugin.setVideo): leaving the app shrinks it to a window. */
    private boolean videoPlaying = false;

    @RequiresApi(Build.VERSION_CODES.O)
    private PictureInPictureParams pipParams() {
        PictureInPictureParams.Builder b = new PictureInPictureParams.Builder().setAspectRatio(new Rational(16, 9)).setActions(pipActions());
        // Android 12 and later go into the window on their own, smoothly, from the home gesture too.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) b.setAutoEnterEnabled(videoPlaying);
        return b.build();
    }

    /**
     * The window's buttons: previous, -10 s, play or pause, +10 s, next. Most phones allow only 3 there: then -10 s,
     * play or pause, +10 s (previous and next stay in the notification and on the lock screen).
     */
    @RequiresApi(Build.VERSION_CODES.O)
    private List<RemoteAction> pipActions() {
        RemoteAction previous = pipAction(R.drawable.ic_media_previous, R.string.playback_previous, "previous");
        RemoteAction back = pipAction(R.drawable.ic_media_back10, R.string.playback_back10, PlaybackService.SKIP_BACK);
        RemoteAction playPause = videoPlaying
            ? pipAction(R.drawable.ic_media_pause, R.string.playback_pause, "pause")
            : pipAction(R.drawable.ic_media_play, R.string.playback_play, "play");
        RemoteAction forward = pipAction(R.drawable.ic_media_forward10, R.string.playback_forward10, PlaybackService.SKIP_FORWARD);
        RemoteAction next = pipAction(R.drawable.ic_media_next, R.string.playback_next, "next");
        return getMaxNumPictureInPictureActions() >= 5
            ? Arrays.asList(previous, back, playPause, forward, next)
            : Arrays.asList(back, playPause, forward);
    }

    @RequiresApi(Build.VERSION_CODES.O)
    private RemoteAction pipAction(int icon, int label, String name) {
        String text = getString(label);
        return new RemoteAction(Icon.createWithResource(this, icon), text, text, PlaybackService.command(this, name));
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
     * On screen or not (the video window counts as on screen until it's closed): the page plays a video as audio while
     * out of sight (player.ts), since the web view stops a video it doesn't show. Told at once, not left to the page's
     * own visibility: once its music stopped, a phone may freeze the app in the background before a timer goes off.
     */
    @Override
    public void onStart() {
        super.onStart();
        if (bridge != null) bridge.triggerWindowJSEvent("musikavaSight", "{\"visible\":true}");
    }

    @Override
    public void onStop() {
        super.onStop();
        if (bridge != null) bridge.triggerWindowJSEvent("musikavaSight", "{\"visible\":false}");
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
        Pins.install(this);
        shareAsLink(getIntent());
        forgetPlayedLink(getIntent(), savedInstanceState != null);
        registerPlugin(MusikavaPlaybackPlugin.class);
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
