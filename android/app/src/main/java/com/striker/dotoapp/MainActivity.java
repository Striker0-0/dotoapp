package com.striker.dotoapp;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;
import com.striker.dotoapp.alarm.AlarmLifecycle;
import com.striker.dotoapp.alarm.AlarmPlugin;
import com.striker.dotoapp.alarm.Alarms;
import com.striker.dotoapp.backup.BackupPlugin;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Local plugins must be registered before the bridge is created.
        registerPlugin(AlarmPlugin.class);
        registerPlugin(BackupPlugin.class);
        super.onCreate(savedInstanceState);
        try {
            // Make sure the OS schedule matches the saved alarms every time the app opens.
            Alarms.reconcile(this, AlarmLifecycle.Reason.LAUNCH);
        } catch (RuntimeException ignored) {
            // never let a scheduling hiccup stop the app from opening
        }
    }
}
