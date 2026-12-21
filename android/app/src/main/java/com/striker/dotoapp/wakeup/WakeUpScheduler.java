package com.striker.dotoapp.wakeup;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import com.striker.dotoapp.MainActivity;

/**
 * Exact wake-up scheduling with AlarmManager.setAlarmClock(): the OS treats it like a real clock
 * alarm (wakes from Doze, shows the alarm icon in the status bar, survives app standby) and
 * exempts the receiver from background-start limits so it may start the foreground service.
 */
public final class WakeUpScheduler {
    static final String ACTION_FIRE = "com.striker.dotoapp.wakeup.FIRE";
    private static final int REQUEST_FIRE = 7101;
    private static final int REQUEST_SHOW = 7102;

    private WakeUpScheduler() {}

    public static boolean canScheduleExact(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true;
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        return am != null && am.canScheduleExactAlarms();
    }

    /** Returns false if the OS refused (exact-alarm permission missing). */
    public static boolean schedule(Context context, long targetWallMs) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return false;

        Intent show = new Intent(context, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent showIntent = PendingIntent.getActivity(context, REQUEST_SHOW, show,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        try {
            am.setAlarmClock(new AlarmManager.AlarmClockInfo(targetWallMs, showIntent), fireIntent(context));
            return true;
        } catch (SecurityException e) {
            return false;
        }
    }

    public static void cancel(Context context) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        PendingIntent fire = fireIntent(context);
        am.cancel(fire);
        fire.cancel();
    }

    private static PendingIntent fireIntent(Context context) {
        Intent intent = new Intent(context, WakeUpReceiver.class).setAction(ACTION_FIRE);
        return PendingIntent.getBroadcast(context, REQUEST_FIRE, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
