package com.striker.dotoapp.wakeup;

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

import androidx.core.app.NotificationManagerCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.List;

/**
 * Bridge between the web UI and the native wake-up engine. It holds no alarm logic: commands go to
 * {@link WakeUpService}; state is read from {@link WakeUpStore} and pushed to JS as "stateChange".
 */
@CapacitorPlugin(name = "WakeUp")
public class WakeUpPlugin extends Plugin {
    private final Handler main = new Handler(Looper.getMainLooper());
    private WakeUpStore store;
    private SharedPreferences.OnSharedPreferenceChangeListener prefsListener;
    private MediaPlayer preview;

    @Override
    public void load() {
        store = new WakeUpStore(getContext());
        prefsListener = (prefs, key) -> notifyListeners("stateChange", status(false));
        store.registerListener(prefsListener);
    }

    @Override
    protected void handleOnPause() {
        main.post(this::stopPreviewNow); // leaving the app ends any preview
    }

    @Override
    protected void handleOnDestroy() {
        if (store != null && prefsListener != null) store.unregisterListener(prefsListener);
        main.post(this::stopPreviewNow);
    }

    // ---- status / permissions -----------------------------------------------------------------

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(status(true));
    }

    @PluginMethod
    public void getPermissions(PluginCall call) {
        call.resolve(permissions());
    }

    private JSObject status(boolean validateSound) {
        WakeUpStore.Snapshot s = store.read();
        boolean fallback = false;
        if (validateSound && !SoundCatalog.isStoredSoundAvailable(getContext(), s.soundUri)) {
            // The saved sound was deleted/unavailable: quietly go back to the default alarm sound.
            store.setSound("", "");
            s = store.read();
            fallback = true;
        }
        JSObject o = new JSObject();
        o.put("state", s.state.name());
        o.put("remainingShakes", s.remainingShakes);
        o.put("requiredShakes", s.requiredShakes);
        o.put("targetAt", s.targetAtWallMs);
        o.put("now", System.currentTimeMillis());
        o.put("lastDurationMs", s.lastDurationMs);
        o.put("soundUri", s.soundUri);
        o.put("soundTitle", s.soundTitle);
        o.put("soundFallback", fallback);
        return o;
    }

    private JSObject permissions() {
        Context c = getContext();
        JSObject o = new JSObject();
        o.put("notifications", NotificationManagerCompat.from(c).areNotificationsEnabled());
        o.put("exactAlarm", WakeUpScheduler.canScheduleExact(c));
        boolean fullScreen = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            NotificationManager nm = c.getSystemService(NotificationManager.class);
            fullScreen = nm != null && nm.canUseFullScreenIntent();
        }
        o.put("fullScreenIntent", fullScreen);
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        o.put("batteryUnrestricted", pm != null && pm.isIgnoringBatteryOptimizations(c.getPackageName()));
        return o;
    }

    // ---- timer commands -----------------------------------------------------------------------

    @PluginMethod
    public void start(PluginCall call) {
        // JS numbers reach Java as Integer or Long depending on size; PluginCall.getLong only accepts Long.
        double raw = call.getData().optDouble("durationMs", Double.NaN);
        long duration = Double.isNaN(raw) ? 0L : (long) raw;
        if (duration < 1_000L || duration > WakeUpConfig.MAX_DURATION_MS) {
            call.reject("Invalid duration", "invalid_duration");
            return;
        }
        WakeUpState current = store.read().state;
        if (current == WakeUpState.ARMED || current.isActive()) {
            call.reject("A wake-up timer is already running", "already_active");
            return;
        }
        if (!WakeUpScheduler.canScheduleExact(getContext())) {
            call.reject("Exact alarms are not allowed", "exact_alarm_denied");
            return;
        }
        if (!NotificationManagerCompat.from(getContext()).areNotificationsEnabled()) {
            call.reject("Notifications are not allowed", "notifications_denied");
            return;
        }
        long target = System.currentTimeMillis() + duration;
        store.setLastDuration(duration);
        try {
            getContext().startService(WakeUpService.intent(getContext(), WakeUpService.ACTION_ARM)
                    .putExtra(WakeUpService.EXTRA_TARGET_AT, target));
        } catch (RuntimeException e) {
            call.reject("Could not start the wake-up service", "service_failed");
            return;
        }
        JSObject o = new JSObject();
        o.put("targetAt", target);
        o.put("now", System.currentTimeMillis());
        call.resolve(o);
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        try {
            getContext().startService(WakeUpService.intent(getContext(), WakeUpService.ACTION_CANCEL));
            call.resolve();
        } catch (RuntimeException e) {
            call.reject("Could not reach the wake-up service", "service_failed");
        }
    }

    /** Reopens the full-screen dismissal view while the alarm is going off. */
    @PluginMethod
    public void openAlarm(PluginCall call) {
        if (store.read().state.isActive()) {
            Intent i = new Intent(getContext(), WakeUpActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            getContext().startActivity(i);
        }
        call.resolve();
    }

    /** Sets how many shakes dismiss the alarm. Not allowed while the alarm is going off. */
    @PluginMethod
    public void setRequiredShakes(PluginCall call) {
        // JS numbers arrive as Integer or Long; read through the raw data (see start()).
        double raw = call.getData().optDouble("count", Double.NaN);
        if (Double.isNaN(raw)) {
            call.reject("Invalid count", "invalid_count");
            return;
        }
        if (store.read().state.isActive()) {
            call.reject("The alarm is ringing", "already_active");
            return;
        }
        store.setRequiredShakes((int) Math.round(raw));
        JSObject o = new JSObject();
        o.put("requiredShakes", store.requiredShakes());
        call.resolve(o);
    }

    // ---- sound picker -------------------------------------------------------------------------

    @PluginMethod
    public void listSounds(PluginCall call) {
        List<SoundCatalog.Sound> sounds = SoundCatalog.list(getContext());
        JSArray arr = new JSArray();
        for (SoundCatalog.Sound s : sounds) {
            JSObject o = new JSObject();
            o.put("uri", s.uri);
            o.put("title", s.title);
            o.put("category", s.category);
            arr.put(o);
        }
        WakeUpStore.Snapshot snap = store.read();
        boolean available = SoundCatalog.isStoredSoundAvailable(getContext(), snap.soundUri);
        JSObject res = new JSObject();
        res.put("sounds", arr);
        res.put("selectedUri", available ? snap.soundUri : "");
        call.resolve(res);
    }

    @PluginMethod
    public void setSound(PluginCall call) {
        store.setSound(call.getString("uri", ""), call.getString("title", ""));
        call.resolve();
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
