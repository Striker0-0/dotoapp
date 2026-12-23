package com.striker.dotoapp.alarm;

import android.app.Notification;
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
import android.provider.Settings;

import androidx.annotation.Nullable;
import androidx.core.app.ServiceCompat;

/**
 * Owns the ringing session: the state machine, the sound, the accelerometer, the inactivity timer,
 * the wake lock and the foreground notification. UI (web view, lock-screen activity) only observes
 * the persisted session in {@link RingSessionStore} and sends commands here, so rotation, backgrounding
 * or closing a screen can never break an alarm.
 *
 * Which alarm is due, and when, is decided by {@link AlarmLifecycle} and the OS. This service is
 * started when one fires (or when a ring must resume), rings it, runs the shake dismissal, then
 * applies the post-dismissal rules (one-shot switches off, repeating schedules its next day) and
 * rings any alarm that fired in the meantime.
 */
public class AlarmService extends Service implements RingStateMachine.Host, ShakeDetector.Listener {
    /** An alarm is due. Extra: {@link #EXTRA_ALARM_ID}. */
    public static final String ACTION_FIRE = "com.striker.dotoapp.alarm.SERVICE_FIRE";
    /** Continue the ringing session that was persisted (after a reboot / process death). */
    public static final String ACTION_RESUME = "com.striker.dotoapp.alarm.SERVICE_RESUME";
    public static final String ACTION_SHOW_UI = "com.striker.dotoapp.alarm.SHOW_UI";
    public static final String EXTRA_ALARM_ID = "alarm_id";

    public static Intent intent(Context context, String action) {
        return new Intent(context, AlarmService.class).setAction(action);
    }

    private final Handler handler = new Handler(Looper.getMainLooper());
    private RingSessionStore store;
    private AlarmStore alarms;
    private AlarmLifecycle lifecycle;
    private RingStateMachine machine;
    private AlarmNotifications notifications;
    private AlarmAudioController audio;
    private ShakeDetector shake;
    private PowerManager.WakeLock wakeLock;
    private RingQueue queue = new RingQueue();
    private int activeAlarmId = -1;
    private boolean foreground;
    private int lastStartId;

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            RingState before = machine.state();
            machine.onTick();
            // A state change already re-posted the tick from onStateChanged; don't start a second chain.
            if (machine.state() == before && before.isActive()) handler.postDelayed(this, AlarmConfig.TICK_MS);
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        store = new RingSessionStore(this);
        alarms = new AlarmStore(this);
        lifecycle = Alarms.lifecycle(this);
        audio = new AlarmAudioController(this);
        shake = new ShakeDetector(this, this);
        machine = new RingStateMachine(SystemClock::elapsedRealtime, this);
        queue = store.read().queue;
        notifications = new AlarmNotifications(this);
        notifications.createChannel();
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
            store.saveRuntime(RingState.RINGING, store.requiredShakes(), 0L);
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
                store.saveRuntime(RingState.IDLE, store.requiredShakes(), 0L);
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
            startForegroundNow(notifications.build(machine.state(), machine.remainingShakes(),
                    labelOf(activeAlarmId)));
        } else {
            startForegroundNow(notifications.build(RingState.RINGING, store.requiredShakes(), label));
        }
    }

    /** Re-enters the persisted RINGING/SHAKING session. Returns false if there is none. */
    private boolean restoreSessionIfAny() {
        if (machine.state().isActive()) return true;
        RingSessionStore.Snapshot s = store.read();
        if (!s.state.isActive() || s.activeAlarmId <= 0) return false;
        queue = s.queue;
        if (alarms.get(s.activeAlarmId) == null) { // the alarm was deleted: skip it, keep the rest
            store.setActiveAlarm(-1);
            store.saveRuntime(RingState.IDLE, s.requiredShakes, 0L);
            return false;
        }
        activeAlarmId = s.activeAlarmId;
        machine.setRequiredShakes(s.requiredShakes);
        if (s.state == RingState.RINGING) machine.restoreRinging();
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
        ShakeHaptics.pulse(this);
    }

    @Override
    public void onStateChanged(RingState state, int remainingShakes) {
        store.saveRuntime(state, remainingShakes, machine.inactivityDeadlineMs());
        switch (state) {
            case RINGING:
            case SHAKING:
                acquireWakeLock();
                shake.start();
                handler.removeCallbacks(tick);
                handler.postDelayed(tick, AlarmConfig.TICK_MS);
                notifyState(state, remainingShakes);
                if (state == RingState.RINGING) launchUi();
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
        notifications.cancel();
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
        wakeLock.acquire(AlarmConfig.WAKE_LOCK_TIMEOUT_MS);
    }

    private void releaseWakeLock() {
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        wakeLock = null;
    }

    // ---- notification and UI ------------------------------------------------------------------

    private String labelOf(int alarmId) {
        Alarm a = alarmId > 0 ? alarms.get(alarmId) : null;
        return a == null ? "" : a.label;
    }

    private void startForegroundNow(Notification notification) {
        try {
            int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                    ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK : 0;
            ServiceCompat.startForeground(this, AlarmNotifications.ID, notification, type);
            foreground = true;
        } catch (RuntimeException e) {
            // The OS refused foreground status; keep going, the alarm may still work in the background.
            foreground = false;
        }
    }

    private void notifyState(RingState state, int remaining) {
        Notification notification = notifications.build(state, remaining, labelOf(activeAlarmId));
        if (!foreground) {
            startForegroundNow(notification);
            return;
        }
        notifications.update(notification);
    }

    /** Best effort: direct launch works when allowed; the full-screen notification covers the lock screen. */
    private void launchUi() {
        // Light the display first on strict OEM builds; the alarm screen releases this once resumed.
        ScreenWake.wakeIfOff(this);
        // Android 10+ only lets a background service start an activity when the app may draw over
        // other apps ("Appear on top"); without it the full-screen notification does the job.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && !Settings.canDrawOverlays(this)) return;
        try {
            startActivity(notifications.screenIntent());
        } catch (RuntimeException ignored) {
            // blocked background launch; the full-screen intent notification handles it
        }
    }
}
