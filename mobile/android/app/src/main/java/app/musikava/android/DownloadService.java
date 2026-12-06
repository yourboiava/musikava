package app.musikava.android;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

/**
 * Keeps the app alive while it downloads (web/src/native/downloads.ts drives the downloads, MusikavaStoragePlugin writes
 * them): a quiet notification, "Downloading 3 of 40", for as long as there are some to do. Without it Android may
 * stop the app in the background halfway through a playlist.
 */
public class DownloadService extends Service {

    private static final String TAG = "MusikavaDownloads";
    private static final String CHANNEL = "downloads";
    private static final int NOTIFICATION_ID = 2;
    private static final String EXTRA_TEXT = "text";

    static void show(Context context, String text) {
        Intent intent = new Intent(context, DownloadService.class).putExtra(EXTRA_TEXT, text);
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent);
        else context.startService(intent);
    }

    static void hide(Context context) {
        context.stopService(new Intent(context, DownloadService.class));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String text = intent == null ? "" : intent.getStringExtra(EXTRA_TEXT);
        Notification notification = build(text == null ? "" : text);
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            else startForeground(NOTIFICATION_ID, notification);
        } catch (RuntimeException e) {
            // Refused (from the background on recent Android): the downloads go on while the app is open.
            Log.w(TAG, "Could not enter the foreground", e);
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // Musikava swiped away: the page that drives the downloads is gone with it.
        stopSelf();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private Notification build(String text) {
        NotificationManager notifications = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && notifications != null && notifications.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, getString(R.string.downloads_channel), NotificationManager.IMPORTANCE_LOW);
            channel.setShowBadge(false);
            notifications.createNotificationChannel(channel);
        }
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        b.setSmallIcon(R.drawable.ic_stat_musikava)
            .setContentTitle(getString(R.string.downloads_title))
            .setContentText(text)
            .setContentIntent(tap)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false);
        return b.build();
    }
}
