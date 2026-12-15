package com.legalai.pro;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // شريط الحالة والتنقل بيتلوّنوا من الواجهة (شوف AppBarsPlugin).
        registerPlugin(AppBarsPlugin.class);
        registerPlugin(GovBrowserPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
