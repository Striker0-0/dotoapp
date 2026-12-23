package com.striker.dotoapp.alarm;

import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.text.format.DateFormat;

import androidx.core.app.NotificationManagerCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

/**
 * Bridge between the web UI and the native alarm engine. It holds no alarm logic: alarms are
 * created/edited/toggled/deleted through {@link AlarmLifecycle} (which keeps the OS schedule in
 * sync); ringing is owned by {@link AlarmService}. Changes are pushed to JS as "alarmsChanged" and
 * "stateChange".
 */
@CapacitorPlugin(name = "Alarms")
public class AlarmPlugin extends Plugin {
    private final Handler main = new Handler(Looper.getMainLooper());
    private RingSessionStore session;
    private AlarmStore alarmStore;
    private SharedPreferences.OnSharedPreferenceChangeListener sessionListener;
    private SharedPreferences.OnSharedPreferenceChangeListener alarmListener;
    private MediaPlayer preview;

    @Override
    public void load() {
        session = new RingSessionStore(getContext());
        alarmStore = new AlarmStore(getContext());
        sessionListener = (prefs, key) -> notifyListeners("stateChange", ringStatus());
        alarmListener = (prefs, key) -> notifyListeners("alarmsChanged", new JSObject());
        session.registerListener(sessionListener);
        alarmStore.registerListener(alarmListener);
    }

    @Override
    protected void handleOnPause() {
        main.post(this::stopPreviewNow); // leaving the app ends any preview
    }

    @Override
    protected void handleOnDestroy() {
        if (session != null && sessionListener != null) session.unregisterListener(sessionListener);
        if (alarmStore != null && alarmListener != null) alarmStore.unregisterListener(alarmListener);
        main.post(this::stopPreviewNow);
    }

    // ---- reading ------------------------------------------------------------------------------

    /** Alarms (sorted by time of day) plus what the screen needs to draw them. */
    @PluginMethod
    public void getAlarms(PluginCall call) {
        List<Alarm> list = new ArrayList<>(alarmStore.all());
        Collections.sort(list, new Comparator<Alarm>() {
            @Override public int compare(Alarm a, Alarm b) {
                int byTime = Integer.compare(a.hour * 60 + a.minute, b.hour * 60 + b.minute);
                return byTime != 0 ? byTime : Integer.compare(a.id, b.id);
            }
        });
        JSArray arr = new JSArray();
        for (Alarm a : list) arr.put(toJson(a));

        JSObject res = ringStatus();
        res.put("alarms", arr);
        // The device's own 12h/24h setting and week start, so the screen matches the system Clock app.
        res.put("is24Hour", DateFormat.is24HourFormat(getContext()));
        res.put("firstDayOfWeek", Calendar.getInstance().getFirstDayOfWeek()); // 1 = Sunday ... 7 = Saturday
        call.resolve(res);
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(ringStatus());
    }

    @PluginMethod
    public void getPermissions(PluginCall call) {
        Context c = getContext();
        JSObject o = new JSObject();
        o.put("notifications", NotificationManagerCompat.from(c).areNotificationsEnabled());
        o.put("exactAlarm", AlarmClockScheduler.canScheduleExact(c));
        boolean fullScreen = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            NotificationManager nm = c.getSystemService(NotificationManager.class);
            fullScreen = nm != null && nm.canUseFullScreenIntent();
        }
        o.put("fullScreenIntent", fullScreen);
        o.put("overlay", Settings.canDrawOverlays(c));
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        o.put("batteryUnrestricted", pm != null && pm.isIgnoringBatteryOptimizations(c.getPackageName()));
        call.resolve(o);
    }

    private JSObject ringStatus() {
        RingSessionStore.Snapshot s = session.read();
        JSObject o = new JSObject();
        o.put("state", s.state.name());
        o.put("remainingShakes", s.remainingShakes);
        o.put("requiredShakes", s.requiredShakes);
        o.put("activeAlarmId", s.activeAlarmId);
        return o;
    }

    private JSObject toJson(Alarm a) {
        JSObject o = new JSObject();
        o.put("id", a.id);
        o.put("hour", a.hour);
        o.put("minute", a.minute);
        JSArray days = new JSArray();
        for (int d = 0; d < 7; d++) if (((a.repeatDays >> d) & 1) == 1) days.put(d); // 0 = Sunday
        o.put("repeatDays", days);
        o.put("enabled", a.enabled);
        o.put("label", a.label);
        o.put("nextTriggerAt", a.nextTriggerAt);
        // A sound that no longer exists falls back to the device's default alarm sound.
        boolean available = SoundCatalog.isStoredSoundAvailable(getContext(), a.soundUri);
        o.put("soundUri", available ? a.soundUri : "");
        o.put("soundTitle", available ? a.soundTitle : "");
        o.put("soundFallback", !available);
        return o;
    }

    // ---- alarm commands -----------------------------------------------------------------------

    /** Creates (no id) or edits an alarm. Reschedules it in the OS right away if it is enabled. */
    @PluginMethod
    public void saveAlarm(PluginCall call) {
        JSObject in = call.getObject("alarm");
        if (in == null) {
            call.reject("Missing alarm", "invalid_alarm");
            return;
        }
        int mask = 0;
        JSONArray days = in.optJSONArray("repeatDays");
        if (days != null) {
            for (int i = 0; i < days.length(); i++) {
                int d = days.optInt(i, -1);
                if (d >= 0 && d <= 6) mask |= 1 << d;
            }
        }
        Alarm draft = new Alarm(in.optInt("id", 0), in.optInt("hour", 0), in.optInt("minute", 0), mask,
                in.optBoolean("enabled", true), in.optString("soundUri", ""), in.optString("soundTitle", ""),
                in.optString("label", ""), 0L);
        if (draft.id > 0 && session.read().ringingIds().contains(draft.id)) {
            call.reject("This alarm is ringing", "ringing");
            return;
        }
        if (draft.enabled && !canRing(call)) return;
        if (draft.id > 0 && alarmStore.get(draft.id) == null) {
            call.reject("Alarm not found", "not_found");
            return;
        }
        Alarm saved = Alarms.lifecycle(getContext()).save(draft, System.currentTimeMillis());
        resolveAlarm(call, saved, draft.enabled);
    }

    @PluginMethod
    public void setAlarmEnabled(PluginCall call) {
        int id = call.getData().optInt("id", 0);
        boolean enabled = call.getData().optBoolean("enabled", false);
        if (alarmStore.get(id) == null) {
            call.reject("Alarm not found", "not_found");
            return;
        }
        if (session.read().ringingIds().contains(id)) {
            call.reject("This alarm is ringing", "ringing");
            return;
        }
        if (enabled && !canRing(call)) return;
        Alarm updated = Alarms.lifecycle(getContext()).setEnabled(id, enabled, System.currentTimeMillis());
        resolveAlarm(call, updated, enabled);
    }

    /** Cancels the alarm's OS trigger first, then deletes it. */
    @PluginMethod
    public void deleteAlarm(PluginCall call) {
        int id = call.getData().optInt("id", 0);
        if (session.read().ringingIds().contains(id)) {
            call.reject("This alarm is ringing", "ringing");
            return;
        }
        Alarms.lifecycle(getContext()).delete(id);
        call.resolve();
    }

    /** Exact-alarm and notification permissions are needed for an alarm to ring on time. */
    private boolean canRing(PluginCall call) {
        if (!AlarmClockScheduler.canScheduleExact(getContext())) {
            call.reject("Exact alarms are not allowed", "exact_alarm_denied");
            return false;
        }
        if (!NotificationManagerCompat.from(getContext()).areNotificationsEnabled()) {
            call.reject("Notifications are not allowed", "notifications_denied");
            return false;
        }
        return true;
    }

    private void resolveAlarm(PluginCall call, Alarm alarm, boolean wantedEnabled) {
        if (alarm == null) {
            call.reject("Alarm not found", "not_found");
            return;
        }
        if (wantedEnabled && !alarm.enabled) { // the OS refused to schedule it
            call.reject("Could not schedule the alarm", "exact_alarm_denied");
            return;
        }
        JSObject res = new JSObject();
        res.put("alarm", toJson(alarm));
        res.put("nextTriggerAt", alarm.nextTriggerAt);
        res.put("now", System.currentTimeMillis());
        call.resolve(res);
    }

    // ---- ringing ------------------------------------------------------------------------------

    /** Sets how many shakes dismiss an alarm. Not allowed while an alarm is going off. */
    @PluginMethod
    public void setRequiredShakes(PluginCall call) {
        // JS numbers arrive as Integer or Long; read through the raw data (PluginCall.getLong needs a Long).
        double raw = call.getData().optDouble("count", Double.NaN);
        if (Double.isNaN(raw)) {
            call.reject("Invalid count", "invalid_count");
            return;
        }
        if (session.read().state.isActive()) {
            call.reject("An alarm is ringing", "already_active");
            return;
        }
        session.setRequiredShakes((int) Math.round(raw));
        JSObject o = new JSObject();
        o.put("requiredShakes", session.requiredShakes());
        call.resolve(o);
    }

    /** Reopens the full-screen dismissal view while an alarm is going off. */
    @PluginMethod
    public void openAlarm(PluginCall call) {
        if (session.read().state.isActive()) {
            Intent i = new Intent(getContext(), AlarmActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            getContext().startActivity(i);
        }
        call.resolve();
    }

    // ---- sound picker -------------------------------------------------------------------------

    @PluginMethod
    public void listSounds(PluginCall call) {
        JSArray arr = new JSArray();
        for (SoundCatalog.Sound s : SoundCatalog.list(getContext())) {
            JSObject o = new JSObject();
            o.put("uri", s.uri);
            o.put("title", s.title);
            o.put("category", s.category);
            arr.put(o);
        }
        JSObject res = new JSObject();
        res.put("sounds", arr);
        call.resolve(res);
    }

    @PluginMethod
    public void previewSound(PluginCall call) {
        String uri = call.getString("uri", "");
        main.post(() -> {
            stopPreviewNow();
            Uri target = SoundCatalog.resolvePlayable(getContext(), uri);
            MediaPlayer mp = new MediaPlayer();
            try {
                mp.setAudioAttributes(AlarmAudioController.alarmAttributes());
                mp.setDataSource(getContext(), target);
                mp.setLooping(false);
                mp.setOnCompletionListener(p -> {
                    stopPreviewNow();
                    notifyListeners("previewEnded", new JSObject());
                });
                mp.prepare();
                mp.start();
                preview = mp;
                call.resolve();
            } catch (Exception e) {
                mp.release();
                call.reject("Could not play this sound", "preview_failed");
            }
        });
    }

    @PluginMethod
    public void stopPreview(PluginCall call) {
        main.post(() -> {
            stopPreviewNow();
            call.resolve();
        });
    }

    private void stopPreviewNow() {
        if (preview == null) return;
        try {
            preview.stop();
        } catch (IllegalStateException ignored) {
            // not started
        }
        preview.release();
        preview = null;
    }

    // ---- settings shortcuts -------------------------------------------------------------------

    @PluginMethod
    public void openExactAlarmSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            openSettings(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, true);
        }
        call.resolve();
    }

    @PluginMethod
    public void openFullScreenIntentSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            openSettings(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, true);
        }
        call.resolve();
    }

    @PluginMethod
    public void openOverlaySettings(PluginCall call) {
        openSettings(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, true);
        call.resolve();
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName())
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(i);
        } catch (RuntimeException e) {
            openSettings(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, true);
        }
        call.resolve();
    }

    @PluginMethod
    public void openBatterySettings(PluginCall call) {
        openSettings(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS, false);
        call.resolve();
    }

    private void openSettings(String action, boolean withPackage) {
        Intent i = new Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        if (withPackage) i.setData(Uri.parse("package:" + getContext().getPackageName()));
        try {
            getContext().startActivity(i);
        } catch (RuntimeException e) {
            // Some OEM builds lack the screen: fall back to the app's own settings page.
            getContext().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getContext().getPackageName())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        }
    }
}
