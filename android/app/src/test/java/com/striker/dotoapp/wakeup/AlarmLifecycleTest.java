package com.striker.dotoapp.wakeup;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;

public class AlarmLifecycleTest {
    private static final TimeZone TZ = TimeZone.getTimeZone("America/Sao_Paulo");
    private static final int MON = 2, TUE = 4, WED = 8, THU = 16, FRI = 32;
    private static final int WEEKDAYS = MON | TUE | WED | THU | FRI;

    private static long at(TimeZone tz, int y, int mo, int d, int h, int mi, int s) {
        Calendar c = Calendar.getInstance(tz);
        c.clear();
        c.set(y, mo - 1, d, h, mi, s);
        return c.getTimeInMillis();
    }

    private static final class FakeRepo implements AlarmRepository {
        final Map<Integer, Alarm> alarms = new LinkedHashMap<>();
        int counter = 0;
        @Override public List<Alarm> all() { return new ArrayList<>(alarms.values()); }
        @Override public Alarm get(int id) { return alarms.get(id); }
        @Override public void put(Alarm a) { alarms.put(a.id, a); }
        @Override public void remove(int id) { alarms.remove(id); }
        @Override public int nextId() { return ++counter; }
    }

    /** Models the OS: what is pending per alarm id, plus an ordered log of calls. */
    private static final class FakeOs implements AlarmLifecycle.Scheduler {
        final Map<Integer, Long> pending = new LinkedHashMap<>();
        final List<String> log = new ArrayList<>();
        boolean refuse;
        @Override public boolean schedule(int id, long at) {
            log.add("schedule:" + id);
            if (refuse) return false;
            pending.put(id, at);
            return true;
        }
        @Override public void cancel(int id) {
            log.add("cancel:" + id);
            pending.remove(id);
        }
    }

    private FakeRepo repo;
    private FakeOs os;
    private AlarmLifecycle lifecycle;

    // 2026-12-21 is a Monday
    private final long monday0500 = at(TZ, 2026, 12, 21, 5, 0, 0);

    @Before
    public void setUp() {
        repo = new FakeRepo();
        os = new FakeOs();
        lifecycle = new AlarmLifecycle(repo, os, TZ);
    }

    private static Alarm draft(int h, int m, int days, boolean enabled) {
        return new Alarm(0, h, m, days, enabled, "", "", "", 0L);
    }

    // ---- create / enable / disable / edit / delete ---------------------------------------------

    @Test
    public void creatingAnEnabledAlarmSchedulesItImmediately() {
        Alarm a = lifecycle.save(draft(6, 30, 0, true), monday0500);
        assertTrue(a.id > 0);
        long expected = at(TZ, 2026, 12, 21, 6, 30, 0);
        assertEquals(expected, a.nextTriggerAt);
        assertEquals(Long.valueOf(expected), os.pending.get(a.id));
        assertEquals(a, repo.get(a.id));
    }

    @Test
    public void creatingADisabledAlarmSchedulesNothing() {
        Alarm a = lifecycle.save(draft(6, 30, 0, false), monday0500);
        assertTrue(os.pending.isEmpty());
        assertEquals(0L, a.nextTriggerAt);
        assertNotNull(repo.get(a.id));
    }

    @Test
    public void severalAlarmsGetOwnIdsAndOwnOsTriggers() {
        Alarm a = lifecycle.save(draft(6, 30, 0, true), monday0500);
        Alarm b = lifecycle.save(draft(7, 15, WEEKDAYS, true), monday0500);
        assertTrue(a.id != b.id);
        assertEquals(2, os.pending.size());
        assertEquals(Long.valueOf(a.nextTriggerAt), os.pending.get(a.id));
        assertEquals(Long.valueOf(b.nextTriggerAt), os.pending.get(b.id));
    }

    @Test
    public void editingAnEnabledAlarmCancelsThePreviousTriggerThenSchedulesTheNewOne() {
        Alarm a = lifecycle.save(draft(6, 30, 0, true), monday0500);
        os.log.clear();

        Alarm edited = lifecycle.save(new Alarm(a.id, 8, 0, 0, true, "", "", "x", 0L), monday0500);

        assertEquals("cancel first, then schedule", java.util.Arrays.asList("cancel:" + a.id, "schedule:" + a.id), os.log);
        assertEquals(1, os.pending.size());
        assertEquals(Long.valueOf(at(TZ, 2026, 12, 21, 8, 0, 0)), os.pending.get(a.id));
        assertEquals(at(TZ, 2026, 12, 21, 8, 0, 0), edited.nextTriggerAt);
        assertEquals("only one alarm exists, it was edited not duplicated", 1, repo.all().size());
    }

    @Test
    public void editingToDisabledLeavesNothingPending() {
        Alarm a = lifecycle.save(draft(6, 30, 0, true), monday0500);
        lifecycle.save(a.withEnabled(false), monday0500);
        assertTrue(os.pending.isEmpty());
        assertEquals(0L, repo.get(a.id).nextTriggerAt);
    }

    @Test
    public void disablingCancelsThePendingTriggerImmediately() {
        Alarm a = lifecycle.save(draft(6, 30, 0, true), monday0500);
        os.log.clear();
        Alarm off = lifecycle.setEnabled(a.id, false, monday0500);
        assertFalse(off.enabled);
        assertEquals(0L, off.nextTriggerAt);
        assertTrue(os.pending.isEmpty());
        assertEquals("cancel:" + a.id, os.log.get(0));
    }

    @Test
    public void enablingAgainSchedulesTheNextOccurrence() {
        Alarm a = lifecycle.save(draft(6, 30, 0, false), monday0500);
        Alarm on = lifecycle.setEnabled(a.id, true, monday0500);
        assertTrue(on.enabled);
        assertEquals(Long.valueOf(at(TZ, 2026, 12, 21, 6, 30, 0)), os.pending.get(a.id));
    }

    @Test
    public void deletingCancelsTheTriggerThenRemovesTheAlarm() {
        Alarm a = lifecycle.save(draft(6, 30, 0, true), monday0500);
        os.log.clear();
        lifecycle.delete(a.id);
        assertEquals("cancel:" + a.id, os.log.get(0));
        assertTrue(os.pending.isEmpty());
        assertNull(repo.get(a.id));
    }

    @Test
    public void deletingOneAlarmKeepsTheOthersScheduled() {
        Alarm a = lifecycle.save(draft(6, 30, 0, true), monday0500);
        Alarm b = lifecycle.save(draft(7, 30, 0, true), monday0500);
        lifecycle.delete(a.id);
        assertEquals(1, os.pending.size());
        assertTrue(os.pending.containsKey(b.id));
    }

    @Test
    public void anAlarmTheOsRefusesIsNeverLeftEnabledButUnscheduled() {
        os.refuse = true;
        Alarm a = lifecycle.save(draft(6, 30, 0, true), monday0500);
        assertFalse(a.enabled);
        assertFalse(repo.get(a.id).enabled);
    }

    // ---- ringing ------------------------------------------------------------------------------

    @Test
    public void whenAOneShotFiresItStaysEnabledUntilDismissedAndSchedulesNothing() {
        Alarm a = lifecycle.save(draft(6, 30, 0, true), monday0500);
        long fireTime = a.nextTriggerAt;
        os.pending.clear();

        Alarm fired = lifecycle.onFired(a.id, fireTime);
        assertNotNull(fired);
        assertTrue(repo.get(a.id).enabled);
        assertTrue(os.pending.isEmpty());
    }

    @Test
    public void whenARepeatingAlarmFiresItsNextOccurrenceIsScheduledRightAway() {
        Alarm a = lifecycle.save(draft(6, 30, WEEKDAYS, true), monday0500);
        long fireTime = a.nextTriggerAt; // Monday 06:30
        lifecycle.onFired(a.id, fireTime);
        assertEquals(Long.valueOf(at(TZ, 2026, 12, 22, 6, 30, 0)), os.pending.get(a.id)); // Tuesday
    }

    @Test
    public void aSecondAlarmFiringDuringARingStillSchedulesItsFutureOccurrence() {
        Alarm ringing = lifecycle.save(draft(6, 30, 0, true), monday0500);
        Alarm second = lifecycle.save(draft(6, 31, Alarm.ALL_DAYS, true), monday0500);
        long t = at(TZ, 2026, 12, 21, 6, 31, 0);

        // first alarm is ringing (not dismissed); the second fires now
        Alarm fired = lifecycle.onFired(second.id, t);

        assertNotNull(fired);
        assertEquals("tomorrow 06:31 is already scheduled", Long.valueOf(at(TZ, 2026, 12, 22, 6, 31, 0)),
                os.pending.get(second.id));
        assertTrue("the ringing alarm is untouched", repo.get(ringing.id).enabled);
    }

    @Test
    public void firingAnUnknownOrDisabledAlarmDoesNothing() {
        assertNull(lifecycle.onFired(99, monday0500));
        Alarm a = lifecycle.save(draft(6, 30, 0, false), monday0500);
        assertNull(lifecycle.onFired(a.id, monday0500));
        assertTrue(os.pending.isEmpty());
    }

    // ---- post-dismissal -----------------------------------------------------------------------

    @Test
    public void oneShotSwitchesItselfOffOnDismissalButStaysInTheList() {
        Alarm a = lifecycle.save(draft(6, 30, 0, true), monday0500);
        long fire = a.nextTriggerAt;
        lifecycle.onFired(a.id, fire);

        Alarm done = lifecycle.onDismissed(a.id, fire + 40_000L);

        assertFalse(done.enabled);
        assertFalse("persisted", repo.get(a.id).enabled);
        assertNotNull("still in the list", repo.get(a.id));
        assertTrue(os.pending.isEmpty());
        // and it can be toggled back on
        Alarm again = lifecycle.setEnabled(a.id, true, fire + 3_600_000L);
        assertTrue(again.enabled);
        assertEquals(Long.valueOf(at(TZ, 2026, 12, 22, 6, 30, 0)), os.pending.get(a.id));
    }

    @Test
    public void repeatingAlarmStaysEnabledAndSchedulesTheNextMatchingWeekday() {
        // Friday 2027-01-01 06:30, Monday-Friday alarm -> next is Monday 2027-01-04
        long friday0500 = at(TZ, 2027, 1, 1, 5, 0, 0);
        Alarm a = lifecycle.save(draft(6, 30, WEEKDAYS, true), friday0500);
        long fire = a.nextTriggerAt;
        lifecycle.onFired(a.id, fire);

        Alarm done = lifecycle.onDismissed(a.id, fire + 45_000L);

        assertTrue(done.enabled);
        assertTrue(repo.get(a.id).enabled);
        assertEquals(at(TZ, 2027, 1, 4, 6, 30, 0), done.nextTriggerAt);
        assertEquals(Long.valueOf(at(TZ, 2027, 1, 4, 6, 30, 0)), os.pending.get(a.id));
    }

    @Test
    public void finishingTheShakesWithinTheSameMinuteNeverRingsTheSameMinuteAgain() {
        Alarm a = lifecycle.save(draft(6, 30, Alarm.ALL_DAYS, true), monday0500);
        long fire = at(TZ, 2026, 12, 21, 6, 30, 0);
        lifecycle.onFired(a.id, fire);

        // 30 shakes in 15 seconds
        Alarm done = lifecycle.onDismissed(a.id, fire + 15_000L);

        assertEquals("tomorrow, not today at the same minute", at(TZ, 2026, 12, 22, 6, 30, 0), done.nextTriggerAt);
        assertEquals(Long.valueOf(at(TZ, 2026, 12, 22, 6, 30, 0)), os.pending.get(a.id));
    }

    @Test
    public void dismissalOfADeletedAlarmIsHarmless() {
        assertNull(lifecycle.onDismissed(123, monday0500));
    }

    // ---- reconciliation (boot, launch, clock/timezone change) ----------------------------------

    @Test
    public void bootPutsFutureTriggersBackAtTheSameInstant() {
        Alarm a = lifecycle.save(draft(6, 30, WEEKDAYS, true), monday0500);
        os.pending.clear(); // reboot wiped the OS alarms

        lifecycle.reconcileAll(monday0500 + 60_000L, AlarmLifecycle.Reason.BOOT, Collections.emptySet());

        assertEquals(Long.valueOf(a.nextTriggerAt), os.pending.get(a.id));
    }

    @Test
    public void bootRingsAnAlarmMissedByLessThanTheGraceWindow() {
        Alarm a = lifecycle.save(draft(6, 30, 0, true), monday0500);
        long now = a.nextTriggerAt + 60_000L; // phone booted one minute late
        os.pending.clear();

        lifecycle.reconcileAll(now, AlarmLifecycle.Reason.BOOT, Collections.emptySet());

        assertEquals(Long.valueOf(now + AlarmLifecycle.REFIRE_DELAY_MS), os.pending.get(a.id));
        assertTrue(repo.get(a.id).enabled);
    }

    @Test
    public void bootDropsAOneShotMissedByALongTime() {
        Alarm a = lifecycle.save(draft(6, 30, 0, true), monday0500);
        long now = a.nextTriggerAt + 3 * 3_600_000L;
        lifecycle.reconcileAll(now, AlarmLifecycle.Reason.BOOT, Collections.emptySet());
        assertFalse(repo.get(a.id).enabled);
        assertTrue(os.pending.isEmpty());
    }

    @Test
    public void bootMovesARepeatingAlarmMissedByALongTimeToItsNextOccurrence() {
        Alarm a = lifecycle.save(draft(6, 30, Alarm.ALL_DAYS, true), monday0500);
        long now = a.nextTriggerAt + 3 * 3_600_000L; // Monday 09:30
        lifecycle.reconcileAll(now, AlarmLifecycle.Reason.BOOT, Collections.emptySet());
        assertTrue(repo.get(a.id).enabled);
        assertEquals(Long.valueOf(at(TZ, 2026, 12, 22, 6, 30, 0)), os.pending.get(a.id));
    }

    @Test
    public void appLaunchRestoresAMissingOsTriggerButNeverRingsAMissedAlarm() {
        Alarm future = lifecycle.save(draft(9, 0, 0, true), monday0500);
        Alarm missed = lifecycle.save(draft(4, 0, Alarm.ALL_DAYS, true), at(TZ, 2026, 12, 20, 23, 0, 0));
        os.pending.clear();
        long now = monday0500; // missed alarm was due at 04:00 today

        lifecycle.reconcileAll(now, AlarmLifecycle.Reason.LAUNCH, Collections.emptySet());

        assertEquals(Long.valueOf(future.nextTriggerAt), os.pending.get(future.id));
        assertEquals("a missed alarm waits for its next occurrence instead of ringing late",
                Long.valueOf(at(TZ, 2026, 12, 22, 4, 0, 0)), os.pending.get(missed.id));
    }

    @Test
    public void disabledAlarmsAreNeverScheduledByReconciliation() {
        Alarm off = lifecycle.save(draft(6, 30, 0, false), monday0500);
        for (AlarmLifecycle.Reason r : AlarmLifecycle.Reason.values()) {
            lifecycle.reconcileAll(monday0500, r, Collections.emptySet());
        }
        assertFalse(os.pending.containsKey(off.id));
    }

    @Test
    public void alarmsCurrentlyRingingOrQueuedAreLeftAlone() {
        Alarm a = lifecycle.save(draft(6, 30, 0, true), monday0500);
        long fired = a.nextTriggerAt;
        lifecycle.onFired(a.id, fired); // one-shot: enabled, nothing scheduled
        os.log.clear();

        lifecycle.reconcileAll(fired + 10_000L, AlarmLifecycle.Reason.LAUNCH, Collections.singleton(a.id));

        assertTrue("still enabled (not treated as missed)", repo.get(a.id).enabled);
        assertTrue(os.log.isEmpty());
    }

    @Test
    public void timezoneChangeReResolvesEveryTimeOfDay() {
        TimeZone ny = TimeZone.getTimeZone("America/New_York");
        FakeRepo r = new FakeRepo();
        FakeOs o = new FakeOs();
        long now = at(ny, 2027, 1, 5, 12, 0, 0);

        // saved while the phone was in Sao Paulo: 07:00 there
        Alarm a = new AlarmLifecycle(r, o, TZ).save(draft(7, 0, Alarm.ALL_DAYS, true), now);
        long spTrigger = a.nextTriggerAt;

        // phone lands in New York
        new AlarmLifecycle(r, o, ny).reconcileAll(now, AlarmLifecycle.Reason.CLOCK_CHANGED, Collections.emptySet());

        long expected = at(ny, 2027, 1, 6, 7, 0, 0);
        assertEquals(Long.valueOf(expected), o.pending.get(a.id));
        assertTrue("it moved", expected != spTrigger);
    }

    @Test
    public void manualClockChangeReschedulesFromTheNewTime() {
        Alarm a = lifecycle.save(draft(6, 30, Alarm.ALL_DAYS, true), monday0500);
        long newNow = at(TZ, 2026, 12, 21, 7, 0, 0); // user set the clock past the alarm
        lifecycle.reconcileAll(newNow, AlarmLifecycle.Reason.CLOCK_CHANGED, Collections.emptySet());
        assertEquals(Long.valueOf(at(TZ, 2026, 12, 22, 6, 30, 0)), os.pending.get(a.id));
    }

    @Test
    public void launchLeavesAJustDueAlarmAloneBecauseItsTriggerIsBeingDelivered() {
        Alarm a = lifecycle.save(draft(6, 30, 0, true), monday0500);
        long justDue = a.nextTriggerAt + 2_000L; // user opened the app 2 s after it was due
        os.log.clear();

        lifecycle.reconcileAll(justDue, AlarmLifecycle.Reason.LAUNCH, Collections.emptySet());

        assertTrue("a one-shot must not be disabled before the service rings it", repo.get(a.id).enabled);
        assertTrue(os.log.isEmpty());
    }

    @Test
    public void launchStillTreatsAnAlarmMissedLongAgoAsMissed() {
        Alarm a = lifecycle.save(draft(6, 30, 0, true), monday0500);
        lifecycle.reconcileAll(a.nextTriggerAt + AlarmLifecycle.LAUNCH_DUE_TOLERANCE_MS + 1_000L,
                AlarmLifecycle.Reason.LAUNCH, Collections.emptySet());
        assertFalse(repo.get(a.id).enabled);
    }
}
