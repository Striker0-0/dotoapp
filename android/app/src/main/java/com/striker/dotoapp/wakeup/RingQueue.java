package com.striker.dotoapp.wakeup;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * Alarms that fired while another alarm was already ringing. They wait here (first come, first
 * served, no duplicates) and ring one after another once the current one is dismissed.
 */
public final class RingQueue {
    private final LinkedHashSet<Integer> ids = new LinkedHashSet<>();

    /** Adds an alarm unless it is already waiting. */
    public void offer(int alarmId) {
        ids.add(alarmId);
    }

    /** Next waiting alarm id, or -1 if none. */
    public int poll() {
        if (ids.isEmpty()) return -1;
        Integer first = ids.iterator().next();
        ids.remove(first);
        return first;
    }

    public void remove(int alarmId) {
        ids.remove(alarmId);
    }

    public boolean isEmpty() {
        return ids.isEmpty();
    }

    public Set<Integer> snapshot() {
        return new LinkedHashSet<>(ids);
    }

    /** "3,7" form used to persist the queue. */
    public String serialize() {
        StringBuilder sb = new StringBuilder();
        for (int id : ids) {
            if (sb.length() > 0) sb.append(',');
            sb.append(id);
        }
        return sb.toString();
    }

    public static RingQueue parse(String csv) {
        RingQueue q = new RingQueue();
        if (csv == null || csv.isEmpty()) return q;
        List<String> parts = new ArrayList<>();
        for (String p : csv.split(",")) parts.add(p.trim());
        for (String p : parts) {
            try {
                q.offer(Integer.parseInt(p));
            } catch (NumberFormatException ignored) {
                // skip a corrupt entry
            }
        }
        return q;
    }
}
