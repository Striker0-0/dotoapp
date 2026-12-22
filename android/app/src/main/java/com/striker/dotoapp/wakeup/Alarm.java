package com.striker.dotoapp.wakeup;

/**
 * One saved alarm definition (immutable). The ringing session (RINGING / SHAKING / DISMISSED) is
 * kept separately in the state machine; an Alarm never carries it.
 */
public final class Alarm {
    public static final int MAX_LABEL = 40;
    public static final int ALL_DAYS = 0x7F;

    /** Stable unique id (> 0). Also used to derive the OS scheduling request code. */
    public final int id;
    /** 0-23. */
    public final int hour;
    /** 0-59. */
    public final int minute;
    /** Bit 0 = Sunday ... bit 6 = Saturday (java.util.Calendar.DAY_OF_WEEK - 1). 0 = one-shot. */
    public final int repeatDays;
    public final boolean enabled;
    /** Empty string = the device's default alarm sound. */
    public final String soundUri;
    /** Cached display name of the sound. */
    public final String soundTitle;
    public final String label;
    /** Wall-clock ms of the next scheduled ring; 0 when nothing is scheduled. */
    public final long nextTriggerAt;

    public Alarm(int id, int hour, int minute, int repeatDays, boolean enabled, String soundUri,
                 String soundTitle, String label, long nextTriggerAt) {
        this.id = id;
        this.hour = Math.floorMod(hour, 24);
        this.minute = Math.floorMod(minute, 60);
        this.repeatDays = repeatDays & ALL_DAYS;
        this.enabled = enabled;
        this.soundUri = soundUri == null ? "" : soundUri;
        this.soundTitle = soundTitle == null ? "" : soundTitle;
        String trimmed = label == null ? "" : label.trim();
        this.label = trimmed.length() > MAX_LABEL ? trimmed.substring(0, MAX_LABEL) : trimmed;
        this.nextTriggerAt = Math.max(0L, nextTriggerAt);
    }

    /** No repeat days: rings once, then switches itself off. */
    public boolean isOneShot() {
        return repeatDays == 0;
    }

    /** @param calendarDayOfWeek java.util.Calendar.SUNDAY (1) .. SATURDAY (7) */
    public boolean repeatsOn(int calendarDayOfWeek) {
        return ((repeatDays >> (calendarDayOfWeek - 1)) & 1) == 1;
    }

    public Alarm withId(int newId) {
        return new Alarm(newId, hour, minute, repeatDays, enabled, soundUri, soundTitle, label, nextTriggerAt);
    }

    public Alarm withEnabled(boolean value) {
        return new Alarm(id, hour, minute, repeatDays, value, soundUri, soundTitle, label, nextTriggerAt);
    }

    public Alarm withNextTrigger(long at) {
        return new Alarm(id, hour, minute, repeatDays, enabled, soundUri, soundTitle, label, at);
    }

    @Override
    public boolean equals(Object o) {
        if (this == o) return true;
        if (!(o instanceof Alarm)) return false;
        Alarm a = (Alarm) o;
        return id == a.id && hour == a.hour && minute == a.minute && repeatDays == a.repeatDays
                && enabled == a.enabled && nextTriggerAt == a.nextTriggerAt
                && soundUri.equals(a.soundUri) && soundTitle.equals(a.soundTitle) && label.equals(a.label);
    }

    @Override
    public int hashCode() {
        return 31 * id + 17 * hour + minute;
    }

    @Override
    public String toString() {
        return "Alarm#" + id + " " + hour + ":" + minute + " days=" + repeatDays + (enabled ? " on" : " off")
                + " next=" + nextTriggerAt;
    }
}
