package com.striker.dotoapp.wakeup;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

/**
 * Plays the alarm sound on the ALARM audio channel (so muted media volume does not silence it) and
 * ramps the PLAYER gain from INITIAL_VOLUME to MAX_VOLUME. The system alarm volume is never touched.
 * Main thread only.
 */
public final class AlarmAudioController {
    private final Context context;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final AudioManager audioManager;

    private MediaPlayer player;
    private AudioFocusRequest focusRequest;
    private long rampStartedAt;
    private boolean ramping;
    private boolean wantPlaying;
    private String lastStoredUri = "";

    private final Runnable rampTick = new Runnable() {
        @Override public void run() {
            if (!ramping || player == null) return;
            long elapsed = SystemClock.elapsedRealtime() - rampStartedAt;
            setGain(VolumeRamp.gainAt(elapsed));
            if (elapsed < WakeUpConfig.VOLUME_RAMP_DURATION_MS) {
                handler.postDelayed(this, WakeUpConfig.VOLUME_RAMP_TICK_MS);
            } else {
                ramping = false; // capped at MAX_VOLUME
            }
        }
    };

    public AlarmAudioController(Context context) {
        this.context = context.getApplicationContext();
        this.audioManager = (AudioManager) this.context.getSystemService(Context.AUDIO_SERVICE);
    }

    /** Starts (or restarts) the looping sound from the beginning, with the ramp from its start. */
    public void start(String storedSoundUri) {
        stopRamp();
        wantPlaying = true;
        lastStoredUri = storedSoundUri;
        if (player == null) {
            player = create(SoundCatalog.resolvePlayable(context, storedSoundUri));
            if (player == null) player = create(SoundCatalog.defaultAlarmUri(context));
            if (player == null) return; // nothing playable on this device; the shake flow still works
        }
        requestFocus();
        try {
            player.seekTo(0);
            setGain(WakeUpConfig.INITIAL_VOLUME);
            player.start();
        } catch (IllegalStateException e) {
            release();
            return;
        }
        rampStartedAt = SystemClock.elapsedRealtime();
        ramping = true;
        handler.postDelayed(rampTick, WakeUpConfig.VOLUME_RAMP_TICK_MS);
    }

    /** Pauses the sound and cancels the volume ramp. */
    public void silence() {
        wantPlaying = false;
        stopRamp();
        if (player != null) {
            try {
                if (player.isPlaying()) player.pause();
            } catch (IllegalStateException ignored) {
                release();
            }
        }
        abandonFocus();
    }

    public void release() {
        wantPlaying = false;
        stopRamp();
        if (player != null) {
            try {
                player.release();
            } catch (RuntimeException ignored) {
                // already released
            }
            player = null;
        }
        abandonFocus();
    }

    private void stopRamp() {
        ramping = false;
        handler.removeCallbacks(rampTick);
    }

    private void setGain(float gain) {
        if (player == null) return;
        try {
            player.setVolume(gain, gain);
        } catch (IllegalStateException ignored) {
            // player was released underneath us
        }
    }

    private MediaPlayer create(Uri uri) {
        MediaPlayer mp = new MediaPlayer();
        try {
            mp.setAudioAttributes(alarmAttributes());
            mp.setDataSource(context, uri);
            mp.setLooping(true);
            // e.g. the media server restarted mid-alarm: rebuild the player and keep ringing.
            mp.setOnErrorListener((failed, what, extra) -> {
                handler.post(() -> {
                    if (player != failed || !wantPlaying) return;
                    release();
                    start(lastStoredUri);
                });
                return true;
            });
            mp.prepare();
            return mp;
        } catch (Exception e) {
            mp.release();
            return null;
        }
    }

    static AudioAttributes alarmAttributes() {
        return new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
    }

    private void requestFocus() {
        if (audioManager == null || focusRequest != null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                    .setAudioAttributes(alarmAttributes())
                    .setOnAudioFocusChangeListener(change -> { })
                    .build();
            audioManager.requestAudioFocus(focusRequest);
        } else {
            //noinspection deprecation
            audioManager.requestAudioFocus(null, AudioManager.STREAM_ALARM, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT);
        }
    }

    private void abandonFocus() {
        if (audioManager == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (focusRequest != null) audioManager.abandonAudioFocusRequest(focusRequest);
            focusRequest = null;
        } else {
            //noinspection deprecation
            audioManager.abandonAudioFocus(null);
        }
    }
}
