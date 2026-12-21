package com.striker.dotoapp.wakeup;

/** Rising-volume curve for the alarm player (player gain, not the system volume). */
public final class VolumeRamp {
    private VolumeRamp() {}

    public static float gainAt(long elapsedMs) {
        return gainAt(elapsedMs, WakeUpConfig.INITIAL_VOLUME, WakeUpConfig.MAX_VOLUME,
                WakeUpConfig.VOLUME_RAMP_DURATION_MS);
    }

    /** Linear ramp from {@code initial} to {@code max} over {@code durationMs}, then held at {@code max}. */
    public static float gainAt(long elapsedMs, float initial, float max, long durationMs) {
        if (elapsedMs <= 0L || durationMs <= 0L) return durationMs <= 0L ? max : initial;
        if (elapsedMs >= durationMs) return max;
        return initial + (max - initial) * ((float) elapsedMs / (float) durationMs);
    }
}
