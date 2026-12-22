package com.striker.dotoapp.wakeup;

import java.util.List;

/** Persistent list of alarms (SharedPreferences in production, a map in tests). */
public interface AlarmRepository {
    List<Alarm> all();

    /** Null if there is no alarm with this id. */
    Alarm get(int id);

    /** Inserts or replaces by id. */
    void put(Alarm alarm);

    void remove(int id);

    /** A fresh, never-used id (> 0). */
    int nextId();
}
