package com.striker.dotoapp.wakeup;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * The saved alarms, persisted natively (not in the web view's storage) so they can be rescheduled
 * after a reboot and updated after a dismissal without the web layer running.
 */
public final class AlarmStore implements AlarmRepository {
    private static final String PREFS = "alarms";
    private static final String K_LIST = "list";
    private static final String K_NEXT_ID = "next_id";
    /** The service, receivers and plugin all touch the list from different threads. */
    private static final Object LOCK = new Object();

    private final SharedPreferences prefs;

    public AlarmStore(Context context) {
        prefs = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    @Override
    public List<Alarm> all() {
        synchronized (LOCK) {
            return load();
        }
    }

    @Override
    public Alarm get(int id) {
        synchronized (LOCK) {
            for (Alarm a : load()) if (a.id == id) return a;
            return null;
        }
    }

    @Override
    public void put(Alarm alarm) {
        synchronized (LOCK) {
            List<Alarm> list = load();
            boolean replaced = false;
            for (int i = 0; i < list.size(); i++) {
                if (list.get(i).id == alarm.id) {
                    list.set(i, alarm);
                    replaced = true;
                    break;
                }
            }
            if (!replaced) list.add(alarm);
            save(list);
        }
    }

    @Override
    public void remove(int id) {
        synchronized (LOCK) {
            List<Alarm> list = load();
            for (int i = 0; i < list.size(); i++) {
                if (list.get(i).id == id) {
                    list.remove(i);
                    break;
                }
            }
            save(list);
        }
    }

    @Override
    public int nextId() {
        synchronized (LOCK) {
            int next = Math.max(1, prefs.getInt(K_NEXT_ID, 1));
            prefs.edit().putInt(K_NEXT_ID, next + 1).commit();
            return next;
        }
    }

    public void registerListener(SharedPreferences.OnSharedPreferenceChangeListener l) {
        prefs.registerOnSharedPreferenceChangeListener(l);
    }

    public void unregisterListener(SharedPreferences.OnSharedPreferenceChangeListener l) {
        prefs.unregisterOnSharedPreferenceChangeListener(l);
    }

    // ---- JSON ---------------------------------------------------------------------------------

    private List<Alarm> load() {
        List<Alarm> out = new ArrayList<>();
        String raw = prefs.getString(K_LIST, "[]");
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                int id = o.optInt("id", 0);
                if (id <= 0) continue;
                out.add(new Alarm(id, o.optInt("hour", 0), o.optInt("minute", 0), o.optInt("days", 0),
                        o.optBoolean("enabled", false), o.optString("soundUri", ""),
                        o.optString("soundTitle", ""), o.optString("label", ""), o.optLong("next", 0L)));
            }
        } catch (JSONException ignored) {
            // corrupt data: behave as an empty list rather than crash the alarm path
        }
        return out;
    }

    private void save(List<Alarm> list) {
        JSONArray arr = new JSONArray();
        try {
            for (Alarm a : list) {
                JSONObject o = new JSONObject();
                o.put("id", a.id);
                o.put("hour", a.hour);
                o.put("minute", a.minute);
                o.put("days", a.repeatDays);
                o.put("enabled", a.enabled);
                o.put("soundUri", a.soundUri);
                o.put("soundTitle", a.soundTitle);
                o.put("label", a.label);
                o.put("next", a.nextTriggerAt);
                arr.put(o);
            }
        } catch (JSONException e) {
            return; // cannot happen for these value types
        }
        prefs.edit().putString(K_LIST, arr.toString()).commit();
    }
}
