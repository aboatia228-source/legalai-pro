package com.legalai.lawyerpro.main;

import android.os.Bundle;
import android.content.Intent;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // شريط الحالة والتنقل بيتلوّنوا من الواجهة (شوف AppBarsPlugin).
        registerPlugin(AppBarsPlugin.class);
        registerPlugin(GovBrowserPlugin.class);
        registerPlugin(BarcodeScannerPlugin.class);
        registerPlugin(SecureStorePlugin.class);
        registerPlugin(OfficeNoticesPlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override protected void onNewIntent(Intent intent) {
        setIntent(intent);
        super.onNewIntent(intent);
    }
}
