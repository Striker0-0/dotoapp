package com.striker.dotoapp.wakeup;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Before;
import org.junit.Test;

public class WakeUpStateMachineTest {

    private static final long TIMEOUT = WakeUpConfig.INACTIVITY_TIMEOUT_MS;
    private static final int N = WakeUpConfig.DEFAULT_REQUIRED_SHAKES;

    /** Records every side effect and models "is the sound audible / is the ramp running". */
    private static final class FakeHost implements WakeUpStateMachine.Host {
        boolean scheduleResult = true;
        int scheduled, cancelled, audioStarts, audioSilences, haptics, dismissedNotifications;
        long scheduledAt;
        boolean audioPlaying;
        boolean rampRunning;
        WakeUpState lastState;
        int lastRemaining;

        @Override public boolean scheduleWakeUp(long targetWallMs) {
            scheduled++;
            scheduledAt = targetWallMs;
            return scheduleResult;
        }
        @Override public void cancelWakeUp() { cancelled++; }
        @Override public void startAlarmAudio() { audioStarts++; audioPlaying = true; rampRunning = true; }
        @Override public void silenceAlarmAudio() { audioSilences++; audioPlaying = false; rampRunning = false; }
        @Override public void onShakeAccepted() { haptics++; }
        @Override public void onStateChanged(WakeUpState state, int remainingShakes) {
            lastState = state;
            lastRemaining = remainingShakes;
            if (state == WakeUpState.DISMISSED) dismissedNotifications++;
        }
    }

    private long now;
    private FakeHost host;
    private WakeUpStateMachine machine;

    @Before
    public void setUp() {
        now = 1_000L;
        host = new FakeHost();
        machine = new WakeUpStateMachine(() -> now, host);
    }

    private void ring() {
        assertTrue(machine.arm(123_456L));
        assertTrue(machine.onAlarmFired());
    }

    // ---- IDLE / ARMED -------------------------------------------------------------------------

    @Test
    public void startsIdle() {
        assertEquals(WakeUpState.IDLE, machine.state());
    }

    @Test
    public void armSchedulesAlarmAndEntersArmed() {
        assertTrue(machine.arm(5_000L));
        assertEquals(WakeUpState.ARMED, machine.state());
        assertEquals(5_000L, host.scheduledAt);
        assertEquals(5_000L, machine.targetWallMs());
        assertEquals(0, host.audioStarts);
    }

    @Test
    public void armIsRefusedWhenOsRefusesTheAlarm() {
        host.scheduleResult = false;
        assertFalse(machine.arm(5_000L));
        assertEquals(WakeUpState.IDLE, machine.state());
    }

    @Test
    public void cancelWhileArmedGoesIdleAndCancelsAlarm() {
        machine.arm(5_000L);
        assertTrue(machine.cancel());
        assertEquals(WakeUpState.IDLE, machine.state());
        assertEquals(1, host.cancelled);
    }

    @Test
    public void cannotArmTwiceOrCancelOnceRinging() {
        machine.arm(5_000L);
        assertFalse(machine.arm(9_000L));
        machine.onAlarmFired();
        assertFalse(machine.cancel());
        assertEquals(WakeUpState.RINGING, machine.state());
    }

    @Test
    public void shakesAreIgnoredUntilTheAlarmRings() {
        machine.arm(5_000L);
        machine.onShake();
        assertEquals(WakeUpState.ARMED, machine.state());
        assertEquals(N, machine.remainingShakes());
    }

    // ---- RINGING ------------------------------------------------------------------------------

    @Test
    public void countdownReachingZeroStartsRingingWith30Shakes() {
        ring();
        assertEquals(WakeUpState.RINGING, machine.state());
        assertEquals(30, machine.remainingShakes());
        assertEquals(1, host.audioStarts);
        assertTrue(host.audioPlaying);
        assertTrue(host.rampRunning);
    }

    @Test
    public void alarmFiredTwiceDoesNotRestartTheSound() {
        ring();
        assertFalse(machine.onAlarmFired());
        assertEquals(1, host.audioStarts);
    }

    // ---- first shake --------------------------------------------------------------------------

    @Test
    public void firstShakeStopsRampSilencesAudioAndStartsShaking() {
        ring();
        machine.onShake();

        assertEquals(WakeUpState.SHAKING, machine.state());
        assertEquals(29, machine.remainingShakes());
        assertEquals(1, host.audioSilences);
        assertFalse(host.audioPlaying);
        assertFalse("volume ramp must be cancelled by the first shake", host.rampRunning);
        assertEquals(1, host.haptics);
        assertEquals(now + TIMEOUT, machine.inactivityDeadlineMs());
    }

    // ---- SHAKING ------------------------------------------------------------------------------

    @Test
    public void audioStaysSilentThroughoutShaking() {
        ring();
        machine.onShake();
        for (int i = 0; i < 20; i++) {
            now += 400;
            machine.onShake();
            machine.onTick();
            assertFalse("alarm must stay silent while shaking", host.audioPlaying);
        }
        assertEquals(1, host.audioStarts);
        assertEquals(WakeUpState.SHAKING, machine.state());
        assertEquals(9, machine.remainingShakes());
    }

    @Test
    public void everyShakeDecrementsGivesHapticAndResetsTheTimeout() {
        ring();
        machine.onShake();
        now += 40_000;
        machine.onShake();
        assertEquals(28, machine.remainingShakes());
        assertEquals(2, host.haptics);
        assertEquals(now + TIMEOUT, machine.inactivityDeadlineMs());

        // 40 s later the old window (60 s after the first shake) is long gone but the new one is not.
        now += 40_000;
        machine.onTick();
        assertEquals(WakeUpState.SHAKING, machine.state());
        assertEquals(28, machine.remainingShakes());
    }

    // ---- pause <= 60 s ------------------------------------------------------------------------

    @Test
    public void pauseOfExactly60SecondsKeepsTheCount() {
        ring();
        machine.onShake();
        machine.onShake();
        now += TIMEOUT;
        machine.onTick();
        assertEquals(WakeUpState.SHAKING, machine.state());
        assertEquals(28, machine.remainingShakes());
        assertEquals(1, host.audioStarts);
    }

    @Test
    public void shakeAfterPauseUnder60sPreservesCountAndRestartsTheWindow() {
        ring();
        machine.onShake();
        now += 59_999;
        machine.onTick();
        machine.onShake();

        assertEquals(WakeUpState.SHAKING, machine.state());
        assertEquals(28, machine.remainingShakes());
        assertEquals(1, host.audioStarts);
        assertEquals(now + TIMEOUT, machine.inactivityDeadlineMs());

        // Another 59 s of silence is still fine because the window was reset.
        now += 59_000;
        machine.onTick();
        assertEquals(WakeUpState.SHAKING, machine.state());
    }

    // ---- pause > 60 s -------------------------------------------------------------------------

    @Test
    public void pauseOver60sResetsTo30AndRingsAgain() {
        ring();
        for (int i = 0; i < 10; i++) {
            now += 300;
            machine.onShake();
        }
        assertEquals(20, machine.remainingShakes());

        now += TIMEOUT + 1;
        machine.onTick();

        assertEquals(WakeUpState.RINGING, machine.state());
        assertEquals(30, machine.remainingShakes());
        assertEquals("sound restarts (ramp restarts from the beginning)", 2, host.audioStarts);
        assertTrue(host.audioPlaying);
        assertTrue(host.rampRunning);
    }

    @Test
    public void ringingResetLoopsIndefinitelyUntilTheUserFinishes() {
        ring();
        for (int round = 0; round < 3; round++) {
            machine.onShake();
            assertEquals(29, machine.remainingShakes());
            now += TIMEOUT + 1;
            machine.onTick();
            assertEquals(WakeUpState.RINGING, machine.state());
            assertEquals(30, machine.remainingShakes());
        }
        assertEquals(4, host.audioStarts);

        // Finally the user completes all 30 in one go.
        for (int i = 0; i < N; i++) {
            now += 300;
            machine.onShake();
        }
        assertEquals(WakeUpState.DISMISSED, machine.state());
    }

    @Test
    public void shakeArrivingAfterTheWindowButBeforeTheTickRestartsTheRound() {
        ring();
        machine.onShake();
        machine.onShake();
        now += TIMEOUT + 5;
        machine.onShake(); // tick has not run yet

        assertEquals(2, host.audioStarts);
        assertEquals(WakeUpState.SHAKING, machine.state());
        assertEquals(29, machine.remainingShakes());
        assertFalse(host.audioPlaying);
    }

    // ---- DISMISSED ----------------------------------------------------------------------------

    @Test
    public void reachingZeroDismissesAndStopsEverything() {
        ring();
        for (int i = 0; i < N; i++) {
            now += 300;
            machine.onShake();
        }
        assertEquals(WakeUpState.DISMISSED, machine.state());
        assertEquals(0, machine.remainingShakes());
        assertEquals(1, host.dismissedNotifications);
        assertEquals(WakeUpState.DISMISSED, host.lastState);
        assertFalse(host.audioPlaying);
        assertFalse(host.rampRunning);
        assertEquals(0L, machine.inactivityDeadlineMs());
        assertEquals(0L, machine.targetWallMs());
        assertEquals(N, host.haptics);
    }

    @Test
    public void nothingHappensAfterDismissalNotShakesNorTicks() {
        ring();
        for (int i = 0; i < N; i++) machine.onShake();
        int starts = host.audioStarts;
        now += TIMEOUT * 3;
        machine.onTick();
        machine.onShake();
        assertEquals(WakeUpState.DISMISSED, machine.state());
        assertEquals(starts, host.audioStarts);
        assertEquals(0, machine.remainingShakes());
        assertEquals(1, host.dismissedNotifications);
    }

    @Test
    public void canArmAgainAfterDismissal() {
        ring();
        for (int i = 0; i < N; i++) machine.onShake();
        assertTrue(machine.arm(99_999L));
        assertEquals(WakeUpState.ARMED, machine.state());
        assertEquals(N, machine.remainingShakes());
    }

    // ---- restoration --------------------------------------------------------------------------

    @Test
    public void restoredArmedStateCanStillFire() {
        machine.restoreArmed(7_000L);
        assertEquals(WakeUpState.ARMED, machine.state());
        assertEquals(0, host.scheduled);
        assertTrue(machine.onAlarmFired());
        assertEquals(WakeUpState.RINGING, machine.state());
    }

    @Test
    public void restoredShakingKeepsTheCountWithAFreshWindowAndNoSound() {
        machine.restoreShaking(12);
        assertEquals(WakeUpState.SHAKING, machine.state());
        assertEquals(12, machine.remainingShakes());
        assertEquals(0, host.audioStarts);
        assertEquals(now + TIMEOUT, machine.inactivityDeadlineMs());
        machine.onShake();
        assertEquals(11, machine.remainingShakes());
    }

    @Test
    public void restoredRingingRingsFromTheStart() {
        machine.restoreRinging();
        assertEquals(WakeUpState.RINGING, machine.state());
        assertEquals(30, machine.remainingShakes());
        assertEquals(1, host.audioStarts);
    }

    // ---- user-chosen shake count --------------------------------------------------------------

    @Test
    public void customCountIsWhatRingingStartsWithAndWhatDismisses() {
        machine.setRequiredShakes(5);
        ring();
        assertEquals(5, machine.remainingShakes());
        for (int i = 0; i < 4; i++) {
            now += 300;
            machine.onShake();
            assertEquals(WakeUpState.SHAKING, machine.state());
        }
        assertEquals(1, machine.remainingShakes());
        now += 300;
        machine.onShake();
        assertEquals(WakeUpState.DISMISSED, machine.state());
        assertEquals(5, host.haptics);
    }

    @Test
    public void inactivityResetGoesBackToTheChosenCountNot30() {
        machine.setRequiredShakes(5);
        ring();
        machine.onShake();
        machine.onShake();
        assertEquals(3, machine.remainingShakes());
        now += TIMEOUT + 1;
        machine.onTick();
        assertEquals(WakeUpState.RINGING, machine.state());
        assertEquals(5, machine.remainingShakes());
    }

    @Test
    public void countIsClampedToTheAllowedRange() {
        machine.setRequiredShakes(0);
        assertEquals(WakeUpConfig.MIN_REQUIRED_SHAKES, machine.requiredShakes());
        machine.setRequiredShakes(-4);
        assertEquals(WakeUpConfig.MIN_REQUIRED_SHAKES, machine.requiredShakes());
        machine.setRequiredShakes(100_000);
        assertEquals(WakeUpConfig.MAX_REQUIRED_SHAKES, machine.requiredShakes());
    }

    @Test
    public void oneShakeIsEnoughWhenTheCountIsOne() {
        machine.setRequiredShakes(1);
        ring();
        machine.onShake();
        assertEquals(WakeUpState.DISMISSED, machine.state());
        assertFalse(host.audioPlaying);
    }

    @Test
    public void changingTheCountWhileRingingDoesNotCorruptTheRound() {
        ring();
        machine.onShake();
        machine.setRequiredShakes(3);
        assertEquals(N, machine.requiredShakes());
        assertEquals(N - 1, machine.remainingShakes());
        assertEquals(WakeUpState.SHAKING, machine.state());
    }

    @Test
    public void armedRoundUsesTheCountSetBeforeArming() {
        machine.setRequiredShakes(12);
        machine.arm(5_000L);
        machine.setRequiredShakes(8); // changed while counting down: applies when it rings
        machine.onAlarmFired();
        assertEquals(8, machine.remainingShakes());
    }

    @Test
    public void restoredShakingCountIsCappedAtTheChosenAmount() {
        machine.setRequiredShakes(5);
        machine.restoreShaking(50);
        assertEquals(5, machine.remainingShakes());
    }
}
