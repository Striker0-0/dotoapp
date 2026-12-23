package com.striker.dotoapp.alarm;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class VolumeRampTest {
    private static final float EPS = 1e-4f;

    @Test
    public void startsAtInitialVolume() {
        assertEquals(AlarmConfig.INITIAL_VOLUME, VolumeRamp.gainAt(0), EPS);
        assertEquals(AlarmConfig.INITIAL_VOLUME, VolumeRamp.gainAt(-50), EPS);
    }

    @Test
    public void risesSmoothlyAndMonotonically() {
        float previous = VolumeRamp.gainAt(0);
        for (long t = 250; t <= AlarmConfig.VOLUME_RAMP_DURATION_MS; t += 250) {
            float gain = VolumeRamp.gainAt(t);
            assertTrue(gain >= previous);
            assertTrue("no jumps between ticks", gain - previous < 0.02f);
            previous = gain;
        }
    }

    @Test
    public void reachesAndHoldsFullVolume() {
        assertEquals(AlarmConfig.MAX_VOLUME, VolumeRamp.gainAt(AlarmConfig.VOLUME_RAMP_DURATION_MS), EPS);
        assertEquals(AlarmConfig.MAX_VOLUME, VolumeRamp.gainAt(AlarmConfig.VOLUME_RAMP_DURATION_MS * 5), EPS);
    }

    @Test
    public void halfwayIsHalfwayBetweenInitialAndMax() {
        float expected = (AlarmConfig.INITIAL_VOLUME + AlarmConfig.MAX_VOLUME) / 2f;
        assertEquals(expected, VolumeRamp.gainAt(AlarmConfig.VOLUME_RAMP_DURATION_MS / 2), EPS);
    }
}
