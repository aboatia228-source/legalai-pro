package com.legalai.lawyerpro.main;

import android.content.Intent;
import android.net.Uri;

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
        if (url == null || !GovBrowserActivity.isWebUrl(url.trim())) {
            call.reject("الرابط مش صالح للمتصفح الداخلي");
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
    @PluginMethod
    public void openExternal(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || !GovBrowserActivity.isWebUrl(url.trim())) { call.reject("الرابط غير صالح"); return; }
        try {
            Intent link = new Intent(Intent.ACTION_VIEW, Uri.parse(url.trim())).addCategory(Intent.CATEGORY_BROWSABLE);
            getActivity().startActivity(link);
            call.resolve();
        } catch (Exception e) { call.reject("متعذر فتح متصفح الجهاز"); }
    }

}
