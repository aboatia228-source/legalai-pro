package com.legalai.lawyerpro.main;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;
import org.json.JSONArray;
import org.json.JSONObject;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Comparator;
import java.util.Iterator;
import java.util.Locale;
import java.util.concurrent.TimeUnit;

/**
 * Session reminders straight from the agenda saved on the phone: no hub, no network.
 * One AlarmManager alarm is kept for the next due reminder; the rest wait in a stored plan.
 * Titles stay generic so nothing about a client shows on the lock screen.
 */
public final class AgendaAlarmReceiver extends BroadcastReceiver {
    private static final String FIRE = "com.legalai.lawyerpro.main.FIRE_LOCAL_AGENDA";
    private static final String EXACT_CHANGED = "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED";
    static final String LOCAL_TAG = "local_agenda:";
    private static final String PREFS = "local_agenda_alarms_v1";
    private static final String PLAN = "plan";
    private static final String SENT = "sent";
    private static final int MAX_PLAN = 6000;
    private static final long LATE = TimeUnit.HOURS.toMillis(2);
    private static final long KEEP_SENT = TimeUnit.DAYS.toMillis(7);

    static final String TAG = "LegalAIReminders";

    private static SharedPreferences store(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    private static JSONArray plan(Context c) {
        try { return new JSONArray(store(c).getString(PLAN, "[]")); } catch (Exception e) { return new JSONArray(); }
    }

    private static JSONObject sent(Context c) {
        try { return new JSONObject(store(c).getString(SENT, "{}")); } catch (Exception e) { return new JSONObject(); }
    }

    private static PendingIntent alarmIntent(Context c) {
        Intent intent = new Intent(c, AgendaAlarmReceiver.class).setAction(FIRE);
        return PendingIntent.getBroadcast(c, 319, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static boolean exactAvailable(Context c) {
        AlarmManager manager = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        return manager != null && (Build.VERSION.SDK_INT < 31 || manager.canScheduleExactAlarms());
    }

    private static String keyOf(JSONObject row) {
        return "session:" + row.optString("sessionId") + ":" + row.optString("date") + ":" + (row.optBoolean("morning") ? "today" : "tomorrow");
    }

    /** Milliseconds for the reminder, in the phone's own timezone. 0 when the row is unusable. */
    private static long dueAt(JSONObject row) {
        String date = row.optString("date");
        String clock = row.optString("clock");
        if (!date.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}") || !clock.matches("(?:[01]\\d|2[0-3]):[0-5]\\d")) return 0;
        try {
            SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US);
            format.setLenient(false);
            Calendar at = Calendar.getInstance();
            at.setTime(format.parse(date + " " + clock));
            if (!row.optBoolean("morning")) at.add(Calendar.DATE, -1);
            return at.getTimeInMillis();
        } catch (Exception e) { return 0; }
    }

    private static JSONObject row(JSONObject source) throws Exception {
        return new JSONObject()
            .put("sessionId", source.optString("sessionId"))
            .put("date", source.optString("date"))
            .put("clock", source.optString("clock"))
            .put("morning", source.optBoolean("morning"));
    }

    /** Replaces the stored plan and fires anything that came due while the app was closed. */
    static JSONObject replace(Context c, JSONArray values) throws Exception {
        synchronized (OfficeNoticeFeed.class) {
            OfficeNoticeFeed.channel(c);
            long now = System.currentTimeMillis();
            JSONObject already = sent(c);
            ArrayList<JSONObject> future = new ArrayList<>();
            ArrayList<JSONObject> late = new ArrayList<>();
            for (int i = 0; i < values.length() && i < MAX_PLAN; i++) {
                JSONObject value = values.optJSONObject(i);
                if (value == null || !value.optString("sessionId").matches("[A-Za-z0-9_:.\\-]{1,128}")) continue;
                long due = dueAt(value);
                if (due <= 0 || already.has(keyOf(value))) continue;
                if (due > now) future.add(row(value));
                else if (now - due <= LATE) late.add(row(value));
            }
            future.sort(Comparator.comparingLong(AgendaAlarmReceiver::dueAt));
            store(c).edit().putString(PLAN, new JSONArray(future).toString()).commit();
            for (JSONObject value : late) deliver(c, value, already, now);
            prune(already, now);
            store(c).edit().putString(SENT, already.toString()).commit();
            rearm(c);
            Log.i(TAG, "replace rows=" + values.length() + " future=" + future.size() + " late=" + late.size() + " plan=" + plan(c).length() + " exact=" + exactAvailable(c));
            return status(c).put("truncated", values.length() > MAX_PLAN);
        }
    }

    static JSONObject status(Context c) throws Exception {
        return new JSONObject().put("count", plan(c).length()).put("exact", exactAvailable(c)).put("allowed", OfficeNoticeFeed.allowed(c));
    }

    /** Keeps exactly one alarm, for the earliest reminder still ahead. */
    static void rearm(Context c) {
        AlarmManager manager = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (manager == null) return;
        PendingIntent pending = alarmIntent(c);
        manager.cancel(pending);
        JSONArray rows = plan(c);
        long now = System.currentTimeMillis();
        long earliest = Long.MAX_VALUE;
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.optJSONObject(i);
            long when = row == null ? 0 : dueAt(row);
            if (when > now && when < earliest) earliest = when;
        }
        Log.i(TAG, "rearm plan=" + rows.length() + " earliest=" + (earliest == Long.MAX_VALUE ? "none" : String.valueOf(earliest)) + " exact=" + exactAvailable(c));
        if (earliest == Long.MAX_VALUE) return;
        if (exactAvailable(c)) {
            try {
                if (Build.VERSION.SDK_INT >= 23) manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, earliest, pending);
                else manager.setExact(AlarmManager.RTC_WAKEUP, earliest, pending);
                return;
            } catch (SecurityException ignored) { /* permission pulled between check and set */ }
        }
        if (Build.VERSION.SDK_INT >= 23) manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, earliest, pending);
        else manager.set(AlarmManager.RTC_WAKEUP, earliest, pending);
    }

    /** True when this reminder is already scheduled locally or was just delivered, so the hub feed must stay quiet. */
    static boolean handles(Context c, String noticeId) {
        JSONObject already = sent(c);
        if (already.has(noticeId)) return true;
        JSONArray rows = plan(c);
        long now = System.currentTimeMillis();
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.optJSONObject(i);
            if (row != null && noticeId.equals(keyOf(row)) && now - dueAt(row) <= LATE) return true;
        }
        return false;
    }

    /** Posts one local reminder, unless the hub already posted the same one. */
    private static boolean deliver(Context c, JSONObject row, JSONObject already, long now) {
        String key = keyOf(row);
        try {
            if (OfficeNoticeFeed.hubPosted(c, key)) { already.put(key, now); return false; }
            String title = row.optBoolean("morning") ? "عندك جلسة النهارده" : "عندك جلسة بكرة";
            boolean posted = OfficeNoticeFeed.postSession(c, LOCAL_TAG, key, row.optString("sessionId"), row.optString("date"), title,
                "تنبيه من سجل الجلسات المحفوظ على التليفون.");
            if (posted) already.put(key, now);
            return posted;
        } catch (Exception e) {
            return false;
        }
    }

    private static void prune(JSONObject already, long now) {
        ArrayList<String> stale = new ArrayList<>();
        for (Iterator<String> keys = already.keys(); keys.hasNext();) {
            String key = keys.next();
            if (now - already.optLong(key) > KEEP_SENT) stale.add(key);
        }
        for (String key : stale) already.remove(key);
    }

    @Override
    public void onReceive(Context c, Intent broadcast) {
        String action = broadcast == null ? "" : broadcast.getAction();
        boolean due = FIRE.equals(action);
        if (!due && !Intent.ACTION_BOOT_COMPLETED.equals(action) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
            && !Intent.ACTION_TIME_CHANGED.equals(action) && !Intent.ACTION_TIMEZONE_CHANGED.equals(action)
            && !EXACT_CHANGED.equals(action)) return;
        synchronized (OfficeNoticeFeed.class) {
            OfficeNoticeFeed.channel(c);
            long now = System.currentTimeMillis();
            JSONObject already = sent(c);
            JSONArray rows = plan(c);
            JSONArray next = new JSONArray();
            for (int i = 0; i < rows.length(); i++) {
                JSONObject row = rows.optJSONObject(i);
                if (row == null) continue;
                long when = dueAt(row);
                if (when > now) { next.put(row); continue; }
                if (!due) { if (now - when <= LATE) next.put(row); continue; } // reboot or clock change: rearm below
                if (when <= 0 || now - when > LATE || already.has(keyOf(row))) continue;
                deliver(c, row, already, now);
            }
            prune(already, now);
            store(c).edit().putString(PLAN, next.toString()).putString(SENT, already.toString()).commit();
            rearm(c);
        }
    }
}
