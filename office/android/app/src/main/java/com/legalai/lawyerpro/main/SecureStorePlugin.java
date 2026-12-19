package com.legalai.lawyerpro.main;

import android.content.Context;
import android.content.SharedPreferences;

import androidx.security.crypto.EncryptedSharedPreferences;
import androidx.security.crypto.MasterKey;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * تخزين آمن للتوكن ومعرّف الجهاز: مشفّر بمفتاح من Android Keystore عبر
 * EncryptedSharedPreferences. الويب بياخد القيم من هنا وقت التشغيل، ومفيش نسخة
 * منها في localStorage.
 */
@CapacitorPlugin(name = "SecureStore")
public class SecureStorePlugin extends Plugin {

    private static final String PREFS_NAME = "legalai_secure_store";

    private SharedPreferences prefs() throws Exception {
        Context context = getContext();
        MasterKey masterKey = new MasterKey.Builder(context)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build();
        return EncryptedSharedPreferences.create(
                context,
                PREFS_NAME,
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        );
    }

    @PluginMethod
    public void get(PluginCall call) {
        String key = call.getString("key", "");
        if (key == null || key.isEmpty()) {
            call.reject("المفتاح مفقود.");
            return;
        }
        try {
            JSObject result = new JSObject();
            result.put("value", prefs().getString(key, ""));
            call.resolve(result);
        } catch (Exception error) {
            call.reject("تعذر قراءة التخزين الآمن: " + error.getMessage());
        }
    }

    @PluginMethod
    public void set(PluginCall call) {
        String key = call.getString("key", "");
        String value = call.getString("value", "");
        if (key == null || key.isEmpty()) {
            call.reject("المفتاح مفقود.");
            return;
        }
        try {
            prefs().edit().putString(key, value == null ? "" : value).apply();
            call.resolve();
        } catch (Exception error) {
            call.reject("تعذر الحفظ في التخزين الآمن: " + error.getMessage());
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String key = call.getString("key", "");
        if (key == null || key.isEmpty()) {
            call.reject("المفتاح مفقود.");
            return;
        }
        try {
            prefs().edit().remove(key).apply();
            call.resolve();
        } catch (Exception error) {
            call.reject("تعذر المسح من التخزين الآمن: " + error.getMessage());
        }
    }
}
