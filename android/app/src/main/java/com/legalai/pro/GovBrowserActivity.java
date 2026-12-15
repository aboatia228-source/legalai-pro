package com.legalai.pro;

import android.annotation.SuppressLint;
import android.graphics.Color;
import android.net.http.SslError;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.SslErrorHandler;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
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

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        targetUrl = getIntent() != null ? getIntent().getStringExtra("url") : "";
        if (targetUrl == null) targetUrl = "";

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
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setSupportMultipleWindows(false);
        settings.setUserAgentString(
                "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) " +
                "Chrome/124.0.0.0 Mobile Safari/537.36");
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return false; // التنقل يفضل جوه النافذة نفسها
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                progress.setVisibility(View.GONE);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    showError("تعذر تحميل الصفحة: " + (error != null ? error.getDescription() : "خطأ شبكة"));
                }
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                // الشهادة سبب حقيقي — بنقوله ونرفض، مش بنتجاهله.
                handler.cancel();
                showError("شهادة الموقع غير موثوقة أو منتهية: " + (error != null ? error.getUrl() : ""));
            }
        });
        webView.loadUrl(targetUrl);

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
            webView.reload();
        });
        errorBox.addView(retry);

        Button close = new Button(this);
        close.setText("إغلاق");
        close.setOnClickListener(v -> finish());
        errorBox.addView(close);

        root.addView(webView);
        root.addView(progress);
        root.addView(errorBox);
        setContentView(root);
    }

    private void showError(String message) {
        progress.setVisibility(View.GONE);
        errorText.setText(message + "\n\n" + targetUrl);
        errorBox.setVisibility(View.VISIBLE);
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
