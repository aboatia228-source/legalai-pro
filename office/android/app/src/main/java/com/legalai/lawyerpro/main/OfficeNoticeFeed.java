package com.legalai.lawyerpro.main;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class OfficeNoticeFeed {
    static final String CHANNEL = "office_notifications_v1";
    static final String TAP_ACTION = "com.legalai.lawyerpro.main.OPEN_OFFICE_NOTICE";
    static final String TAG = "office_notice:";
    private static final String PREFS = "office_notice_state";
    private static final String KEY = "office_notice_config_v1";
    private static final String ALIAS = "office_notice_seal_v1";
    private static final int MAX_BYTES = 192 * 1024;
    private OfficeNoticeFeed() {}
    static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    static void channel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager = c.getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel(CHANNEL, "إشعارات المكتب", NotificationManager.IMPORTANCE_DEFAULT);
        channel.setDescription("تنبيهات الجلسات والاعتمادات اللي وصلت من جهاز المكتب");
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        manager.createNotificationChannel(channel);
    }
    static boolean allowed(Context c) {
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false;
        if (!NotificationManagerCompat.from(c).areNotificationsEnabled()) return false;
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel value = c.getSystemService(NotificationManager.class).getNotificationChannel(CHANNEL);
            if (value != null && value.getImportance() == NotificationManager.IMPORTANCE_NONE) return false;
        }
        return true;
    }
    private static SecretKey sealKey() throws Exception {
        KeyStore keystore = KeyStore.getInstance("AndroidKeyStore");
        keystore.load(null);
        if (!keystore.containsAlias(ALIAS)) {
            KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());
            generator.generateKey();
        }
        return (SecretKey) keystore.getKey(ALIAS, null);
    }
    static synchronized JSONObject config(Context c) {
        if (Build.VERSION.SDK_INT < 23) return null;
        String encoded = prefs(c).getString(KEY, "");
        if (encoded.isEmpty()) return null;
        try {
            byte[] all = Base64.decode(encoded, Base64.NO_WRAP);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, sealKey(), new GCMParameterSpec(128, all, 0, 12));
            return new JSONObject(new String(cipher.doFinal(all, 12, all.length - 12), StandardCharsets.UTF_8));
        } catch (Exception e) { return null; }
    }
    static String normalize(String text) throws Exception {
        URI uri = new URI(text.trim());
        String scheme = uri.getScheme(), host = uri.getHost();
        if (host == null || uri.getUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null ||
            (uri.getRawPath() != null && !uri.getRawPath().isEmpty() && !uri.getRawPath().equals("/"))) throw new IllegalArgumentException("endpoint");
        if (!"https".equalsIgnoreCase(scheme) && !("http".equalsIgnoreCase(scheme) && privateLiteral(host))) throw new IllegalArgumentException("endpoint");
        if (uri.getPort() < -1 || uri.getPort() == 0 || uri.getPort() > 65535) throw new IllegalArgumentException("endpoint");
        return new URI(scheme.toLowerCase(Locale.US), null, host, uri.getPort(), null, null, null).toString();
    }
    private static boolean privateLiteral(String host) {
        if (!host.matches("(?:[0-9]{1,3}\\.){3}[0-9]{1,3}")) return false;
        String[] parts = host.split("\\.");
        int[] octets = new int[4];
        for (int i = 0; i < parts.length; i++) {
            if (parts[i].length() > 1 && parts[i].charAt(0) == '0') return false;
            octets[i] = Integer.parseInt(parts[i]); if (octets[i] > 255) return false;
        }
        int a = octets[0], b = octets[1];
        return a == 10 || (a == 192 && b == 168) || (a == 172 && b >= 16 && b <= 31) || (a == 100 && b >= 64 && b <= 127);
    }
    static synchronized void save(Context c, JSONObject cfg) throws Exception {
        if (Build.VERSION.SDK_INT < 23) throw new IllegalStateException("keystore");
        String token = cfg.optString("token"), id = cfg.optString("deviceId");
        if (token.length() < 8 || token.length() > 2048 || token.matches("(?s).*[\\r\\n].*") || !id.matches("[A-Za-z0-9_-]{1,120}")) throw new IllegalArgumentException("identity");
        cfg.put("hub", normalize(cfg.optString("hub")));
        JSONObject prior = config(c);
        if (prior != null && prior.toString().equals(cfg.toString())) return;
        if (prior == null || !prior.optString("hub").equals(cfg.optString("hub")) || !prior.optString("deviceId").equals(id) || !prior.optString("token").equals(token)) clear(c);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, sealKey());
        byte[] payload = cipher.doFinal(cfg.toString().getBytes(StandardCharsets.UTF_8));
        byte[] all = new byte[cipher.getIV().length + payload.length];
        System.arraycopy(cipher.getIV(), 0, all, 0, cipher.getIV().length);
        System.arraycopy(payload, 0, all, cipher.getIV().length, payload.length);
        prefs(c).edit().putString(KEY, Base64.encodeToString(all, Base64.NO_WRAP)).commit();
    }
    static synchronized void clear(Context c) {
        SharedPreferences store = prefs(c);
        for (String id : store.getStringSet("posted", new HashSet<>())) NotificationManagerCompat.from(c).cancel(TAG + id, 1);
        store.edit().remove(KEY).remove("posted").remove("checkedAt").remove("lastState").commit();
    }
    private static JSONObject outcome(Context c, String state, JSONArray items) {
        JSONObject out = new JSONObject();
        try { out.put("state", state).put("checkedAt", prefs(c).getLong("checkedAt", 0)).put("items", items).put("allowed", allowed(c)); } catch (Exception ignored) {}
        return out;
    }
    static JSONObject fetch(Context c, boolean post) {
        channel(c);
        JSONObject cfg = config(c);
        if (cfg == null) return outcome(c, "not-paired", new JSONArray());
        HttpURLConnection link = null;
        try {
            URL url = new URL(normalize(cfg.getString("hub")) + "/api/notifications/feed");
            link = (HttpURLConnection) url.openConnection();
            link.setRequestMethod("GET"); link.setInstanceFollowRedirects(false);
            link.setUseCaches(false); link.setConnectTimeout(6000); link.setReadTimeout(6000);
            link.setRequestProperty("Accept", "application/json");
            link.setRequestProperty("Authorization", "Bearer " + cfg.getString("token"));
            link.setRequestProperty("x-legalai-device-id", cfg.getString("deviceId"));
            int code = link.getResponseCode();
            if (code == 401 || code == 403) {
                synchronized (OfficeNoticeFeed.class) { JSONObject current = config(c); if (current != null && current.toString().equals(cfg.toString())) clear(c); }
                return outcome(c, "unauthorized", new JSONArray());
            }
            if (code == 404 || (code == 200 && (link.getContentType() == null || !link.getContentType().contains("application/json")))) return outcome(c, "upgrade-hub", new JSONArray());
            if (code != 200) return outcome(c, "unreachable", new JSONArray());
            ByteArrayOutputStream result = new ByteArrayOutputStream();
            try (InputStream input = link.getInputStream()) {
                byte[] buf = new byte[4096];
                int n;
                while ((n = input.read(buf)) != -1) {
                    if (result.size() + n > MAX_BYTES) throw new IllegalStateException("response too large");
                    result.write(buf, 0, n);
                }
            }
            JSONObject body = new JSONObject(result.toString("UTF-8"));
            JSONArray data = body.optJSONArray("items");
            if (!body.optBoolean("success") || body.optInt("version") != 1 || data == null) return outcome(c, "upgrade-hub", new JSONArray());
            JSONArray items = validated(data);
            prefs(c).edit().putLong("checkedAt", System.currentTimeMillis()).apply();
            if (post && allowed(c)) postItems(c, cfg, items);
            return outcome(c, "connected", items);
        } catch (Exception e) { return outcome(c, "unreachable", new JSONArray()); }
        finally { if (link != null) link.disconnect(); }
    }
    private static JSONArray validated(JSONArray data) throws Exception {
        JSONArray items = new JSONArray();
        for (int i = 0; i < data.length() && i < 70; i++) {
            JSONObject row = data.optJSONObject(i);
            if (row == null) continue;
            String id = row.optString("id"), kind = row.optString("kind"), date = row.optString("date"), sid = row.optString("sessionId");
            if (!id.matches("[A-Za-z0-9_:.\\-]{1,190}") || !date.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")) continue;
            if (kind.equals("session") && sid.matches("[A-Za-z0-9_:.\\-]{1,128}")) {
                items.put(new JSONObject().put("id", id).put("date", date).put("sessionId", sid).put("kind", kind)
                    .put("title", id.endsWith(":today") ? "عندك جلسة النهارده" : "عندك جلسة بكرة"));
            } else if (kind.equals("approvals") && row.optInt("count") > 0) {
                items.put(new JSONObject().put("id", id).put("date", date).put("kind", kind).put("count", row.optInt("count"))
                    .put("title", "فيه طلبات محتاجة اعتماد"));
            }
        }
        return items;
    }
    private static boolean due(JSONObject cfg, JSONObject row) {
        if (row.optString("kind").equals("approvals")) return true;
        if (!cfg.optBoolean("reminders", true)) return false;
        boolean today = row.optString("id").endsWith(":today");
        String time = cfg.optString(today ? "sameDay" : "nightBefore", today ? "08:00" : "20:00");
        if (!time.matches("(?:[01]\\d|2[0-3]):[0-5]\\d")) return false;
        try {
            SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US);
            f.setLenient(false);
            f.setTimeZone(java.util.TimeZone.getTimeZone("Africa/Cairo"));
            Date at = f.parse(row.optString("date") + " " + time);
            Calendar cal = Calendar.getInstance(java.util.TimeZone.getTimeZone("Africa/Cairo"));
            cal.setTime(at);
            if (!today) cal.add(Calendar.DAY_OF_MONTH, -1);
            long elapsed = System.currentTimeMillis() - cal.getTimeInMillis();
            return elapsed >= 0 && elapsed < TimeUnit.HOURS.toMillis(today ? 10 : 5);
        } catch (Exception e) { return false; }
    }
    static boolean hubPosted(Context c, String id) {
        return prefs(c).getStringSet("posted", new HashSet<>()).contains(id);
    }
    static boolean postSession(Context c, String tag, String id, String session, String date, String title, String text) {
        return postNotice(c, tag, id, "session", session, date, title, text);
    }
    private static boolean postNotice(Context c, String tag, String id, String kind, String session, String date, String title, String text) {
        if (!allowed(c)) return false;
        Intent click = new Intent(c, MainActivity.class).setAction(TAP_ACTION).setData(android.net.Uri.parse("legalai://notice/" + android.net.Uri.encode(id)))
            .setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra("noticeKind", kind)
            .putExtra("noticeSession", session).putExtra("noticeDate", date);
        PendingIntent tap = PendingIntent.getActivity(c, id.hashCode(), click, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification notification = new NotificationCompat.Builder(c, CHANNEL).setSmallIcon(R.drawable.ic_office_notice)
            .setContentTitle(title).setContentText(text).setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setContentIntent(tap).setAutoCancel(true).build();
        try { NotificationManagerCompat.from(c).notify(tag + id, 1, notification); return true; }
        catch (SecurityException ignored) { return false; }
    }
    private static synchronized void postItems(Context c, JSONObject cfg, JSONArray items) {
        JSONObject currentConfig = config(c);
        if (currentConfig == null || !currentConfig.toString().equals(cfg.toString())) return;
        SharedPreferences state = prefs(c);
        Set<String> old = new HashSet<>(state.getStringSet("posted", new HashSet<>()));
        Set<String> current = new HashSet<>();
        for (int i = 0; i < items.length(); i++) {
            JSONObject row = items.optJSONObject(i);
            String id = row.optString("id");
            if (old.contains(id)) { current.add(id); continue; }
            if (!due(cfg, row)) continue;
            String kind = row.optString("kind");
            // Active or already-delivered local alarms cover the same session/date/phase.
            if (kind.equals("session") && AgendaAlarmReceiver.handles(c, id)) continue;
            if (postNotice(c, TAG, id, kind, row.optString("sessionId"), row.optString("date"), row.optString("title"), "افتح البرنامج للتفاصيل.")) current.add(id);
        }
        for (String oldId : old) if (!current.contains(oldId)) NotificationManagerCompat.from(c).cancel(TAG + oldId, 1);
        state.edit().putStringSet("posted", current).apply();
    }
}
