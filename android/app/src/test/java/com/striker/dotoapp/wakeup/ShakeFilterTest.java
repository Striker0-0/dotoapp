package com.striker.dotoapp.wakeup;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class ShakeFilterTest {

    @Test
    public void gentleMotionIsNotAShake() {
        ShakeFilter f = new ShakeFilter();
        for (int i = 0; i < 100; i++) {
            assertFalse(f.onLinearSample(1f, 2f, 1f, i * 20L));
        }
    }

    @Test
    public void strongSampleIsAShake() {
        assertTrue(new ShakeFilter().onLinearSample(0f, 0f, WakeUpConfig.SHAKE_THRESHOLD + 1f, 0L));
    }

    @Test
    public void oneVigorousShakeCountsOnce() {
        ShakeFilter f = new ShakeFilter();
        int accepted = 0;
        // 200 ms of strong samples at 50 Hz, shorter than the cooldown.
        for (int i = 0; i < 10; i++) {
            if (f.onLinearSample(20f, 0f, 0f, 1_000L + i * 20L)) accepted++;
        }
        assertTrue(accepted == 1);
    }

    @Test
    public void deliberateShakesSeparatedByTheCooldownEachCount() {
        ShakeFilter f = new ShakeFilter();
        assertTrue(f.onLinearSample(20f, 0f, 0f, 0L));
        assertFalse(f.onLinearSample(20f, 0f, 0f, WakeUpConfig.SHAKE_COOLDOWN_MS - 1));
        assertTrue(f.onLinearSample(20f, 0f, 0f, WakeUpConfig.SHAKE_COOLDOWN_MS));
    }

    @Test
    public void restingGravityInAnyOrientationNeverCounts() {
        float g = 9.81f;
        float[][] orientations = {{0, 0, g}, {0, 0, -g}, {g, 0, 0}, {0, g, 0}, {-g, 0, 0}};
        for (float[] o : orientations) {
            ShakeFilter f = new ShakeFilter();
            for (int i = 0; i < 200; i++) {
                assertFalse(f.onRawSample(o[0], o[1], o[2], i * 20L));
            }
        }
    }

    @Test
    public void rawAccelerometerShakeOnTopOfGravityIsDetected() {
        ShakeFilter f = new ShakeFilter();
        for (int i = 0; i < 50; i++) f.onRawSample(0f, 0f, 9.81f, i * 20L); // settle
        assertTrue(f.onRawSample(25f, 0f, 9.81f, 1_100L));
    }

    @Test
    public void slowTiltingOfTheRawAccelerometerIsNotAShake() {
        ShakeFilter f = new ShakeFilter();
        for (int i = 0; i < 300; i++) {
            double angle = i * 0.01; // slow rotation: gravity moves between axes
            assertFalse(f.onRawSample((float) (9.81 * Math.sin(angle)), 0f, (float) (9.81 * Math.cos(angle)), i * 20L));
        }
    }
}
