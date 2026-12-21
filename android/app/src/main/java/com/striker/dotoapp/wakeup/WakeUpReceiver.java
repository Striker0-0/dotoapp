package com.striker.dotoapp.wakeup;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import androidx.core.content.ContextCompat;

/** Fired by AlarmManager when the countdown ends: hands over to the foreground service. */
public class WakeUpReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !WakeUpScheduler.ACTION_FIRE.equals(intent.getAction())) return;
        ContextCompat.startForegroundService(context, WakeUpService.intent(context, WakeUpService.ACTION_FIRE));
    }
}
