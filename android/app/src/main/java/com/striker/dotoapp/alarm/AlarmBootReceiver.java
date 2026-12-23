package com.striker.dotoapp.alarm;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import java.util.TimeZone;

/**
 * Reconciles all alarms with the OS after anything that wipes or shifts OS alarms: reboot, app
 * update, timezone change, manual clock change. Foreground services cannot be started straight from
 * a boot broadcast, so a ring that was in progress when the phone went down is resumed through a
 * fresh exact alarm one second from now.
 */
public class AlarmBootReceiver extends BroadcastReceiver {
    private static final long RESUME_DELAY_MS = 1_000L;

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (action == null) return;

        boolean restart = Intent.ACTION_BOOT_COMPLETED.equals(action)
                || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action);
        boolean clockChange = Intent.ACTION_TIME_CHANGED.equals(action)
                || Intent.ACTION_TIMEZONE_CHANGED.equals(action);
        if (!restart && !clockChange) return;

        if (Intent.ACTION_TIMEZONE_CHANGED.equals(action)) TimeZone.setDefault(null); // re-read the zone

        Alarms.reconcile(context, restart ? AlarmLifecycle.Reason.BOOT : AlarmLifecycle.Reason.CLOCK_CHANGED);

        if (restart && new RingSessionStore(context).read().state.isActive()) {
            // The ringing session did not survive the restart: ring again.
            new AlarmClockScheduler(context).scheduleResume(System.currentTimeMillis() + RESUME_DELAY_MS);
        }
    }
}
