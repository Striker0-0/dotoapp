package com.striker.dotoapp.wakeup;

import android.content.Context;
import android.content.SharedPreferences;

import java.util.LinkedHashSet;
import java.util.Set;

/**
 * State of the CURRENT ringing session (separate from the saved alarm definitions in
 * {@link AlarmStore}): which alarm is ringing, shakes left, the inactivity deadline, the queue of
 * alarms waiting behind it, and the user's shake-count setting. Persisted so a killed process or a
 * reboot can resume the ring. It also feeds the UI: listeners watch these prefs.
 */
public final class WakeUpStore {
    private static final String PREFS = "wakeup";
    private static final String K_STATE = "state";
    private static final String K_REMAINING = "remaining";
    private static final String K_DEADLINE = "deadline_elapsed";
    private static final String K_REV = "rev";
    private static final String K_REQUIRED = "required_shakes";
    private static final String K_ACTIVE_ALARM = "active_alarm_id";
    private static final String K_QUEUE = "queue";
    private static final String K_TOUCHED = "touched_at";

    /** Immutable view of what is stored. */
    public static final class Snapshot {
        public final WakeUpState state;
        public final int remainingShakes;
        /** How many shakes dismiss an alarm (user setting). */
        public final int requiredShakes;
        /** SystemClock.elapsedRealtime() at which the inactivity window ends (SHAKING), 0 otherwise. */
        public final long inactivityDeadlineElapsedMs;
        /** Alarm currently ringing/shaking, or -1. */
        public final int activeAlarmId;
        /** Alarms waiting to ring after the current one. */
        public final RingQueue queue;
        /** Wall-clock ms of the last session write (every shake refreshes it). */
        public final long touchedAtWallMs;

        Snapshot(WakeUpState state, int remaining, int required, long deadline, int activeAlarmId,
                 RingQueue queue, long touchedAt) {
            this.touchedAtWallMs = touchedAt;
            this.state = state;
            this.remainingShakes = remaining;
            this.requiredShakes = required;
            this.inactivityDeadlineElapsedMs = deadline;
            this.activeAlarmId = activeAlarmId;
            this.queue = queue;
        }

        /** Ringing now or waiting to ring: reconciliation must not touch these alarms. */
        public Set<Integer> ringingIds() {
            Set<Integer> ids = new LinkedHashSet<>(queue.snapshot());
            if (activeAlarmId > 0) ids.add(activeAlarmId);
            return ids;
        }
    }

    private final SharedPreferences prefs;

    public WakeUpStore(Context context) {
        prefs = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public Snapshot read() {
        int required = requiredShakes();
        return new Snapshot(
                WakeUpState.parse(prefs.getString(K_STATE, null)),
                prefs.getInt(K_REMAINING, required),
                required,
                prefs.getLong(K_DEADLINE, 0L),
                prefs.getInt(K_ACTIVE_ALARM, -1),
                RingQueue.parse(prefs.getString(K_QUEUE, "")),
                prefs.getLong(K_TOUCHED, 0L));
    }

    /**
     * A ring that has not been touched for longer than the wake lock can last (or is dated in the
     * future) was left behind by a force-stop / restore; it must not block rescheduling or resume.
     */
    public boolean expireStaleSession(long nowMs) {
        Snapshot s = read();
        boolean has = s.state.isActive() || s.activeAlarmId > 0 || !s.queue.isEmpty();
        boolean stale = has && (s.touchedAtWallMs > nowMs
                || nowMs - s.touchedAtWallMs > WakeUpConfig.WAKE_LOCK_TIMEOUT_MS);
        if (!stale) return false;
        saveRuntime(WakeUpState.IDLE, requiredShakes(), 0L);
        clearSession();
        return true;
    }

    /** Persists the session lifecycle. For DISMISSED/IDLE the shake fields are reset. */
    public void saveRuntime(WakeUpState state, int remaining, long deadlineElapsedMs) {
        boolean clear = state == WakeUpState.DISMISSED || state == WakeUpState.IDLE;
        prefs.edit()
                .putString(K_STATE, state.name())
                .putInt(K_REMAINING, clear ? requiredShakes() : remaining)
                .putLong(K_DEADLINE, clear ? 0L : deadlineElapsedMs)
                .putLong(K_TOUCHED, System.currentTimeMillis())
                .putLong(K_REV, prefs.getLong(K_REV, 0L) + 1L) // guarantees listeners fire
                .commit();
    }

    public void setActiveAlarm(int alarmId) {
        prefs.edit().putInt(K_ACTIVE_ALARM, alarmId).putLong(K_TOUCHED, System.currentTimeMillis()).commit();
    }

    public void saveQueue(RingQueue queue) {
        prefs.edit().putString(K_QUEUE, queue.serialize()).commit();
    }

    /** Forgets the ringing session completely (nothing ringing, nothing queued). */
    public void clearSession() {
        prefs.edit().putInt(K_ACTIVE_ALARM, -1).putString(K_QUEUE, "")
                .putLong(K_REV, prefs.getLong(K_REV, 0L) + 1L).commit();
    }

    public int requiredShakes() {
        return WakeUpConfig.clampRequiredShakes(
                prefs.getInt(K_REQUIRED, WakeUpConfig.DEFAULT_REQUIRED_SHAKES));
    }

    public void setRequiredShakes(int count) {
        prefs.edit().putInt(K_REQUIRED, WakeUpConfig.clampRequiredShakes(count))
                .putLong(K_REV, prefs.getLong(K_REV, 0L) + 1L).apply();
    }

    public void registerListener(SharedPreferences.OnSharedPreferenceChangeListener l) {
        prefs.registerOnSharedPreferenceChangeListener(l);
    }

    public void unregisterListener(SharedPreferences.OnSharedPreferenceChangeListener l) {
        prefs.unregisterOnSharedPreferenceChangeListener(l);
    }
}
