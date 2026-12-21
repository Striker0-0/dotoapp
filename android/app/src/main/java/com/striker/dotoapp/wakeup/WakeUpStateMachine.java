package com.striker.dotoapp.wakeup;

/**
 * The wake-up lifecycle: IDLE -> ARMED -> RINGING <-> SHAKING -> DISMISSED.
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
        /** Schedules the exact wake-up alarm. Returns false if the OS refused. */
        boolean scheduleWakeUp(long targetWallMs);

        void cancelWakeUp();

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
    private long targetWallMs;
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
        if (state != WakeUpState.DISMISSED) remaining = required;
    }

    public long targetWallMs() {
        return targetWallMs;
    }

    /** Monotonic time at which the inactivity window ends; 0 when not shaking. */
    public long inactivityDeadlineMs() {
        return state == WakeUpState.SHAKING ? lastShakeAtMs + WakeUpConfig.INACTIVITY_TIMEOUT_MS : 0L;
    }

    // ---- user commands ----------------------------------------------------------------------

    /** IDLE/DISMISSED -> ARMED. */
    public boolean arm(long targetWallMs) {
        if (state != WakeUpState.IDLE && state != WakeUpState.DISMISSED) return false;
        if (!host.scheduleWakeUp(targetWallMs)) return false;
        this.targetWallMs = targetWallMs;
        this.remaining = required;
        state = WakeUpState.ARMED;
        host.onStateChanged(state, remaining);
        return true;
    }

    /** ARMED -> IDLE. Not possible once the alarm is ringing. */
    public boolean cancel() {
        if (state != WakeUpState.ARMED) return false;
        host.cancelWakeUp();
        targetWallMs = 0L;
        state = WakeUpState.IDLE;
        host.onStateChanged(state, remaining);
        return true;
    }

    // ---- events -------------------------------------------------------------------------------

    /** The countdown reached zero. ARMED -> RINGING. */
    public boolean onAlarmFired() {
        if (state != WakeUpState.ARMED) return false;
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

    /** Re-enters ARMED without side effects (the OS alarm is re-scheduled separately). */
    public void restoreArmed(long targetWallMs) {
        this.targetWallMs = targetWallMs;
        this.remaining = required;
        state = WakeUpState.ARMED;
    }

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
            targetWallMs = 0L;
            host.silenceAlarmAudio();
        }
        host.onStateChanged(state, remaining);
    }
}
