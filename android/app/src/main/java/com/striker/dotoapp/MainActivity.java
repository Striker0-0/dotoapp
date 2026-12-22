package com.striker.dotoapp;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;
import com.striker.dotoapp.wakeup.AlarmLifecycle;
import com.striker.dotoapp.wakeup.AlarmPlugin;
import com.striker.dotoapp.wakeup.Alarms;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Local plugins must be registered before the bridge is created.
        registerPlugin(AlarmPlugin.class);
        super.onCreate(savedInstanceState);
        try {
            // Make sure the OS schedule matches the saved alarms every time the app opens.
            Alarms.reconcile(this, AlarmLifecycle.Reason.LAUNCH);
        } catch (RuntimeException ignored) {
            // never let a scheduling hiccup stop the app from opening
        }
    }
}
