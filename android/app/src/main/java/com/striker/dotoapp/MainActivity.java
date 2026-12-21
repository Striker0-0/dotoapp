package com.striker.dotoapp;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;
import com.striker.dotoapp.wakeup.WakeUpPlugin;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Local plugins must be registered before the bridge is created.
        registerPlugin(WakeUpPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
