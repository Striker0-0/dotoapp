package com.striker.dotoapp.wakeup;

public enum WakeUpState {
    /** No active wake-up timer. */
    IDLE,
    /** Counting down toward the target time; can be cancelled. */
    ARMED,
    /** Alarm sounding (rising volume), waiting for the first shake. */
    RINGING,
    /** Silent; the user is shaking. Inactivity timer running. */
    SHAKING,
    /** All shakes done; everything cleaned up. */
    DISMISSED;

    /** True while the alarm is going off (service in the foreground, screen on). */
    public boolean isActive() {
        return this == RINGING || this == SHAKING;
    }

    public static WakeUpState parse(String value) {
        if (value != null) {
            try {
                return valueOf(value);
            } catch (IllegalArgumentException ignored) {
                // fall through
            }
        }
        return IDLE;
    }
}
