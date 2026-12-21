package com.striker.dotoapp.wakeup;

/**
 * Turns acceleration samples into discrete "valid shake" events.
 *
 * - Works on gravity-free acceleration, so orientation and resting gravity never count.
 *   Linear-acceleration sensors already give that; for a raw accelerometer a high-pass filter
 *   removes the slowly-changing gravity component first.
 * - A sample above the threshold is a shake; further samples within the cooldown are ignored so
 *   one vigorous shake counts once.
 */
public final class ShakeFilter {
    private final float threshold;
    private final long cooldownMs;
    private final float alpha;

    private boolean gravityKnown;
    private float gx, gy, gz;
    private boolean hasAccepted;
    private long lastAcceptedMs;

    public ShakeFilter() {
        this(WakeUpConfig.SHAKE_THRESHOLD, WakeUpConfig.SHAKE_COOLDOWN_MS, WakeUpConfig.GRAVITY_FILTER_ALPHA);
    }

    public ShakeFilter(float threshold, long cooldownMs, float alpha) {
        this.threshold = threshold;
        this.cooldownMs = cooldownMs;
        this.alpha = alpha;
    }

    /** Sample that already excludes gravity (TYPE_LINEAR_ACCELERATION). */
    public boolean onLinearSample(float x, float y, float z, long timeMs) {
        return evaluate(x, y, z, timeMs);
    }

    /** Raw accelerometer sample (includes gravity); gravity is removed with a high-pass filter. */
    public boolean onRawSample(float x, float y, float z, long timeMs) {
        if (!gravityKnown) {
            gx = x;
            gy = y;
            gz = z;
            gravityKnown = true;
        }
        gx = alpha * gx + (1f - alpha) * x;
        gy = alpha * gy + (1f - alpha) * y;
        gz = alpha * gz + (1f - alpha) * z;
        return evaluate(x - gx, y - gy, z - gz, timeMs);
    }

    public void reset() {
        gravityKnown = false;
        hasAccepted = false;
    }

    private boolean evaluate(float x, float y, float z, long timeMs) {
        float magnitude = (float) Math.sqrt(x * x + y * y + z * z);
        if (magnitude < threshold) return false;
        if (hasAccepted && timeMs - lastAcceptedMs < cooldownMs) return false;
        hasAccepted = true;
        lastAcceptedMs = timeMs;
        return true;
    }
}
