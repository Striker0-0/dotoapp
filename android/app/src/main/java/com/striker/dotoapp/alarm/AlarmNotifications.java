package com.striker.dotoapp.alarm;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import androidx.core.app.NotificationCompat;

import com.striker.dotoapp.R;

/** The ringing alarm's notification: its channel, content and the way into the alarm screen. */
final class AlarmNotifications {
    static final int ID = 7103;
    private static final int SCREEN_REQUEST_CODE = 7104;
    private static final String CHANNEL_ID = "doto-alarme";
    /** Earlier builds; a channel's importance and sound cannot be fixed after creation. */
    private static final String LEGACY_CHANNEL_ID = "doto-despertar";

    private final Context context;

    AlarmNotifications(Context context) {
        this.context = context;
    }

    void createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL_ID,
                context.getString(R.string.alarm_channel_name), NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription(context.getString(R.string.alarm_channel_description));
        channel.setSound(null, null); // the sound comes from the alarm player, not the notification
        channel.enableVibration(false);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        channel.setBypassDnd(true); // takes effect only if the user allowed it; harmless otherwise
        NotificationManager nm = manager();
        if (nm == null) return;
        nm.deleteNotificationChannel(LEGACY_CHANNEL_ID);
        nm.createNotificationChannel(channel);
    }

    Intent screenIntent() {
        return new Intent(context, AlarmActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP
                        | Intent.FLAG_ACTIVITY_CLEAR_TOP);
    }

    Notification build(RingState state, int remaining, String label) {
        boolean shaking = state == RingState.SHAKING;
        PendingIntent screen = PendingIntent.getActivity(context, SCREEN_REQUEST_CODE, screenIntent(),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_alarm)
                .setContentTitle(context.getString(shaking
                        ? R.string.alarm_notif_shaking_title : R.string.alarm_notif_ringing_title))
                .setContentText(context.getString(shaking
                        ? R.string.alarm_notif_shaking_text : R.string.alarm_notif_ringing_text, remaining))
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true)
                // Ringing (including a re-ring after inactivity) alerts again so the full-screen
                // view can return over the lock screen; shake-count updates stay quiet.
                .setOnlyAlertOnce(shaking)
                .setContentIntent(screen)
                .setFullScreenIntent(screen, true);
        if (label != null && !label.isEmpty()) b.setSubText(label);
        return b.build();
    }

    void update(Notification notification) {
        NotificationManager nm = manager();
        if (nm != null) nm.notify(ID, notification);
    }

    void cancel() {
        NotificationManager nm = manager();
        if (nm != null) nm.cancel(ID);
    }

    private NotificationManager manager() {
        return (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
    }
}
