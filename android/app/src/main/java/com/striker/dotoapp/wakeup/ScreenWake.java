package com.striker.dotoapp.wakeup;

import android.content.Context;
import android.os.PowerManager;

/**
 * Defensive screen wake-up for devices where turnScreenOn alone does not light the display
 * (strict OEM builds). Held for a few seconds only, and released as soon as the alarm screen is
 * resumed (it then keeps the display on itself with FLAG_KEEP_SCREEN_ON).
 */
final class ScreenWake {
    private static final Object LOCK = new Object();
    private static PowerManager.WakeLock held;

    private ScreenWake() {}

    /** Turns the display on if it is off. No-op when the screen is already interactive. */
    @SuppressWarnings("deprecation") // SCREEN_BRIGHT_WAKE_LOCK is the only way to light the screen from a service
    static void wakeIfOff(Context context) {
        try {
            PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
            if (pm == null || pm.isInteractive()) return;
            synchronized (LOCK) {
                release();
                held = pm.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK
                        | PowerManager.ACQUIRE_CAUSES_WAKEUP, "dotoapp:alarm-screen");
                held.setReferenceCounted(false);
                held.acquire(WakeUpConfig.SCREEN_WAKE_TIMEOUT_MS);
            }
        } catch (RuntimeException ignored) {
            // best effort only
        }
    }

    static void release() {
        synchronized (LOCK) {
            try {
                if (held != null && held.isHeld()) held.release();
            } catch (RuntimeException ignored) {
                // already released by the timeout
            }
            held = null;
        }
    }
}
