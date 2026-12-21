package com.striker.dotoapp.wakeup;

import android.content.Context;
import android.content.SharedPreferences;

/**
 * Everything that must survive backgrounding, process death and reboot: the target wake-up time,
 * the active-alarm state and the chosen sound. SharedPreferences also doubles as the change feed
 * the UI (plugin and lock-screen activity) listens to, so nothing depends on a widget lifecycle.
 */
public final class WakeUpStore {
    private static final String PREFS = "wakeup";
    private static final String K_STATE = "state";
    private static final String K_TARGET = "target_at";
    private static final String K_REMAINING = "remaining";
    private static final String K_DEADLINE = "deadline_elapsed";
    private static final String K_REV = "rev";
    private static final String K_SOUND_URI = "sound_uri";
    private static final String K_SOUND_TITLE = "sound_title";
    private static final String K_LAST_DURATION = "last_duration_ms";
    private static final String K_REQUIRED = "required_shakes";

    /** Immutable view of what is stored. */
    public static final class Snapshot {
        public final WakeUpState state;
        public final int remainingShakes;
        /** How many shakes dismiss the alarm (user setting). */
        public final int requiredShakes;
        /** Wall-clock time the countdown ends (ARMED), 0 otherwise. */
        public final long targetAtWallMs;
        /** SystemClock.elapsedRealtime() at which the inactivity window ends (SHAKING), 0 otherwise. */
        public final long inactivityDeadlineElapsedMs;
        /** Empty string = the device's default alarm sound. */
        public final String soundUri;
        public final String soundTitle;
        public final long lastDurationMs;

        Snapshot(WakeUpState state, int remaining, int required, long target, long deadline,
                 String soundUri, String soundTitle, long lastDurationMs) {
            this.state = state;
            this.remainingShakes = remaining;
            this.requiredShakes = required;
            this.targetAtWallMs = target;
            this.inactivityDeadlineElapsedMs = deadline;
            this.soundUri = soundUri;
            this.soundTitle = soundTitle;
            this.lastDurationMs = lastDurationMs;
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
                prefs.getLong(K_TARGET, 0L),
                prefs.getLong(K_DEADLINE, 0L),
                prefs.getString(K_SOUND_URI, ""),
                prefs.getString(K_SOUND_TITLE, ""),
                prefs.getLong(K_LAST_DURATION, 0L));
    }

    /** Persists the lifecycle. For DISMISSED/IDLE the active-alarm fields are cleared. */
    public void saveRuntime(WakeUpState state, int remaining, long targetAtWallMs, long deadlineElapsedMs) {
        boolean clear = state == WakeUpState.DISMISSED || state == WakeUpState.IDLE;
        prefs.edit()
                .putString(K_STATE, state.name())
                .putInt(K_REMAINING, clear ? requiredShakes() : remaining)
                .putLong(K_TARGET, clear ? 0L : targetAtWallMs)
                .putLong(K_DEADLINE, clear ? 0L : deadlineElapsedMs)
                .putLong(K_REV, prefs.getLong(K_REV, 0L) + 1L) // guarantees listeners fire
                .commit();
    }

    public void setSound(String uri, String title) {
        prefs.edit().putString(K_SOUND_URI, uri == null ? "" : uri)
                .putString(K_SOUND_TITLE, title == null ? "" : title).apply();
    }

    public int requiredShakes() {
        return WakeUpConfig.clampRequiredShakes(
                prefs.getInt(K_REQUIRED, WakeUpConfig.DEFAULT_REQUIRED_SHAKES));
    }

    public void setRequiredShakes(int count) {
        prefs.edit().putInt(K_REQUIRED, WakeUpConfig.clampRequiredShakes(count))
                .putLong(K_REV, prefs.getLong(K_REV, 0L) + 1L).apply();
    }

    public void setLastDuration(long durationMs) {
        prefs.edit().putLong(K_LAST_DURATION, durationMs).apply();
    }

    public void registerListener(SharedPreferences.OnSharedPreferenceChangeListener l) {
        prefs.registerOnSharedPreferenceChangeListener(l);
    }

    public void unregisterListener(SharedPreferences.OnSharedPreferenceChangeListener l) {
        prefs.unregisterOnSharedPreferenceChangeListener(l);
    }
}
