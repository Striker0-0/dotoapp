package com.striker.dotoapp.alarm;

import android.content.Context;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;

/** The short buzz that confirms an accepted shake. */
final class ShakeHaptics {
    private ShakeHaptics() {}

    @SuppressWarnings("deprecation")
    static void pulse(Context context) {
        Vibrator vibrator;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            VibratorManager vm = (VibratorManager) context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
            vibrator = vm == null ? null : vm.getDefaultVibrator();
        } else {
            vibrator = (Vibrator) context.getSystemService(Context.VIBRATOR_SERVICE);
        }
        if (vibrator == null || !vibrator.hasVibrator()) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            vibrator.vibrate(VibrationEffect.createOneShot(AlarmConfig.SHAKE_HAPTIC_MS,
                    VibrationEffect.DEFAULT_AMPLITUDE), AlarmAudioController.alarmAttributes());
        } else {
            vibrator.vibrate(AlarmConfig.SHAKE_HAPTIC_MS);
        }
    }
}
