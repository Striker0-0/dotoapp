package com.striker.dotoapp.alarm;

import android.content.Context;

import java.util.TimeZone;

/** Wires the pure {@link AlarmLifecycle} to the real storage and the real AlarmManager. */
public final class Alarms {
    private Alarms() {}

    public static AlarmLifecycle lifecycle(Context context) {
        // Created per call so a timezone change is picked up.
        return new AlarmLifecycle(new AlarmStore(context), new AlarmClockScheduler(context), TimeZone.getDefault());
    }

    /** Re-checks every saved alarm against the OS schedule. Safe to call at any time. */
    public static void reconcile(Context context, AlarmLifecycle.Reason reason) {
        RingSessionStore store = new RingSessionStore(context);
        store.expireStaleSession(System.currentTimeMillis());
        RingSessionStore.Snapshot session = store.read();
        lifecycle(context).reconcileAll(System.currentTimeMillis(), reason, session.ringingIds());
    }
}
