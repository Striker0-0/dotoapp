package com.striker.dotoapp.wakeup;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;

import com.striker.dotoapp.MainActivity;

/**
 * Exact scheduling with AlarmManager.setAlarmClock(): the OS treats it like a real clock alarm
 * (wakes from Doze, shows the alarm icon, survives app standby) and exempts the receiver from
 * background-start limits so it may start the foreground service.
 *
 * Each alarm has its own PendingIntent: the request code derives from the alarm id and the intent
 * data carries the id too, so alarms can never overwrite each other.
 */
public final class AlarmClockScheduler implements AlarmLifecycle.Scheduler {
    static final String ACTION_FIRE = "com.striker.dotoapp.wakeup.FIRE";
    static final String ACTION_RESUME = "com.striker.dotoapp.wakeup.RESUME";
    static final String EXTRA_ALARM_ID = "alarm_id";

    private static final int REQUEST_BASE = 10_000;
    private static final int REQUEST_RESUME = 7201;
    private static final int REQUEST_SHOW = 7102;

    private final Context context;
    private final AlarmManager alarmManager;

    public AlarmClockScheduler(Context context) {
        this.context = context.getApplicationContext();
        this.alarmManager = (AlarmManager) this.context.getSystemService(Context.ALARM_SERVICE);
    }

    public static boolean canScheduleExact(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true;
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        return am != null && am.canScheduleExactAlarms();
    }

    @Override
    public boolean schedule(int alarmId, long triggerAtMs) {
        return setClock(triggerAtMs, firePendingIntent(alarmId));
    }

    @Override
    public void cancel(int alarmId) {
        if (alarmManager == null) return;
        PendingIntent pi = firePendingIntent(alarmId);
        alarmManager.cancel(pi);
        pi.cancel();
    }

    /** One-off trigger that resumes a ringing session after a reboot or app update. */
    public boolean scheduleResume(long triggerAtMs) {
        Intent intent = new Intent(context, WakeUpReceiver.class).setAction(ACTION_RESUME);
        PendingIntent pi = PendingIntent.getBroadcast(context, REQUEST_RESUME, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return setClock(triggerAtMs, pi);
    }

    private boolean setClock(long triggerAtMs, PendingIntent operation) {
        if (alarmManager == null) return false;
        Intent show = new Intent(context, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent showIntent = PendingIntent.getActivity(context, REQUEST_SHOW, show,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        try {
            alarmManager.setAlarmClock(new AlarmManager.AlarmClockInfo(triggerAtMs, showIntent), operation);
            return true;
        } catch (SecurityException e) {
            return false; // exact-alarm permission missing
        }
    }

    private PendingIntent firePendingIntent(int alarmId) {
        Intent intent = new Intent(context, WakeUpReceiver.class)
                .setAction(ACTION_FIRE)
                .setData(Uri.parse("dotoalarm://alarm/" + alarmId))
                .putExtra(EXTRA_ALARM_ID, alarmId);
        return PendingIntent.getBroadcast(context, REQUEST_BASE + alarmId, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
