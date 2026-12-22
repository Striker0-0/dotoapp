package com.striker.dotoapp.wakeup;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Calendar;
import java.util.TimeZone;

public class AlarmScheduleTest {
    private static final TimeZone SP = TimeZone.getTimeZone("America/Sao_Paulo");
    private static final TimeZone NY = TimeZone.getTimeZone("America/New_York");
    private static final long HOUR = 3_600_000L;
    private static final long DAY = 24 * HOUR;

    // Weekday bits: Sunday = 0 ... Saturday = 6
    private static final int SUN = 1, MON = 2, TUE = 4, WED = 8, THU = 16, FRI = 32, SAT = 64;
    private static final int WEEKDAYS = MON | TUE | WED | THU | FRI;
    private static final int WEEKENDS = SAT | SUN;

    /** month is 1-12. */
    private static long at(TimeZone tz, int y, int mo, int d, int h, int mi, int s) {
        Calendar c = Calendar.getInstance(tz);
        c.clear();
        c.set(y, mo - 1, d, h, mi, s);
        return c.getTimeInMillis();
    }

    private static Alarm alarm(int h, int m, int days) {
        return new Alarm(1, h, m, days, true, "", "", "", 0L);
    }

    private static long next(Alarm a, long now, TimeZone tz) {
        return AlarmSchedule.computeNextTriggerTime(a, now, tz);
    }

    // 2026-12-21 is a Monday. 2027-01-01 is a Friday.

    @Test
    public void oneShotLaterTodayRingsToday() {
        long now = at(SP, 2026, 12, 21, 5, 0, 0);
        assertEquals(at(SP, 2026, 12, 21, 6, 30, 0), next(alarm(6, 30, 0), now, SP));
    }

    @Test
    public void oneShotAlreadyPassedTodayRollsToTomorrow() {
        long now = at(SP, 2026, 12, 21, 7, 0, 0);
        assertEquals(at(SP, 2026, 12, 22, 6, 30, 0), next(alarm(6, 30, 0), now, SP));
    }

    @Test
    public void currentMinuteNeverRetriggers() {
        Alarm a = alarm(6, 30, 0);
        // 15 seconds into the alarm's own minute (e.g. shakes finished in 15 s) -> tomorrow
        assertEquals(at(SP, 2026, 12, 22, 6, 30, 0), next(a, at(SP, 2026, 12, 21, 6, 30, 15), SP));
        // exactly at the trigger instant -> strictly later, so tomorrow
        assertEquals(at(SP, 2026, 12, 22, 6, 30, 0), next(a, at(SP, 2026, 12, 21, 6, 30, 0), SP));
        // one second before -> still today
        assertEquals(at(SP, 2026, 12, 21, 6, 30, 0), next(a, at(SP, 2026, 12, 21, 6, 29, 59), SP));
    }

    @Test
    public void repeatingSingleDay() {
        Alarm wed = alarm(6, 30, WED); // 2026-12-23 is a Wednesday
        assertEquals("Monday -> this Wednesday", at(SP, 2026, 12, 23, 6, 30, 0),
                next(wed, at(SP, 2026, 12, 21, 12, 0, 0), SP));
        assertEquals("Wednesday before the time -> today", at(SP, 2026, 12, 23, 6, 30, 0),
                next(wed, at(SP, 2026, 12, 23, 6, 0, 0), SP));
        assertEquals("Wednesday after the time -> next Wednesday", at(SP, 2026, 12, 30, 6, 30, 0),
                next(wed, at(SP, 2026, 12, 23, 7, 0, 0), SP));
    }

    @Test
    public void weekdaysSkipTheWeekend() {
        Alarm a = alarm(6, 30, WEEKDAYS);
        assertEquals("Friday evening -> Monday", at(SP, 2027, 1, 4, 6, 30, 0),
                next(a, at(SP, 2027, 1, 1, 19, 0, 0), SP));
        assertEquals("Thursday evening -> Friday across the year rollover", at(SP, 2027, 1, 1, 6, 30, 0),
                next(a, at(SP, 2026, 12, 31, 20, 0, 0), SP));
        assertEquals("Saturday morning -> Monday", at(SP, 2027, 1, 4, 6, 30, 0),
                next(a, at(SP, 2027, 1, 2, 5, 0, 0), SP));
    }

    @Test
    public void weekends() {
        Alarm a = alarm(9, 0, WEEKENDS);
        assertEquals("Saturday after the time -> Sunday", at(SP, 2027, 1, 3, 9, 0, 0),
                next(a, at(SP, 2027, 1, 2, 10, 0, 0), SP));
        assertEquals("Sunday after the time -> next Saturday", at(SP, 2027, 1, 9, 9, 0, 0),
                next(a, at(SP, 2027, 1, 3, 10, 0, 0), SP));
        assertEquals("Wednesday -> Saturday", at(SP, 2027, 1, 2, 9, 0, 0),
                next(a, at(SP, 2026, 12, 30, 10, 0, 0), SP));
    }

    @Test
    public void everyDay() {
        Alarm a = alarm(6, 0, Alarm.ALL_DAYS);
        assertEquals(at(SP, 2026, 12, 22, 6, 0, 0), next(a, at(SP, 2026, 12, 21, 6, 0, 1), SP));
        assertEquals(at(SP, 2026, 12, 21, 6, 0, 0), next(a, at(SP, 2026, 12, 21, 5, 59, 0), SP));
    }

    @Test
    public void wrapsPastSaturdayIntoNextWeek() {
        assertEquals("Monday-only alarm, asked on Saturday", at(SP, 2027, 1, 4, 6, 30, 0),
                next(alarm(6, 30, MON), at(SP, 2027, 1, 2, 12, 0, 0), SP));
        assertEquals("Sunday+Monday, asked on Saturday afternoon -> Sunday", at(SP, 2027, 1, 3, 6, 30, 0),
                next(alarm(6, 30, SUN | MON), at(SP, 2027, 1, 2, 12, 0, 0), SP));
        assertEquals("Saturday-only, asked just after it rang -> a week later", at(SP, 2027, 1, 9, 6, 30, 0),
                next(alarm(6, 30, SAT), at(SP, 2027, 1, 2, 6, 31, 0), SP));
    }

    @Test
    public void monthAndYearRollovers() {
        assertEquals(at(SP, 2028, 2, 1, 6, 0, 0), next(alarm(6, 0, 0), at(SP, 2028, 1, 31, 23, 0, 0), SP));
        assertEquals(at(SP, 2027, 1, 1, 6, 0, 0), next(alarm(6, 0, 0), at(SP, 2026, 12, 31, 23, 0, 0), SP));
        assertEquals("leap day exists in 2028", at(SP, 2028, 2, 29, 6, 0, 0),
                next(alarm(6, 0, 0), at(SP, 2028, 2, 28, 7, 0, 0), SP));
        assertEquals("no leap day in 2027", at(SP, 2027, 3, 1, 6, 0, 0),
                next(alarm(6, 0, 0), at(SP, 2027, 2, 28, 7, 0, 0), SP));
    }

    @Test
    public void dstSpringForwardKeepsTheWallClockTime() {
        // US clocks jump forward on Sunday 2027-03-14: that local day is only 23 hours long.
        Alarm daily = alarm(7, 0, Alarm.ALL_DAYS);
        long now = at(NY, 2027, 3, 13, 8, 0, 0);
        long result = next(daily, now, NY);
        assertEquals(at(NY, 2027, 3, 14, 7, 0, 0), result);
        assertEquals("08:00 EST -> 07:00 EDT is 22 real hours (23 on the clock minus the skipped hour)", 22 * HOUR, result - now);
        assertNotEquals("a fixed +24 h would land at 08:00", now + DAY, result);
    }

    @Test
    public void dstFallBackKeepsTheWallClockTime() {
        // US clocks go back on Sunday 2027-11-07: that local day is 25 hours long.
        Alarm daily = alarm(7, 0, Alarm.ALL_DAYS);
        long now = at(NY, 2027, 11, 6, 8, 0, 0);
        long result = next(daily, now, NY);
        assertEquals(at(NY, 2027, 11, 7, 7, 0, 0), result);
        assertEquals("08:00 EDT -> 07:00 EST is exactly 24 hours", DAY, result - now);
    }

    @Test
    public void timeThatDoesNotExistRingsAtTheFirstValidMomentAfterTheGap() {
        Alarm a = alarm(2, 30, Alarm.ALL_DAYS); // 02:30 does not exist on 2027-03-14 in New York
        long now = at(NY, 2027, 3, 13, 12, 0, 0);
        long result = next(a, now, NY);
        assertEquals(at(NY, 2027, 3, 14, 3, 30, 0), result);
        assertTrue(result > now);
    }

    @Test
    public void usesTheGivenTimezone() {
        Alarm a = alarm(7, 0, 0);
        long now = at(NY, 2027, 1, 5, 6, 0, 0); // 06:00 in New York
        assertEquals(at(NY, 2027, 1, 5, 7, 0, 0), next(a, now, NY));
        long tokyo = next(a, now, TimeZone.getTimeZone("Asia/Tokyo")); // already 20:00 there
        assertEquals(at(TimeZone.getTimeZone("Asia/Tokyo"), 2027, 1, 6, 7, 0, 0), tokyo);
    }

    @Test
    public void alwaysStrictlyInTheFutureWithinEightDaysAndOnTheRightTimeAndDay() {
        int[] masks = {0, SUN, MON, WEEKDAYS, WEEKENDS, SAT | WED, Alarm.ALL_DAYS};
        for (TimeZone tz : new TimeZone[]{SP, NY}) {
            long start = at(tz, 2027, 1, 1, 0, 0, 0);
            for (long t = start; t < start + 400 * DAY; t += 7 * HOUR + 13 * 60_000L) {
                for (int mask : masks) {
                    Alarm a = alarm(6, 45, mask);
                    long result = next(a, t, tz);
                    assertTrue("strictly after now", result > t);
                    assertTrue("within 8 days", result - t <= 8 * DAY);
                    Calendar c = Calendar.getInstance(tz);
                    c.setTimeInMillis(result);
                    assertEquals(6, c.get(Calendar.HOUR_OF_DAY));
                    assertEquals(45, c.get(Calendar.MINUTE));
                    if (mask != 0) assertTrue(a.repeatsOn(c.get(Calendar.DAY_OF_WEEK)));
                }
            }
        }
    }
}
