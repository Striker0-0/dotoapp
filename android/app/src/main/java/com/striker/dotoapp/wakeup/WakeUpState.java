package com.striker.dotoapp.wakeup;

public enum WakeUpState {
    /** Nothing is ringing. */
    IDLE,
    /** Alarm sounding (rising volume), waiting for the first shake. */
    RINGING,
    /** Silent; the user is shaking. Inactivity timer running. */
    SHAKING,
    /** All shakes done; everything cleaned up. A new alarm may ring right after. */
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
