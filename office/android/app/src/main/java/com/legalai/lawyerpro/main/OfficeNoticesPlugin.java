package com.legalai.lawyerpro.main;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONObject;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

@CapacitorPlugin(name = "OfficeNotices", permissions = {
    @Permission(alias = "display", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public final class OfficeNoticesPlugin extends Plugin {
    private static final String WORK = "legalai-office-notices-v1";
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @Override public void load() { OfficeNoticeFeed.channel(getContext()); }

    private void schedule(Context c) {
        PeriodicWorkRequest req = new PeriodicWorkRequest.Builder(OfficeNoticeWorker.class, 15, TimeUnit.MINUTES)
            .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build();
        WorkManager.getInstance(c).enqueueUniquePeriodicWork(WORK, ExistingPeriodicWorkPolicy.KEEP, req);
    }
    @PluginMethod public void configure(PluginCall call) {
        Context c = getContext().getApplicationContext();
        executor.execute(() -> {
            JSObject result = new JSObject();
            if (Build.VERSION.SDK_INT < 23) { call.resolve(result.put("state", "unsupported")); return; }
            try {
                String hub = call.getString("hub", ""), token = call.getString("token", ""), device = call.getString("deviceId", "");
                if (hub.isEmpty() || token.isEmpty() || device.isEmpty()) {
                    OfficeNoticeFeed.clear(c);
                    WorkManager.getInstance(c).cancelUniqueWork(WORK);
                    call.resolve(result.put("state", "not-paired"));
                    return;
                }
                JSONObject row = new JSONObject().put("hub", hub).put("token", token).put("deviceId", device)
                    .put("reminders", call.getBoolean("reminders", true)).put("nightBefore", call.getString("nightBefore", "20:00"))
                    .put("sameDay", call.getString("sameDay", "08:00"));
                OfficeNoticeFeed.save(c, row);
                schedule(c);
                call.resolve(result.put("state", "configured"));
            } catch (Exception e) {
                OfficeNoticeFeed.clear(c);
                WorkManager.getInstance(c).cancelUniqueWork(WORK);
                call.resolve(result.put("state", "invalid-hub"));
            }
        });
    }
    @PluginMethod public void refresh(PluginCall call) {
        Context c = getContext().getApplicationContext();
        executor.execute(() -> {
            JSONObject result = OfficeNoticeFeed.fetch(c, call.getBoolean("post", true));
            try { call.resolve(new JSObject(result.toString())); }
            catch (Exception e) { call.resolve(new JSObject().put("state", "unreachable")); }
        });
    }
    @PluginMethod public void scheduleLocalAgenda(PluginCall call) {
        Context c = getContext().getApplicationContext();
        android.util.Log.i("LegalAIReminders", "plugin scheduleLocalAgenda rows=" + (call.getArray("rows") == null ? -1 : call.getArray("rows").length()) + " diag=" + call.getString("diag"));
        executor.execute(() -> {
            try { call.resolve(new JSObject(AgendaAlarmReceiver.replace(c, call.getArray("rows", new com.getcapacitor.JSArray())).toString())); }
            catch (Exception e) { call.reject("تعذر ترتيب تنبيهات الجلسات على الجهاز."); }
        });
    }
    @PluginMethod public void localAgendaStatus(PluginCall call) {
        Context c = getContext().getApplicationContext();
        executor.execute(() -> {
            try { call.resolve(new JSObject(AgendaAlarmReceiver.status(c).toString())); }
            catch (Exception e) { call.reject("حالة تنبيهات الجلسات مش متاحة."); }
        });
    }
    @PluginMethod public void openExactAlarmSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT < 31) { call.resolve(); return; }
        try {
            getActivity().startActivity(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:" + getContext().getPackageName())));
            call.resolve();
        } catch (Exception e) { call.reject("إعدادات دقة المواعيد مش متاحة."); }
    }
    @PluginMethod public void permissionStatus(PluginCall call) { call.resolve(permission()); }
    @PluginMethod public void askPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || OfficeNoticeFeed.allowed(getContext())) { call.resolve(permission()); return; }
        requestPermissionForAlias("display", call, "officeNoticePermissionResult");
    }
    @PermissionCallback private void officeNoticePermissionResult(PluginCall call) { if (call != null) call.resolve(permission()); }
    private JSObject permission() { return new JSObject().put("allowed", OfficeNoticeFeed.allowed(getContext())); }
    @PluginMethod public void openSettings(PluginCall call) {
        try {
            Intent i = Build.VERSION.SDK_INT >= 26 ? new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName())
                : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName()));
            getActivity().startActivity(i); call.resolve();
        } catch (Exception e) { call.reject("إعدادات الإشعارات مش متاحة."); }
    }
    private JSObject target(Intent i) {
        if (i == null || !OfficeNoticeFeed.TAP_ACTION.equals(i.getAction())) return null;
        String kind = i.getStringExtra("noticeKind"), date = i.getStringExtra("noticeDate"), id = i.getStringExtra("noticeSession");
        if ("approvals".equals(kind)) return new JSObject().put("kind", kind);
        if ("session".equals(kind) && date != null && date.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}") && id != null && id.matches("[A-Za-z0-9_:.\\-]{1,128}")) {
            return new JSObject().put("kind", kind).put("sessionId", id).put("date", date);
        }
        return null;
    }
    @PluginMethod public void takeLaunchTarget(PluginCall call) {
        Intent intent = getActivity().getIntent();
        JSObject value = target(intent);
        if (value != null) intent.setAction(null);
        call.resolve(value == null ? new JSObject() : value);
    }
    @Override protected void handleOnNewIntent(Intent i) {
        if (target(i) != null) notifyListeners("officeNoticeTap", new JSObject());
    }
}
