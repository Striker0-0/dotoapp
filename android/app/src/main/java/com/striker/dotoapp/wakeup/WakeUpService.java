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

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

import com.striker.dotoapp.R;

/**
 * Owns the wake-up state machine, the sound, the accelerometer, the inactivity timer, the wake
 * lock and the foreground notification. UI (web view, lock-screen activity) only observes the
 * persisted state in {@link WakeUpStore} and sends commands here, so rotation, backgrounding or
 * closing a screen can never break the alarm.
 *
 * ARM / CANCEL are short commands (the service stops itself right after). FIRE starts the
 * foreground session that lasts until the alarm is dismissed.
 */
public class WakeUpService extends Service implements WakeUpStateMachine.Host, ShakeDetector.Listener {
    public static final String ACTION_ARM = "com.striker.dotoapp.wakeup.ARM";
    public static final String ACTION_CANCEL = "com.striker.dotoapp.wakeup.CANCEL";
    public static final String ACTION_FIRE = "com.striker.dotoapp.wakeup.SERVICE_FIRE";
    public static final String ACTION_SHOW_UI = "com.striker.dotoapp.wakeup.SHOW_UI";
    public static final String EXTRA_TARGET_AT = "target_at";

    private static final String CHANNEL_ID = "doto-despertar";
    private static final int NOTIFICATION_ID = 7103;
    /** A null-intent restart of a stale ARMED state only rings if the target is this close. */
    private static final long RESTORE_GRACE_MS = 2_000L;

    public static Intent intent(Context context, String action) {
        return new Intent(context, WakeUpService.class).setAction(action);
    }

    private final Handler handler = new Handler(Looper.getMainLooper());
    private WakeUpStore store;
    private WakeUpStateMachine machine;
    private AlarmAudioController audio;
    private ShakeDetector shake;
    private PowerManager.WakeLock wakeLock;
    private boolean foreground;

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
        audio = new AlarmAudioController(this);
        shake = new ShakeDetector(this, this);
        machine = new WakeUpStateMachine(SystemClock::elapsedRealtime, this);
        createChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        // A null intent means the system restarted us after killing the process mid-alarm.
        String action = intent == null || intent.getAction() == null ? null : intent.getAction();
        boolean systemRestart = action == null;
        if (action == null) action = ACTION_FIRE;

        switch (action) {
            case ACTION_ARM:
                handleArm(intent.getLongExtra(EXTRA_TARGET_AT, 0L));
                break;
            case ACTION_CANCEL:
                restoreArmedIfNeeded();
                machine.cancel();
                break;
            case ACTION_SHOW_UI:
                if (machine.state().isActive()) {
                    notifyState(machine.state(), machine.remainingShakes());
                    launchUi();
                } else {
                    handleFire(true); // fresh service: restore the session from the store (or stop)
                }
                break;
            case ACTION_FIRE:
            default:
                handleFire(systemRestart);
                break;
        }
        if (!machine.state().isActive()) stopSelfIfIdle(startId);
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
        super.onDestroy();
    }

    // ---- commands -----------------------------------------------------------------------------

    /** The shake count is a user setting; load it before the machine starts a round. */
    private void syncRequiredShakes() {
        machine.setRequiredShakes(store.requiredShakes());
    }

    private void handleArm(long targetAtWallMs) {
        syncRequiredShakes();
        restoreArmedIfNeeded();
        if (targetAtWallMs <= System.currentTimeMillis()) return;
        machine.arm(targetAtWallMs);
    }

    private void restoreArmedIfNeeded() {
        syncRequiredShakes();
        if (machine.state() != WakeUpState.IDLE) return;
        WakeUpStore.Snapshot s = store.read();
        if (s.state == WakeUpState.ARMED) machine.restoreArmed(s.targetAtWallMs);
    }

    private void handleFire(boolean systemRestart) {
        // Started with startForegroundService(): must be in the foreground within seconds.
        startForegroundNow(buildNotification(WakeUpState.RINGING, store.requiredShakes()));
        if (machine.state().isActive()) return; // duplicate alarm broadcast; already ringing
        syncRequiredShakes();

        WakeUpStore.Snapshot s = store.read();
        switch (s.state) {
            case ARMED:
                if (systemRestart && s.targetAtWallMs > System.currentTimeMillis() + RESTORE_GRACE_MS) {
                    shutDown(); // stale restart of a timer that is still counting down
                    return;
                }
                machine.restoreArmed(s.targetAtWallMs);
                machine.onAlarmFired();
                break;
            case RINGING:
                machine.restoreRinging();
                break;
            case SHAKING:
                machine.restoreShaking(s.remainingShakes);
                break;
            default:
                shutDown(); // nothing to ring for (cancelled or already dismissed)
                break;
        }
    }

    // ---- state machine host -------------------------------------------------------------------

    @Override
    public boolean scheduleWakeUp(long targetWallMs) {
        return WakeUpScheduler.schedule(this, targetWallMs);
    }

    @Override
    public void cancelWakeUp() {
        WakeUpScheduler.cancel(this);
    }

    @Override
    public void startAlarmAudio() {
        audio.start(store.read().soundUri);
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
        store.saveRuntime(state, remainingShakes, machine.targetWallMs(), machine.inactivityDeadlineMs());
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
                shutDown(); // stop audio, sensor, timer, notification, wake lock
                break;
            default:
                break; // ARMED / IDLE: nothing running here
        }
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
        if (foreground) {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
            foreground = false;
        }
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(NOTIFICATION_ID);
        stopSelf();
    }

    private void stopSelfIfIdle(int startId) {
        if (!foreground) stopSelf(startId);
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
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) nm.createNotificationChannel(channel);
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

    private Notification buildNotification(WakeUpState state, int remaining) {
        boolean shaking = state == WakeUpState.SHAKING;
        PendingIntent ui = uiPendingIntent();
        return new NotificationCompat.Builder(this, CHANNEL_ID)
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
                .setFullScreenIntent(ui, true)
                .build();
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
        Notification notification = buildNotification(state, remaining);
        if (!foreground) {
            startForegroundNow(notification);
            return;
        }
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(NOTIFICATION_ID, notification);
    }

    /** Best effort: direct launch works when allowed; the full-screen notification covers the lock screen. */
    private void launchUi() {
        try {
            startActivity(uiIntent());
        } catch (RuntimeException ignored) {
            // blocked background launch; the full-screen intent notification handles it
        }
    }
}
