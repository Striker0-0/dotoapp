package com.striker.dotoapp.wakeup;

/**
 * Every tunable of the alarm dismissal lives here, so shake sensitivity, the volume ramp and the
 * timeouts can be adjusted in one place when testing on a physical device.
 */
public final class WakeUpConfig {
    private WakeUpConfig() {}

    /** Valid shakes needed to dismiss the alarm unless the user picks another amount. */
    public static final int DEFAULT_REQUIRED_SHAKES = 30;

    /** Bounds of the user-selectable shake count. */
    public static final int MIN_REQUIRED_SHAKES = 1;
    public static final int MAX_REQUIRED_SHAKES = 100;

    public static int clampRequiredShakes(int value) {
        return Math.max(MIN_REQUIRED_SHAKES, Math.min(MAX_REQUIRED_SHAKES, value));
    }

    /** No valid shake for MORE than this long (while shakes remain) resets the count and rings again. */
    public static final long INACTIVITY_TIMEOUT_MS = 60_000L;

    /** Time the rising volume takes to go from INITIAL_VOLUME to MAX_VOLUME. */
    public static final long VOLUME_RAMP_DURATION_MS = 15_000L;

    /** Player gain (0..1) when ringing starts. The player gain is ramped; the system alarm volume is simply held at max while ringing. */
    public static final float INITIAL_VOLUME = 0.7f;
    public static final float MAX_VOLUME = 1.0f;

    /** How often the ramp updates the player gain. */
    public static final long VOLUME_RAMP_TICK_MS = 250L;

    /**
     * Minimum magnitude (m/s², gravity removed) of one acceleration sample to count as a shake.
     * Lower = more sensitive. A phone resting or being carried stays well under 5; a deliberate
     * shake peaks around 15-30.
     */
    public static final float SHAKE_THRESHOLD = 14.0f;

    /** Minimum time between two accepted shakes, so one vigorous shake counts once. */
    public static final long SHAKE_COOLDOWN_MS = 300L;

    /** High-pass filter factor used only when the device has no linear-acceleration sensor. */
    public static final float GRAVITY_FILTER_ALPHA = 0.9f;

    /** Length of the haptic pulse given on every accepted shake. */
    public static final long SHAKE_HAPTIC_MS = 40L;

    /** How often the lock-screen view refreshes the inactivity bar. */
    public static final long UI_TICK_MS = 100L;

    /** How often the service checks the inactivity window while the alarm is active. */
    public static final long TICK_MS = 250L;

    /** Safety net so a bug can never hold the CPU awake forever. */
    /** CPU wake lock taken in the receiver, only to bridge until the service is running. */
    public static final long RECEIVER_WAKE_LOCK_MS = 20_000L;
    /** Screen wake lock fallback; released earlier once the alarm screen is resumed. */
    public static final long SCREEN_WAKE_TIMEOUT_MS = 10_000L;

    public static final long WAKE_LOCK_TIMEOUT_MS = 3L * 60L * 60L * 1000L;

}
