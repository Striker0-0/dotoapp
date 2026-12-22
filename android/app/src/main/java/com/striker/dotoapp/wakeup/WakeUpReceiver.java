package com.striker.dotoapp.wakeup;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.PowerManager;

import androidx.core.content.ContextCompat;

/** Fired by AlarmManager when an alarm is due (or a ringing session must resume). */
public class WakeUpReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        // Keep the CPU awake until the foreground service is up (it takes its own lock). The short
        // timeout means it can never leak.
        try {
            PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "dotoapp:alarm-receiver")
                        .acquire(WakeUpConfig.RECEIVER_WAKE_LOCK_MS);
            }
        } catch (RuntimeException ignored) {
            // best effort
        }
        Intent service;
        if (AlarmClockScheduler.ACTION_FIRE.equals(intent.getAction())) {
            int alarmId = intent.getIntExtra(AlarmClockScheduler.EXTRA_ALARM_ID, -1);
            if (alarmId <= 0) return;
            service = WakeUpService.intent(context, WakeUpService.ACTION_FIRE)
                    .putExtra(WakeUpService.EXTRA_ALARM_ID, alarmId);
        } else if (AlarmClockScheduler.ACTION_RESUME.equals(intent.getAction())) {
            service = WakeUpService.intent(context, WakeUpService.ACTION_RESUME);
        } else {
            return;
        }
        ContextCompat.startForegroundService(context, service);
    }
}
