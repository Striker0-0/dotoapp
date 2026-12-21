package com.striker.dotoapp.wakeup;

import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.database.Cursor;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.provider.Settings;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Built-in alarm, ringtone and notification sounds from the device's own library. */
public final class SoundCatalog {
    private SoundCatalog() {}

    public static final String CATEGORY_ALARM = "alarm";
    public static final String CATEGORY_RINGTONE = "ringtone";
    public static final String CATEGORY_NOTIFICATION = "notification";

    public static final class Sound {
        public final String uri;
        public final String title;
        public final String category;

        Sound(String uri, String title, String category) {
            this.uri = uri;
            this.title = title;
            this.category = category;
        }
    }

    public static List<Sound> list(Context context) {
        List<Sound> out = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        add(context, RingtoneManager.TYPE_ALARM, CATEGORY_ALARM, out, seen);
        add(context, RingtoneManager.TYPE_RINGTONE, CATEGORY_RINGTONE, out, seen);
        add(context, RingtoneManager.TYPE_NOTIFICATION, CATEGORY_NOTIFICATION, out, seen);
        return out;
    }

    private static void add(Context context, int type, String category, List<Sound> out, Set<String> seen) {
        try {
            RingtoneManager manager = new RingtoneManager(context);
            manager.setType(type);
            Cursor cursor = manager.getCursor();
            if (cursor == null) return;
            try {
                while (cursor.moveToNext()) {
                    String title = cursor.getString(RingtoneManager.TITLE_COLUMN_INDEX);
                    Uri uri = manager.getRingtoneUri(cursor.getPosition());
                    if (uri == null || title == null) continue;
                    if (seen.add(uri.toString())) out.add(new Sound(uri.toString(), title, category));
                }
            } finally {
                cursor.close();
            }
        } catch (RuntimeException ignored) {
            // A broken provider on one OEM must not take the whole picker down.
        }
    }

    /** The device's default alarm sound, falling back to ringtone then notification. */
    public static Uri defaultAlarmUri(Context context) {
        int[] types = {RingtoneManager.TYPE_ALARM, RingtoneManager.TYPE_RINGTONE, RingtoneManager.TYPE_NOTIFICATION};
        for (int type : types) {
            Uri uri = RingtoneManager.getActualDefaultRingtoneUri(context, type);
            if (uri != null && isPlayable(context, uri)) return uri;
        }
        Uri[] fallbacks = {Settings.System.DEFAULT_ALARM_ALERT_URI, Settings.System.DEFAULT_RINGTONE_URI,
                Settings.System.DEFAULT_NOTIFICATION_URI};
        for (Uri uri : fallbacks) {
            if (uri != null && isPlayable(context, uri)) return uri;
        }
        return Settings.System.DEFAULT_ALARM_ALERT_URI;
    }

    /** The stored sound if it still exists, otherwise the default alarm sound. */
    public static Uri resolvePlayable(Context context, String storedUri) {
        if (storedUri != null && !storedUri.isEmpty()) {
            Uri uri = Uri.parse(storedUri);
            if (isPlayable(context, uri)) return uri;
        }
        return defaultAlarmUri(context);
    }

    public static boolean isStoredSoundAvailable(Context context, String storedUri) {
        return storedUri == null || storedUri.isEmpty() || isPlayable(context, Uri.parse(storedUri));
    }

    public static boolean isPlayable(Context context, Uri uri) {
        try (AssetFileDescriptor fd = context.getContentResolver().openAssetFileDescriptor(uri, "r")) {
            return fd != null;
        } catch (Exception e) {
            return false;
        }
    }

    public static String titleOf(Context context, Uri uri) {
        try {
            Ringtone ringtone = RingtoneManager.getRingtone(context, uri);
            if (ringtone != null) return ringtone.getTitle(context);
        } catch (RuntimeException ignored) {
            // fall through
        }
        return "";
    }
}
