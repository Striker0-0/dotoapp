package com.striker.dotoapp.wakeup;

import android.content.Context;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Handler;
import android.os.Looper;

/**
 * Feeds accelerometer data to {@link ShakeFilter}. Prefers the gravity-free linear-acceleration
 * sensor and falls back to the raw accelerometer with a high-pass filter. Events arrive on the
 * main thread so the state machine stays single-threaded.
 */
public final class ShakeDetector implements SensorEventListener {
    public interface Listener {
        void onShake();
    }

    private final SensorManager sensorManager;
    private final Listener listener;
    private final ShakeFilter filter = new ShakeFilter();
    private boolean linear;
    private boolean registered;

    public ShakeDetector(Context context, Listener listener) {
        this.sensorManager = (SensorManager) context.getSystemService(Context.SENSOR_SERVICE);
        this.listener = listener;
    }

    /** Idempotent. Returns false if the device has no usable motion sensor. */
    public boolean start() {
        if (registered) return true;
        if (sensorManager == null) return false;
        Sensor sensor = sensorManager.getDefaultSensor(Sensor.TYPE_LINEAR_ACCELERATION);
        linear = sensor != null;
        if (sensor == null) sensor = sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
        if (sensor == null) return false;
        filter.reset();
        registered = sensorManager.registerListener(this, sensor, SensorManager.SENSOR_DELAY_GAME,
                new Handler(Looper.getMainLooper()));
        return registered;
    }

    public void stop() {
        if (!registered || sensorManager == null) return;
        sensorManager.unregisterListener(this);
        registered = false;
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        long timeMs = event.timestamp / 1_000_000L;
        float x = event.values[0], y = event.values[1], z = event.values[2];
        boolean shake = linear ? filter.onLinearSample(x, y, z, timeMs) : filter.onRawSample(x, y, z, timeMs);
        if (shake) listener.onShake();
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {
        // not needed
    }
}
