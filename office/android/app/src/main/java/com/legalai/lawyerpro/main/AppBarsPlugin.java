package com.legalai.lawyerpro.main;

import android.graphics.Color;
import android.os.Build;
import android.view.Window;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * شريط الحالة وشريط التنقل السفلي في أندرويد.
 *
 * الثيم واللوحة اللونية بيتغيروا من الواجهة (CSS variables)، فالأندرويد ما بيعرفش
 * عنهم حاجة. الواجهة بتحسب اللون الفعلي وتبعته هنا، والشريطين بيتلوّنوا بيه فورًا،
 * وأيقونات النظام بتتقلب غامق/فاتح حسب سطوع اللون — فمفيش شريط برتقالي ثابت.
 */
@CapacitorPlugin(name = "AppBars")
public class AppBarsPlugin extends Plugin {

    @PluginMethod
    public void setBars(PluginCall call) {
        String statusColor = call.getString("statusColor", "#0F172A");
        String navColor = call.getString("navColor", statusColor);
        boolean lightIcons = Boolean.TRUE.equals(call.getBoolean("lightIcons", Boolean.TRUE));

        getActivity().runOnUiThread(() -> {
            try {
                Window window = getActivity().getWindow();
                int status = Color.parseColor(statusColor);
                int nav = Color.parseColor(navColor);
                window.setStatusBarColor(status);
                window.setNavigationBarColor(nav);

                WindowInsetsControllerCompat controller =
                        WindowCompat.getInsetsController(window, window.getDecorView());
                // lightIcons = أيقونات فاتحة على لون غامق.
                controller.setAppearanceLightStatusBars(!lightIcons);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    controller.setAppearanceLightNavigationBars(!lightIcons);
                }
                call.resolve();
            } catch (Exception err) {
                call.reject("APP_BARS_FAILED", err);
            }
        });
    }
}
