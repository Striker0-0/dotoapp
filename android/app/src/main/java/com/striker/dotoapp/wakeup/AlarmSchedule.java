package com.striker.dotoapp.wakeup;

import java.util.Calendar;
import java.util.TimeZone;

/** Pure time math for alarms. Local calendar arithmetic only: never adds fixed 24 h offsets. */
public final class AlarmSchedule {
    private AlarmSchedule() {}

    /**
     * The next moment this alarm should ring: strictly AFTER {@code nowMs}.
     *
     * - One-shot: today at hour:minute if still ahead, otherwise tomorrow.
     * - Repeating: the next selected weekday (today included while still ahead, wrapping into the
     *   next week).
     * - Today's time equal to, or earlier than, "now" never counts. So finishing the shakes within
     *   the same minute can never re-trigger the same ring.
     *
     * Calendar field arithmetic (year/month/day set leniently, then hour/minute) keeps the wall-clock
     * time across month and year rollovers and DST changes. A time that does not exist (spring-forward
     * gap) resolves to the first valid moment after the gap.
     */
    public static long computeNextTriggerTime(Alarm alarm, long nowMs, TimeZone tz) {
        Calendar today = Calendar.getInstance(tz);
        today.setTimeInMillis(nowMs);
        int year = today.get(Calendar.YEAR);
        int month = today.get(Calendar.MONTH);
        int day = today.get(Calendar.DAY_OF_MONTH);

        // 8 candidate days cover "same weekday next week" for repeating alarms.
        for (int offset = 0; offset <= 7; offset++) {
            Calendar c = Calendar.getInstance(tz);
            c.setLenient(true);
            c.clear();
            c.set(year, month, day + offset, alarm.hour, alarm.minute, 0);
            long at = c.getTimeInMillis();
            if (at <= nowMs) continue;
            if (!alarm.isOneShot() && !alarm.repeatsOn(c.get(Calendar.DAY_OF_WEEK))) continue;
            return at;
        }
        // Unreachable for valid alarms; keeps the contract (strictly in the future) regardless.
        return nowMs + 24L * 60L * 60L * 1000L;
    }
}
