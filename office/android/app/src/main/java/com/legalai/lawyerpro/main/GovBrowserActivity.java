package com.legalai.lawyerpro.main;

import android.annotation.SuppressLint;
import android.graphics.Color;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.net.http.SslError;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.SslErrorHandler;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

/**
 * نافذة تصفح حقيقية: WebView على مستوى النافذة، بجافاسكريبت وتخزين DOM وكوكيز،
 * وUA عادي زي كروم (بعض مواقع الحكومة بتفرّغ صفحتها لو الـUA بتاع WebView)،
 * وأي فشل حقيقي (DNS/مهلة/شهادة) بيتقال بسببه مع زرار إعادة محاولة — مفيش شاشة بيضا.
 */
public class GovBrowserActivity extends android.app.Activity {

    private WebView webView;
    private ProgressBar progress;
    private LinearLayout errorBox;
    private TextView errorText;
    private String targetUrl = "";
    private boolean rendererGone;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable timeout = () -> {
        if (webView != null) webView.stopLoading();
        showError("الموقع ما ردّش في الوقت المحدد. جرّب متصفح الجهاز أو أعد المحاولة.");
    };

    static boolean isWebUrl(String text) {
        if (text == null) return false;
        Uri url = Uri.parse(text);
        return ("https".equalsIgnoreCase(url.getScheme()) || "http".equalsIgnoreCase(url.getScheme()))
            && url.getHost() != null && !url.getHost().isEmpty() && url.getUserInfo() == null;
    }

    private void openInDeviceBrowser() {
        String url = webView == null ? targetUrl : webView.getUrl();
        if (!isWebUrl(url)) url = targetUrl;
        if (!isWebUrl(url)) return;
        try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE)); }
        catch (Exception e) { showError("مفيش متصفح جهاز متاح لفتح الرابط."); }
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        targetUrl = getIntent() != null ? getIntent().getStringExtra("url") : "";
        if (!isWebUrl(targetUrl)) { finish(); return; }

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.WHITE);

        webView = new WebView(this);
        webView.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setLoadsImagesAutomatically(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setSupportMultipleWindows(false);
        // بوابات حكومية بتقدّم صفحة «اختار البوابة» بدل الموقع لما تشوف UA
        // الويب فيو (فيه "; wv"). بنقدّم نفسنا ككروم عادي على أندرويد.
        settings.setUserAgentString(
                "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36");
        webView.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return request != null && !isWebUrl(request.getUrl().toString());
            }
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                handler.removeCallbacks(timeout);
                handler.postDelayed(timeout, 20000);
                if (errorBox != null) errorBox.setVisibility(View.GONE);
                if (progress != null) progress.setVisibility(View.VISIBLE);
            }
            @Override public void onPageFinished(WebView view, String url) {
                handler.removeCallbacks(timeout);
                if (progress != null) progress.setVisibility(View.GONE);
            }
            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request != null && request.isForMainFrame() && response != null)
                    showError("الموقع رد بخطأ HTTP " + response.getStatusCode() + ". جرّب متصفح الجهاز أو أعد المحاولة.");
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    showError("تعذر تحميل الصفحة من الموقع. جرّب متصفح الجهاز أو أعد المحاولة.");
                }
            }
            @Override public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
                showError("تعذر التحقق من شهادة الموقع. ما تدخلش بياناتك قبل ما تتأكد من الرابط والشهادة.");
            }
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                rendererGone = true;
                if (view.getParent() instanceof ViewGroup) ((ViewGroup) view.getParent()).removeView(view);
                view.destroy();
                webView = null;
                showError("نافذة أندرويد الداخلية توقفت. افتح الموقع في متصفح الجهاز.");
                return true;
            }
        });

        progress = new ProgressBar(this);
        FrameLayout.LayoutParams progressParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        progressParams.gravity = Gravity.CENTER;
        progress.setLayoutParams(progressParams);

        errorBox = new LinearLayout(this);
        errorBox.setOrientation(LinearLayout.VERTICAL);
        errorBox.setGravity(Gravity.CENTER);
        errorBox.setPadding(48, 48, 48, 48);
        errorBox.setBackgroundColor(Color.WHITE);
        errorBox.setVisibility(View.GONE);
        FrameLayout.LayoutParams errorParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        errorBox.setLayoutParams(errorParams);

        errorText = new TextView(this);
        errorText.setTextColor(Color.parseColor("#0f172a"));
        errorText.setTextSize(14);
        errorText.setGravity(Gravity.CENTER);
        errorBox.addView(errorText);

        Button retry = new Button(this);
        retry.setText("إعادة المحاولة");
        retry.setOnClickListener(v -> {
            errorBox.setVisibility(View.GONE);
            progress.setVisibility(View.VISIBLE);
            if (rendererGone || webView == null) { recreate(); return; }
            webView.loadUrl(targetUrl);
        });
        errorBox.addView(retry);

        Button fallback = new Button(this);
        fallback.setText("متصفح الجهاز");
        fallback.setOnClickListener(v -> openInDeviceBrowser());
        errorBox.addView(fallback);

        Button close = new Button(this);
        close.setText("إغلاق");
        close.setOnClickListener(v -> finish());
        errorBox.addView(close);

        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        Button browser = new Button(this);
        browser.setText("فتح في متصفح الجهاز");
        browser.setOnClickListener(v -> openInDeviceBrowser());
        layout.addView(browser, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        layout.addView(root, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        root.addView(webView);
        root.addView(progress);
        root.addView(errorBox);
        setContentView(layout);
        webView.loadUrl(targetUrl);
    }

    private void showError(String message) {
        handler.removeCallbacks(timeout);
        if (progress == null || errorText == null || errorBox == null) return;
        progress.setVisibility(View.GONE);
        errorText.setText(message + "\n\n" + targetUrl);
        errorBox.setVisibility(View.VISIBLE);
    }

    @Override protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (webView != null) { webView.stopLoading(); webView.destroy(); webView = null; }
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }
}
