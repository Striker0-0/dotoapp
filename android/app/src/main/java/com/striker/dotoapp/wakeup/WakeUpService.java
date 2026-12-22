package com.striker.dotoapp.wakeup;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.provider.Settings;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

import com.striker.dotoapp.R;

/**
 * Owns the ringing session: the state machine, the sound, the accelerometer, the inactivity timer,
 * the wake lock and the foreground notification. UI (web view, lock-screen activity) only observes
 * the persisted session in {@link WakeUpStore} and sends commands here, so rotation, backgrounding
 * or closing a screen can never break an alarm.
 *
 * Which alarm is due, and when, is decided by {@link AlarmLifecycle} and the OS. This service is
 * started when one fires (or when a ring must resume), rings it, runs the shake dismissal, then
 * applies the post-dismissal rules (one-shot switches off, repeating schedules its next day) and
 * rings any alarm that fired in the meantime.
 */
public class WakeUpService extends Service implements WakeUpStateMachine.Host, ShakeDetector.Listener {
    /** An alarm is due. Extra: {@link #EXTRA_ALARM_ID}. */
    public static final String ACTION_FIRE = "com.striker.dotoapp.wakeup.SERVICE_FIRE";
    /** Continue the ringing session that was persisted (after a reboot / process death). */
    public static final String ACTION_RESUME = "com.striker.dotoapp.wakeup.SERVICE_RESUME";
    public static final String ACTION_SHOW_UI = "com.striker.dotoapp.wakeup.SHOW_UI";
    public static final String EXTRA_ALARM_ID = "alarm_id";

    private static final String CHANNEL_ID = "doto-alarme";
    /** Earlier builds; a channel's importance and sound cannot be fixed after creation, so it is replaced. */
    private static final String LEGACY_CHANNEL_ID = "doto-despertar";
    private static final int NOTIFICATION_ID = 7103;

    public static Intent intent(Context context, String action) {
        return new Intent(context, WakeUpService.class).setAction(action);
    }

    private final Handler handler = new Handler(Looper.getMainLooper());
    private WakeUpStore store;
    private AlarmStore alarms;
    private AlarmLifecycle lifecycle;
    private WakeUpStateMachine machine;
    private AlarmAudioController audio;
    private ShakeDetector shake;
    private PowerManager.WakeLock wakeLock;
    private RingQueue queue = new RingQueue();
    private int activeAlarmId = -1;
    private boolean foreground;
    private int lastStartId;

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            WakeUpState before = machine.state();
            machine.onTick();
            // A state change already re-posted the tick from onStateChanged; don't start a second chain.
            if (machine.state() == before && before.isActive()) handler.postDelayed(this, WakeUpConfig.TICK_MS);
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        store = new WakeUpStore(this);
        alarms = new AlarmStore(this);
        lifecycle = Alarms.lifecycle(this);
        audio = new AlarmAudioController(this);
        shake = new ShakeDetector(this, this);
        machine = new WakeUpStateMachine(SystemClock::elapsedRealtime, this);
        queue = store.read().queue;
        createChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        lastStartId = startId;
        // A null intent means the system restarted us after killing the process mid-alarm.
        String action = intent == null ? null : intent.getAction();
        if (action == null) {
            action = ACTION_RESUME;
            // A system restart cannot reliably become a foreground service on Android 12+; also ask
            // the alarm manager to resume the ring (alarm-clock triggers may start the service).
            new AlarmClockScheduler(this).scheduleResume(System.currentTimeMillis() + 1_000L);
        }

        switch (action) {
            case ACTION_FIRE:
                handleFire(intent.getIntExtra(EXTRA_ALARM_ID, -1));
                break;
            case ACTION_SHOW_UI:
                if (machine.state().isActive()) {
                    notifyState(machine.state(), machine.remainingShakes());
                    launchUi();
                    break;
                }
                handleResume();
                break;
            case ACTION_RESUME:
            default:
                handleResume();
                break;
        }
        return START_STICKY;
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onDestroy() {
        // If the system destroys us mid-alarm, START_STICKY brings the session back from the store.
        handler.removeCallbacksAndMessages(null);
        shake.stop();
        audio.release();
        releaseWakeLock();
        ScreenWake.release();
        super.onDestroy();
    }

    // ---- commands -----------------------------------------------------------------------------

    /** The OS fired an alarm. Both commands are started with startForegroundService(). */
    private void handleFire(int alarmId) {
        ensureForeground(labelOf(alarmId));
        restoreSessionIfAny(); // a fresh service may find an interrupted ring in the store

        // Persist the ring BEFORE the alarm definition changes: a one-shot loses its trigger in
        // onFired, so if the process died right after, a launch must not treat it as "missed".
        Alarm candidate = alarmId > 0 ? alarms.get(alarmId) : null;
        boolean persistedEarly = !machine.state().isActive() && candidate != null && candidate.enabled;
        if (persistedEarly) {
            store.setActiveAlarm(alarmId);
            store.saveRuntime(WakeUpState.RINGING, store.requiredShakes(), 0L);
        }

        // A repeating alarm schedules its next day right here, so it is never lost even if another
        // alarm is ringing or this one is not dismissed for a long time.
        Alarm fired = lifecycle.onFired(alarmId, System.currentTimeMillis());

        if (machine.state().isActive()) {
            if (fired != null && fired.id != activeAlarmId) { // overlapping alarm: ring it afterwards
                queue.offer(fired.id);
                store.saveQueue(queue);
            }
            return;
        }
        if (fired == null) { // cancelled/disabled meanwhile
            if (persistedEarly) {
                store.setActiveAlarm(-1);
                store.saveRuntime(WakeUpState.IDLE, store.requiredShakes(), 0L);
            }
            startNextQueuedOrShutDown();
            return;
        }
        beginRinging(fired);
    }

    private void handleResume() {
        ensureForeground("");
        if (machine.state().isActive()) return;
        if (!restoreSessionIfAny()) startNextQueuedOrShutDown();
    }

    /**
     * Satisfies startForegroundService() for this start command. If a ring is already going, the
     * notification must show ITS state, not a generic "ringing, 30 left".
     */
    private void ensureForeground(String label) {
        if (machine.state().isActive()) {
            startForegroundNow(buildNotification(machine.state(), machine.remainingShakes(),
                    labelOf(activeAlarmId)));
        } else {
            startForegroundNow(buildNotification(WakeUpState.RINGING, store.requiredShakes(), label));
        }
    }

    /** Re-enters the persisted RINGING/SHAKING session. Returns false if there is none. */
    private boolean restoreSessionIfAny() {
        if (machine.state().isActive()) return true;
        WakeUpStore.Snapshot s = store.read();
        if (!s.state.isActive() || s.activeAlarmId <= 0) return false;
        queue = s.queue;
        if (alarms.get(s.activeAlarmId) == null) { // the alarm was deleted: skip it, keep the rest
            store.setActiveAlarm(-1);
            store.saveRuntime(WakeUpState.IDLE, s.requiredShakes, 0L);
            return false;
        }
        activeAlarmId = s.activeAlarmId;
        machine.setRequiredShakes(s.requiredShakes);
        if (s.state == WakeUpState.RINGING) machine.restoreRinging();
        else machine.restoreShaking(s.remainingShakes);
        return true;
    }

    private void beginRinging(Alarm alarm) {
        activeAlarmId = alarm.id;
        store.setActiveAlarm(alarm.id);
        machine.setRequiredShakes(store.requiredShakes()); // the user's shake count; takes effect per round
        machine.onAlarmFired();
    }

    /** After a dismissal: ring the next alarm that fired meanwhile, or finish. */
    private void startNextQueuedOrShutDown() {
        int id;
        while ((id = queue.poll()) > 0) {
            Alarm next = alarms.get(id);
            if (next != null && next.enabled) {
                store.saveQueue(queue);
                beginRinging(next);
                return;
            }
        }
        store.saveQueue(queue);
        shutDown();
    }

    // ---- state machine host -------------------------------------------------------------------

    @Override
    public void startAlarmAudio() {
        Alarm a = alarms.get(activeAlarmId);
        audio.start(a == null ? "" : a.soundUri);
    }

    @Override
    public void silenceAlarmAudio() {
        audio.silence();
    }

    @Override
    public void onShakeAccepted() {
        pulse();
    }

    @Override
    public void onStateChanged(WakeUpState state, int remainingShakes) {
        store.saveRuntime(state, remainingShakes, machine.inactivityDeadlineMs());
        switch (state) {
            case RINGING:
            case SHAKING:
                acquireWakeLock();
                shake.start();
                handler.removeCallbacks(tick);
                handler.postDelayed(tick, WakeUpConfig.TICK_MS);
                notifyState(state, remainingShakes);
                if (state == WakeUpState.RINGING) launchUi();
                break;
            case DISMISSED:
                onDismissed();
                break;
            default:
                break;
        }
    }

    /** The shakes reached 0: apply the alarm's post-dismissal rules, then ring the next one or stop. */
    private void onDismissed() {
        int finished = activeAlarmId;
        activeAlarmId = -1;
        store.setActiveAlarm(-1);
        handler.removeCallbacks(tick);
        // One-shot: switches off and stays in the list. Repeating: stays on, next matching weekday
        // strictly after now (so finishing within the same minute can't ring it again).
        if (finished > 0) lifecycle.onDismissed(finished, System.currentTimeMillis());
        startNextQueuedOrShutDown();
    }

    @Override
    public void onShake() {
        machine.onShake();
    }

    // ---- teardown -----------------------------------------------------------------------------

    private void shutDown() {
        handler.removeCallbacksAndMessages(null);
        shake.stop();
        audio.release();
        releaseWakeLock();
        ScreenWake.release();
        activeAlarmId = -1;
        store.clearSession();
        if (foreground) {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
            foreground = false;
        }
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(NOTIFICATION_ID);
        // Only stops if no newer start command arrived meanwhile (an alarm firing right now).
        stopSelf(lastStartId);
    }

    // ---- wake lock, haptics -------------------------------------------------------------------

    private void acquireWakeLock() {
        if (wakeLock != null && wakeLock.isHeld()) return;
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm == null) return;
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "dotoapp:wakeup");
        wakeLock.setReferenceCounted(false);
        wakeLock.acquire(WakeUpConfig.WAKE_LOCK_TIMEOUT_MS);
    }

    private void releaseWakeLock() {
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        wakeLock = null;
    }

    @SuppressWarnings("deprecation")
    private void pulse() {
        Vibrator vibrator;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            VibratorManager vm = (VibratorManager) getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
            vibrator = vm == null ? null : vm.getDefaultVibrator();
        } else {
            vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
        }
        if (vibrator == null || !vibrator.hasVibrator()) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            vibrator.vibrate(VibrationEffect.createOneShot(WakeUpConfig.SHAKE_HAPTIC_MS,
                    VibrationEffect.DEFAULT_AMPLITUDE), AlarmAudioController.alarmAttributes());
        } else {
            vibrator.vibrate(WakeUpConfig.SHAKE_HAPTIC_MS);
        }
    }

    // ---- notification and UI ------------------------------------------------------------------

    private void createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL_ID,
                getString(R.string.wakeup_channel_name), NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription(getString(R.string.wakeup_channel_description));
        channel.setSound(null, null); // the sound comes from the alarm player, not the notification
        channel.enableVibration(false);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        channel.setBypassDnd(true); // takes effect only if the user allowed it; harmless otherwise
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null) return;
        nm.deleteNotificationChannel(LEGACY_CHANNEL_ID);
        nm.createNotificationChannel(channel);
    }

    private String labelOf(int alarmId) {
        Alarm a = alarmId > 0 ? alarms.get(alarmId) : null;
        return a == null ? "" : a.label;
    }

    private PendingIntent uiPendingIntent() {
        return PendingIntent.getActivity(this, 7104, uiIntent(),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private Intent uiIntent() {
        return new Intent(this, WakeUpActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP
                        | Intent.FLAG_ACTIVITY_CLEAR_TOP);
    }

    private Notification buildNotification(WakeUpState state, int remaining, String label) {
        boolean shaking = state == WakeUpState.SHAKING;
        PendingIntent ui = uiPendingIntent();
        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_wakeup)
                .setContentTitle(getString(shaking ? R.string.wakeup_notif_shaking_title : R.string.wakeup_notif_ringing_title))
                .setContentText(shaking
                        ? getString(R.string.wakeup_notif_shaking_text, remaining)
                        : getString(R.string.wakeup_notif_ringing_text, remaining))
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true)
                // Ringing (including a re-ring after inactivity) alerts again so the full-screen
                // view can return over the lock screen; shake-count updates stay quiet.
                .setOnlyAlertOnce(shaking)
                .setContentIntent(ui)
                .setFullScreenIntent(ui, true);
        if (label != null && !label.isEmpty()) b.setSubText(label);
        return b.build();
    }

    private void startForegroundNow(Notification notification) {
        try {
            int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                    ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK : 0;
            ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, type);
            foreground = true;
        } catch (RuntimeException e) {
            // The OS refused foreground status; keep going, the alarm may still work in the background.
            foreground = false;
        }
    }

    private void notifyState(WakeUpState state, int remaining) {
        Notification notification = buildNotification(state, remaining, labelOf(activeAlarmId));
        if (!foreground) {
            startForegroundNow(notification);
            return;
        }
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(NOTIFICATION_ID, notification);
    }

    /** Best effort: direct launch works when allowed; the full-screen notification covers the lock screen. */
    private void launchUi() {
        // Light the display first on strict OEM builds; the alarm screen releases this once resumed.
        ScreenWake.wakeIfOff(this);
        // Android 10+ only lets a background service start an activity when the app may draw over
        // other apps ("Appear on top"); without it the full-screen notification does the job.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && !Settings.canDrawOverlays(this)) return;
        try {
            startActivity(uiIntent());
        } catch (RuntimeException ignored) {
            // blocked background launch; the full-screen intent notification handles it
        }
    }
}
