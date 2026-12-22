package com.striker.dotoapp.wakeup;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class RingQueueTest {
    @Test
    public void ringsInTheOrderTheyFired() {
        RingQueue q = new RingQueue();
        q.offer(7);
        q.offer(3);
        assertEquals(7, q.poll());
        assertEquals(3, q.poll());
        assertEquals(-1, q.poll());
        assertTrue(q.isEmpty());
    }

    @Test
    public void sameAlarmIsQueuedOnce() {
        RingQueue q = new RingQueue();
        q.offer(4);
        q.offer(4);
        assertEquals(4, q.poll());
        assertEquals(-1, q.poll());
    }

    @Test
    public void canBeRemoved() {
        RingQueue q = new RingQueue();
        q.offer(1);
        q.offer(2);
        q.remove(1);
        assertEquals(2, q.poll());
    }

    @Test
    public void survivesSerialization() {
        RingQueue q = new RingQueue();
        q.offer(5);
        q.offer(9);
        RingQueue back = RingQueue.parse(q.serialize());
        assertEquals(5, back.poll());
        assertEquals(9, back.poll());
        assertFalse(RingQueue.parse("").snapshot().contains(0));
    }

    @Test
    public void corruptEntriesAreSkipped() {
        RingQueue q = RingQueue.parse("2,x,,8");
        assertEquals(2, q.poll());
        assertEquals(8, q.poll());
        assertEquals(-1, q.poll());
    }
}
