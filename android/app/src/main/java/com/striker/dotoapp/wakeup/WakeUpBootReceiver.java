package com.striker.dotoapp.wakeup;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Alarms are wiped by a reboot or app update (and shifted by clock/timezone changes), so
 * re-schedule whatever was armed. Foreground services cannot be started straight from a boot
 * broadcast, so anything overdue, or an alarm that was ringing when the phone went down, is
 * re-fired through a fresh exact alarm one second from now.
 */
public class WakeUpBootReceiver extends BroadcastReceiver {
    private static final long OVERDUE_DELAY_MS = 1_000L;

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (action == null) return;
        boolean restart = Intent.ACTION_BOOT_COMPLETED.equals(action)
                || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action);
        boolean clockChange = Intent.ACTION_TIME_CHANGED.equals(action)
                || Intent.ACTION_TIMEZONE_CHANGED.equals(action);
        if (!restart && !clockChange) return;

        WakeUpStore store = new WakeUpStore(context);
        WakeUpStore.Snapshot s = store.read();
        long now = System.currentTimeMillis();

        long at;
        if (s.state == WakeUpState.ARMED) {
            at = Math.max(s.targetAtWallMs, now + OVERDUE_DELAY_MS);
        } else if (restart && s.state.isActive()) {
            // The ringing session did not survive the restart: ring again.
            at = now + OVERDUE_DELAY_MS;
        } else {
            return; // idle, or a clock change while already ringing (the service is alive)
        }

        WakeUpScheduler.schedule(context, at);
        if (s.state != WakeUpState.ARMED || at != s.targetAtWallMs) {
            store.saveRuntime(WakeUpState.ARMED, s.requiredShakes, at, 0L);
        }
    }
}
