package com.striker.dotoapp.alarm;

import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextClock;
import android.widget.TextView;

import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;

import com.striker.dotoapp.R;

/**
 * Full-screen dismissal view shown over the lock screen. It owns no logic: it only renders the
 * state the service persists, so a rotation or a closed screen cannot change the alarm. Back is
 * disabled, and if the view is closed while the alarm is active it asks the service to bring it back.
 */
public class AlarmActivity extends AppCompatActivity {
    private static final long DISMISSED_LINGER_MS = 2_000L;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private RingSessionStore store;
    private TextClock clock;
    private TextView title;
    private TextView labelView;
    private TextView counter;
    private TextView hint;
    private ProgressBar progress;
    private TextView progressLabel;
    private int shownCount = -1;
    private boolean sawActive;
    private boolean finishing;
    private final Runnable finishLater = this::finish;

    private final SharedPreferences.OnSharedPreferenceChangeListener prefsListener =
            (prefs, key) -> handler.post(this::render);

    private final Runnable ticker = new Runnable() {
        @Override public void run() {
            updateInactivityBar();
            handler.postDelayed(this, AlarmConfig.UI_TICK_MS);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        showOverLockScreen();
        setContentView(buildUi());

        // Back is swallowed on purpose: the only way out is shaking.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() { /* blocked */ }
        });

        store = new RingSessionStore(this);
        store.registerListener(prefsListener);
        render();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        // Re-launched (e.g. the alarm re-rings after the inactivity window): show the current state
        // and make sure the screen stays on again.
        showOverLockScreen();
        render();
    }

    @Override
    protected void onResume() {
        super.onResume();
        ScreenWake.release(); // the activity's own KEEP_SCREEN_ON takes over from the fallback lock
        handler.removeCallbacks(ticker);
        handler.post(ticker);
        render();
    }

    @Override
    protected void onPause() {
        handler.removeCallbacks(ticker);
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        store.unregisterListener(prefsListener);
        handler.removeCallbacksAndMessages(null);
        boolean stillActive = store.read().state.isActive();
        super.onDestroy();
        if (stillActive && !isChangingConfigurations() && !finishing) {
            // Swiped away / closed while the alarm is going: ask the service to show it again.
            try {
                startService(AlarmService.intent(this, AlarmService.ACTION_SHOW_UI));
            } catch (RuntimeException ignored) {
                // the full-screen notification is still there to reopen it
            }
        }
    }

    private void showOverLockScreen() {
        // Deliberately no requestDismissKeyguard(): the shakes are done over the lock screen.
        setKeepScreenOn(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                    | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
    }

    private void setKeepScreenOn(boolean on) {
        if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    // ---- rendering ----------------------------------------------------------------------------

    private void render() {
        RingSessionStore.Snapshot s = store.read();
        if (finishing && !s.state.isActive()) return;
        if (finishing) { // another alarm started ringing right after the dismissal: stay open
            finishing = false;
            handler.removeCallbacks(finishLater);
        }
        switch (s.state) {
            case RINGING:
                sawActive = true;
                setKeepScreenOn(true);
                title.setText(R.string.alarm_ui_ringing_title);
                labelView.setText(alarmLabel(s));
                hint.setText(R.string.alarm_ui_ringing_hint);
                showCount(s.remainingShakes);
                setInactivityVisible(false);
                break;
            case SHAKING:
                sawActive = true;
                setKeepScreenOn(true);
                title.setText(R.string.alarm_ui_shaking_title);
                labelView.setText(alarmLabel(s));
                hint.setText(R.string.alarm_ui_shaking_hint);
                showCount(s.remainingShakes);
                setInactivityVisible(true);
                updateInactivityBar();
                break;
            case DISMISSED:
                if (!sawActive) {
                    closeNow();
                    return;
                }
                setKeepScreenOn(false);
                title.setText(R.string.alarm_ui_done_title);
                labelView.setText("");
                hint.setText("");
                counter.setText("0");
                setInactivityVisible(false);
                finishing = true;
                handler.postDelayed(finishLater, DISMISSED_LINGER_MS);
                break;
            default:
                closeNow(); // nothing is ringing (stale launch)
                break;
        }
    }

    /** The ringing alarm's label, or an empty string. */
    private String alarmLabel(RingSessionStore.Snapshot s) {
        Alarm a = s.activeAlarmId > 0 ? new AlarmStore(this).get(s.activeAlarmId) : null;
        return a == null ? "" : a.label;
    }

    private void closeNow() {
        finishing = true;
        finish();
    }

    private void showCount(int remaining) {
        counter.setText(String.valueOf(remaining));
        if (shownCount != -1 && remaining < shownCount) {
            // subtle feedback for an accepted shake (the haptic pulse comes from the service)
            counter.animate().cancel();
            counter.animate().scaleX(1.12f).scaleY(1.12f).setDuration(70)
                    .withEndAction(() -> counter.animate().scaleX(1f).scaleY(1f).setDuration(130).start())
                    .start();
        }
        shownCount = remaining;
    }

    private void setInactivityVisible(boolean visible) {
        int v = visible ? View.VISIBLE : View.INVISIBLE;
        progress.setVisibility(v);
        progressLabel.setVisibility(v);
    }

    private void updateInactivityBar() {
        RingSessionStore.Snapshot s = store.read();
        if (s.state != RingState.SHAKING) return;
        long left = Math.max(0L, s.inactivityDeadlineElapsedMs - SystemClock.elapsedRealtime());
        progress.setProgress((int) (1000L * left / AlarmConfig.INACTIVITY_TIMEOUT_MS));
        progressLabel.setText(getString(R.string.alarm_ui_inactivity, (left + 999L) / 1000L));
    }

    // ---- programmatic layout (no XML needed) --------------------------------------------------

    private View buildUi() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setBackgroundColor(Color.parseColor("#0B0B0C"));
        int pad = dp(32);
        root.setPadding(pad, pad, pad, pad);

        clock = new TextClock(this); // follows the device's 12h/24h setting
        clock.setTextSize(TypedValue.COMPLEX_UNIT_SP, 56);
        clock.setTextColor(Color.WHITE);
        clock.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        clock.setGravity(Gravity.CENTER);
        root.addView(clock, matchWidth());

        title = text(22, Color.WHITE, Typeface.NORMAL);
        LinearLayout.LayoutParams tp = matchWidth();
        tp.topMargin = dp(16);
        root.addView(title, tp);

        labelView = text(16, Color.parseColor("#F5C84C"), Typeface.NORMAL);
        root.addView(labelView, matchWidth());

        counter = text(160, Color.WHITE, Typeface.BOLD);
        counter.setIncludeFontPadding(false);
        counter.setText("");
        LinearLayout.LayoutParams cp = matchWidth();
        cp.topMargin = dp(24);
        cp.bottomMargin = dp(8);
        root.addView(counter, cp);

        hint = text(16, Color.parseColor("#A0A0A8"), Typeface.NORMAL);
        root.addView(hint, matchWidth());

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(1000);
        progress.setProgress(1000);
        progress.setProgressTintList(ColorStateList.valueOf(Color.parseColor("#F5C84C")));
        progress.setProgressBackgroundTintList(ColorStateList.valueOf(Color.parseColor("#2A2A2E")));
        LinearLayout.LayoutParams bar = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(10));
        bar.topMargin = dp(48);
        root.addView(progress, bar);

        progressLabel = text(14, Color.parseColor("#A0A0A8"), Typeface.NORMAL);
        LinearLayout.LayoutParams label = matchWidth();
        label.topMargin = dp(8);
        root.addView(progressLabel, label);

        setInactivityVisible(false);
        return root;
    }

    private TextView text(int sp, int color, int style) {
        TextView t = new TextView(this);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        t.setTypeface(Typeface.DEFAULT, style);
        t.setGravity(Gravity.CENTER);
        return t;
    }

    private LinearLayout.LayoutParams matchWidth() {
        return new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
    }

    private int dp(int v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }
}
