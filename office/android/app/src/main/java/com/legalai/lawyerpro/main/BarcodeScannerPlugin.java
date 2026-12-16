package com.legalai.lawyerpro.main;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.util.Log;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.zxing.client.android.Intents;
import com.journeyapps.barcodescanner.CaptureActivity;
import com.journeyapps.barcodescanner.ScanOptions;

/**
 * قارئ الباركود على أندرويد: واجهة ZXing المدمجة (journeyapps/zxing-android-embedded).
 *
 * سبب وجود المسار ده بالشكل ده: المسار القديم (رقم طلب + handleOnActivityResult)
 * مش بيوصل للبلجن في Capacitor 6، لأن الجسر بيدوّر على البلجن برقم الطلب عند
 * البلجنات القديمة بس. النتيجة كانت إن الكاميرا تفتح، المستخدم يمسح، ويرجع
 * للشاشة من غير أي حاجة: الكول بيفضل معلّق للأبد، مفيش نتيجة ومفيش خطأ.
 * فبنستخدم المسار الحديث @ActivityCallback — الجسر بينده عليه مضمون.
 *
 * كل نهاية بتوصل للواجهة: نص مقروء، أو إلغاء، أو بيانات ناقصة، أو استثناء باسمه.
 */
@CapacitorPlugin(
        name = "BarcodeScanner",
        permissions = { @Permission(alias = "camera", strings = { Manifest.permission.CAMERA }) }
)
public class BarcodeScannerPlugin extends Plugin {

    private static final String TAG = "BarcodeScanner";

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
            startActivityForResult(call, intent, "scanResult");
        } catch (Exception error) {
            call.reject("تعذر فتح الكاميرا: " + error.getMessage());
        }
    }

    @ActivityCallback
    private void scanResult(PluginCall call, ActivityResult result) {
        if (call == null) {
            // الكول اتمسح (التطبيق اتعاد تشغيله والكاميرا مفتوحة). مفيش حد يسمع
            // النتيجة، فبنكتبها في اللوج بدل ما تضيع في السكوت.
            Log.w(TAG, "scan result arrived with no waiting call");
            return;
        }
        try {
            if (result == null || result.getResultCode() != Activity.RESULT_OK) {
                call.reject("اتلغى المسح.");
                return;
            }
            Intent data = result.getData();
            if (data == null) {
                call.reject("الكاميرا رجعت من غير بيانات. جرّب تمسح تاني.");
                return;
            }
            String text = data.getStringExtra(Intents.Scan.RESULT);
            if (text == null || text.trim().isEmpty()) {
                call.reject("الكود اللي اتقرا فاضي. جرّب تاني.");
                return;
            }
            JSObject out = new JSObject();
            out.put("text", text.trim());
            out.put("format", String.valueOf(data.getStringExtra(Intents.Scan.RESULT_FORMAT)));
            call.resolve(out);
        } catch (Exception error) {
            call.reject("تعذر قراءة نتيجة المسح: " + error.getMessage());
        }
    }
}
