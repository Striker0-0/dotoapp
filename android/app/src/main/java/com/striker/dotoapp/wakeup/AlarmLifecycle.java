package com.striker.dotoapp.wakeup;

import java.util.Set;
import java.util.TimeZone;

/**
 * Keeps the saved alarms and the OS schedule in sync. Pure logic: the OS (AlarmManager) and the
 * storage are injected, so every rule below is unit-tested on the JVM.
 *
 * Every alarm has its own OS trigger, addressed by the alarm id, so several alarms never overwrite
 * each other.
 */
public final class AlarmLifecycle {

    /** The operating system's exact-alarm scheduling. */
    public interface Scheduler {
        /** Schedules (replacing any earlier trigger of the same alarm). False if the OS refused. */
        boolean schedule(int alarmId, long triggerAtMs);

        void cancel(int alarmId);
    }

    /** Why all alarms are being re-checked. */
    public enum Reason {
        /** Device rebooted or the app was updated: OS alarms are gone. */
        BOOT,
        /** Timezone or wall clock changed: every time of day must be re-resolved. */
        CLOCK_CHANGED,
        /** App opened: make sure the OS schedule matches what is saved. */
        LAUNCH
    }

    /** After a reboot, an alarm missed by up to this long still rings (the phone was just off). */
    public static final long BOOT_GRACE_MS = 5L * 60L * 1000L;
    /**
     * On app launch an alarm that became due this very moment is left alone: its trigger is being
     * delivered and the service is about to ring it. Reconciling it as "missed" would disable it.
     */
    public static final long LAUNCH_DUE_TOLERANCE_MS = 30_000L;
    /** Delay used to re-fire an alarm that is due right now. */
    public static final long REFIRE_DELAY_MS = 1_000L;

    private final AlarmRepository repo;
    private final Scheduler os;
    private final TimeZone tz;

    public AlarmLifecycle(AlarmRepository repo, Scheduler os, TimeZone tz) {
        this.repo = repo;
        this.os = os;
        this.tz = tz;
    }

    // ---- user actions -------------------------------------------------------------------------

    /**
     * Creates (id <= 0) or edits an alarm. Any previously scheduled trigger of that alarm is
     * cancelled first, then the new one is scheduled if the alarm is enabled.
     */
    public Alarm save(Alarm draft, long nowMs) {
        int id = draft.id > 0 ? draft.id : repo.nextId();
        if (repo.get(id) != null) os.cancel(id);
        return scheduleAndStore(draft.withId(id), nowMs);
    }

    public Alarm setEnabled(int id, boolean enabled, long nowMs) {
        Alarm a = repo.get(id);
        if (a == null) return null;
        os.cancel(id);
        return scheduleAndStore(a.withEnabled(enabled), nowMs);
    }

    /** Cancels the OS trigger first, then forgets the alarm. */
    public void delete(int id) {
        os.cancel(id);
        repo.remove(id);
    }

    // ---- ringing hooks ------------------------------------------------------------------------

    /**
     * The OS fired this alarm. A repeating alarm schedules its next occurrence right away so it can
     * never be lost (even if the ring is never dismissed, or another alarm is ringing). A one-shot
     * stays enabled until it is dismissed. Returns null if there is nothing to ring.
     */
    public Alarm onFired(int id, long nowMs) {
        Alarm a = repo.get(id);
        if (a == null || !a.enabled) return null;
        if (a.isOneShot()) {
            Alarm fired = a.withNextTrigger(0L);
            repo.put(fired);
            return fired;
        }
        return scheduleAndStore(a, nowMs);
    }

    /**
     * Post-dismissal hook (the shakes reached 0).
     * One-shot: switches itself off, stays in the list. Repeating: stays enabled and schedules the
     * next matching weekday strictly after now (so the same minute can never ring twice).
     */
    public Alarm onDismissed(int id, long nowMs) {
        Alarm a = repo.get(id);
        if (a == null) return null;
        if (a.isOneShot()) {
            os.cancel(id);
            Alarm off = a.withEnabled(false).withNextTrigger(0L);
            repo.put(off);
            return off;
        }
        os.cancel(id);
        return scheduleAndStore(a, nowMs);
    }

    // ---- reconciliation -----------------------------------------------------------------------

    /**
     * Re-creates the OS schedule of all alarms. {@code ringingIds} are alarms currently ringing or
     * waiting to ring; they are left alone (their session is handled by the service).
     */
    public void reconcileAll(long nowMs, Reason reason, Set<Integer> ringingIds) {
        for (Alarm a : repo.all()) {
            if (ringingIds != null && ringingIds.contains(a.id)) continue;
            if (!a.enabled) {
                os.cancel(a.id);
                if (a.nextTriggerAt != 0L) repo.put(a.withNextTrigger(0L));
                continue;
            }
            switch (reason) {
                case CLOCK_CHANGED:
                    os.cancel(a.id);
                    scheduleAndStore(a, nowMs);
                    break;
                case BOOT:
                case LAUNCH:
                default:
                    reconcileKeepingSchedule(a, nowMs, reason == Reason.BOOT);
                    break;
            }
        }
    }

    private void reconcileKeepingSchedule(Alarm a, long nowMs, boolean allowGraceRing) {
        long due = a.nextTriggerAt;
        if (due > nowMs) { // still in the future: put the same instant back
            if (!os.schedule(a.id, due)) repo.put(a.withEnabled(false).withNextTrigger(0L));
            return;
        }
        if (due > 0L && !allowGraceRing && nowMs - due < LAUNCH_DUE_TOLERANCE_MS) {
            return; // launch: the OS trigger is firing right now
        }
        if (due > 0L && allowGraceRing && nowMs - due <= BOOT_GRACE_MS) {
            // The phone was off at ring time, but only just: ring now.
            long at = nowMs + REFIRE_DELAY_MS;
            if (os.schedule(a.id, at)) repo.put(a.withNextTrigger(at));
            else repo.put(a.withEnabled(false).withNextTrigger(0L));
            return;
        }
        // Missed (or never scheduled).
        if (a.isOneShot()) {
            os.cancel(a.id);
            repo.put(a.withEnabled(false).withNextTrigger(0L));
        } else {
            os.cancel(a.id);
            scheduleAndStore(a, nowMs);
        }
    }

    // ---- internals ----------------------------------------------------------------------------

    private Alarm scheduleAndStore(Alarm a, long nowMs) {
        if (!a.enabled) {
            Alarm off = a.withNextTrigger(0L);
            repo.put(off);
            return off;
        }
        long next = AlarmSchedule.computeNextTriggerTime(a, nowMs, tz);
        if (!os.schedule(a.id, next)) {
            // The OS refused (exact-alarm permission revoked): never leave an "on" alarm that cannot ring.
            Alarm off = a.withEnabled(false).withNextTrigger(0L);
            repo.put(off);
            return off;
        }
        Alarm scheduled = a.withNextTrigger(next);
        repo.put(scheduled);
        return scheduled;
    }
}
