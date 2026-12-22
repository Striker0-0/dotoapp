package com.striker.dotoapp.wakeup;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import androidx.core.content.ContextCompat;

/** Fired by AlarmManager when an alarm is due (or a ringing session must resume). */
public class WakeUpReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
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
