package com.striker.dotoapp.wakeup;

/**
 * The ringing session of one alarm: IDLE -> RINGING <-> SHAKING -> DISMISSED. (When an alarm is
 * due is decided by {@link AlarmLifecycle} and the OS; this machine only runs once it rings.)
 *
 * Plain Java on purpose (no Android types) so every transition is unit-testable. It is owned by
 * {@link WakeUpService}, never by a UI widget, and talks to the outside world only through
 * {@link Host}. All calls must come from one thread (the service uses the main thread).
 */
public final class WakeUpStateMachine {

    /** Monotonic clock (SystemClock.elapsedRealtime in production), immune to wall-clock changes. */
    public interface Clock {
        long monotonicMs();
    }

    /** Side effects the machine asks for. */
    public interface Host {
        /** Starts the sound from the beginning, looping, with the rising-volume ramp from its start. */
        void startAlarmAudio();

        /** Silences the sound and cancels the volume ramp. */
        void silenceAlarmAudio();

        /** Subtle haptic feedback for an accepted shake. */
        void onShakeAccepted();

        /** Called after every change of state or shake count (also on DISMISSED, which must clean up). */
        void onStateChanged(WakeUpState state, int remainingShakes);
    }

    private final Clock clock;
    private final Host host;

    private WakeUpState state = WakeUpState.IDLE;
    private int required = WakeUpConfig.DEFAULT_REQUIRED_SHAKES;
    private int remaining = required;
    private long lastShakeAtMs;

    public WakeUpStateMachine(Clock clock, Host host) {
        this.clock = clock;
        this.host = host;
    }

    public WakeUpState state() {
        return state;
    }

    public int remainingShakes() {
        return remaining;
    }

    public int requiredShakes() {
        return required;
    }

    /**
     * Shakes needed to dismiss (clamped to the allowed range). Ignored while the alarm is going off
     * so a running round can never be corrupted; takes effect from the next round.
     */
    public void setRequiredShakes(int count) {
        if (state.isActive()) return;
        required = WakeUpConfig.clampRequiredShakes(count);
        remaining = required;
    }

    /** Monotonic time at which the inactivity window ends; 0 when not shaking. */
    public long inactivityDeadlineMs() {
        return state == WakeUpState.SHAKING ? lastShakeAtMs + WakeUpConfig.INACTIVITY_TIMEOUT_MS : 0L;
    }

    // ---- events -------------------------------------------------------------------------------

    /**
     * An alarm is due: IDLE/DISMISSED -> RINGING. Ignored while a ring is already going (the
     * service queues the second alarm and rings it after the current dismissal).
     */
    public boolean onAlarmFired() {
        if (state.isActive()) return false;
        startRinging();
        return true;
    }

    /** One valid (already debounced) shake. */
    public void onShake() {
        switch (state) {
            case RINGING:
                // First shake: silence immediately, which also cancels the rising-volume ramp.
                host.silenceAlarmAudio();
                state = WakeUpState.SHAKING;
                countShake();
                break;
            case SHAKING:
                if (inactivityExpired()) {
                    // The tick has not run yet but the window is already over: ring again first.
                    startRinging();
                    onShake();
                } else {
                    countShake();
                }
                break;
            default:
                // Shakes mean nothing before the alarm rings or after it is dismissed.
                break;
        }
    }

    /** Periodic check of the inactivity window. */
    public void onTick() {
        if (state == WakeUpState.SHAKING && inactivityExpired()) {
            startRinging();
        }
    }

    // ---- restoration after process death / reboot ---------------------------------------------

    /** The service came back while the alarm was ringing: ring again from the start. */
    public void restoreRinging() {
        startRinging();
    }

    /** The service came back mid-shaking: keep the count, give a fresh inactivity window. */
    public void restoreShaking(int remainingShakes) {
        remaining = Math.max(1, Math.min(required, remainingShakes));
        state = WakeUpState.SHAKING;
        lastShakeAtMs = clock.monotonicMs();
        host.onStateChanged(state, remaining);
    }

    // ---- internals ----------------------------------------------------------------------------

    private boolean inactivityExpired() {
        // "More than" 60 s: exactly 60 s still counts as active.
        return clock.monotonicMs() - lastShakeAtMs > WakeUpConfig.INACTIVITY_TIMEOUT_MS;
    }

    private void startRinging() {
        remaining = required;
        state = WakeUpState.RINGING;
        host.startAlarmAudio();
        host.onStateChanged(state, remaining);
    }

    private void countShake() {
        remaining--;
        lastShakeAtMs = clock.monotonicMs();
        host.onShakeAccepted();
        if (remaining <= 0) {
            remaining = 0;
            state = WakeUpState.DISMISSED;
            host.silenceAlarmAudio();
        }
        host.onStateChanged(state, remaining);
    }
}
