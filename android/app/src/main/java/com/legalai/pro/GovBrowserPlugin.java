package com.legalai.pro;

import android.content.Intent;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * المتصفح الحكومي على أندرويد: صفحة ويب حقيقية على مستوى أعلى نافذة (WebView Activity)
 * بدل إطار iframe. مواقع الحكومة بترفض العرض جوه إطار (X-Frame-Options / CSP)،
 * لكن نفس الموقع بيفتح عادي لما يكون هو الصفحة نفسها.
 */
@CapacitorPlugin(name = "GovBrowser")
public class GovBrowserPlugin extends Plugin {

    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || url.trim().isEmpty()) {
            call.reject("لا يوجد رابط لفتحه");
            return;
        }
        try {
            Intent intent = new Intent(getContext(), GovBrowserActivity.class);
            intent.putExtra("url", url.trim());
            getActivity().startActivity(intent);
            call.resolve();
        } catch (Exception error) {
            call.reject("تعذر فتح المتصفح الداخلي: " + error.getMessage());
        }
    }
}
