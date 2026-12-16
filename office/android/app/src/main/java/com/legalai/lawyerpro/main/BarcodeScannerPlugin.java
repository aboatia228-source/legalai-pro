package com.legalai.lawyerpro.main;

import android.Manifest;
import android.content.Intent;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.zxing.client.android.Intents;
import com.journeyapps.barcodescanner.CaptureActivity;
import com.journeyapps.barcodescanner.ScanOptions;

/**
 * قارئ الباركود على أندرويد: واجهة ZXing المدمجة (journeyapps/zxing-android-embedded).
 * الفك على ثريد خلفي، شغال في الطول والعرض، والنتيجة نص بيرجع للواجهة.
 *
 * البلجن رفيع زي بلجن المتصفح الحكومي: بيفتح شاشة الكاميرا ويرجّع النص أو سبب
 * الفشل باسمه — مفيش فشل صامت.
 */
@CapacitorPlugin(
        name = "BarcodeScanner",
        permissions = { @Permission(alias = "camera", strings = { Manifest.permission.CAMERA }) }
)
public class BarcodeScannerPlugin extends Plugin {

    private static final int SCAN_REQUEST = 4173;

    @PluginMethod
    public void scan(PluginCall call) {
        if (getPermissionState("camera") != com.getcapacitor.PermissionState.GRANTED) {
            requestPermissionForAlias("camera", call, "cameraPermissionCallback");
            return;
        }
        openScanner(call);
    }

    @PermissionCallback
    private void cameraPermissionCallback(PluginCall call) {
        if (getPermissionState("camera") != com.getcapacitor.PermissionState.GRANTED) {
            call.reject("صلاحية الكاميرا مرفوضة. اسمح بالكاميرا من إعدادات التليفون وجرّب تاني.");
            return;
        }
        openScanner(call);
    }

    private void openScanner(PluginCall call) {
        try {
            ScanOptions options = new ScanOptions();
            String prompt = call.getString("prompt", "");
            if (prompt != null && !prompt.isEmpty()) {
                options.setPrompt(prompt);
            }
            options.setBeepEnabled(false);
            options.setOrientationLocked(false);
            options.setBarcodeImageEnabled(false);
            options.setDesiredBarcodeFormats(ScanOptions.ALL_CODE_TYPES);
            Intent intent = options.createScanIntent(getContext());
            intent.setClass(getContext(), CaptureActivity.class);
            startActivityForResult(call, intent, SCAN_REQUEST);
        } catch (Exception error) {
            call.reject("تعذر فتح الكاميرا: " + error.getMessage());
        }
    }

    @Override
    protected void handleOnActivityResult(int requestCode, int resultCode, Intent data) {
        super.handleOnActivityResult(requestCode, resultCode, data);
        if (requestCode != SCAN_REQUEST) {
            return;
        }
        PluginCall savedCall = getSavedCall();
        if (savedCall == null) {
            return;
        }
        if (data == null) {
            savedCall.reject("اتلغى المسح.");
            return;
        }
        String text = data.getStringExtra(Intents.Scan.RESULT);
        if (text == null || text.trim().isEmpty()) {
            savedCall.reject("الكود اللي اتقرا فاضي. جرّب تاني.");
            return;
        }
        JSObject result = new JSObject();
        result.put("text", text.trim());
        result.put("format", String.valueOf(data.getStringExtra(Intents.Scan.RESULT_FORMAT)));
        savedCall.resolve(result);
    }
}
