package com.hoomie.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.WindowManager;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ScreenSharePlugin.class);
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        handleLogin(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handleLogin(intent);
    }

    // Google sign-in happens in Chrome (Google blocks it inside WebViews); Chrome hands back hoomie://auth?code=...
    private void handleLogin(Intent intent) {
        if (intent == null) return;
        Uri data = intent.getData();
        if (data == null || !"hoomie".equals(data.getScheme()) || !"auth".equals(data.getHost())) return;
        String code = data.getQueryParameter("code");
        if (code == null || !code.matches("[A-Za-z0-9_-]{10,80}")) return;
        if (getBridge() == null) return;
        String base = null;
        try { base = getBridge().getConfig().getServerUrl(); } catch (Exception ignored) {}
        if (base == null || base.isEmpty()) base = "https://app.hoomie.in";
        if (base.endsWith("/")) base = base.substring(0, base.length() - 1);
        final String url = base + "/?login=" + code;
        getBridge().getWebView().post(() -> getBridge().getWebView().loadUrl(url));
    }
}
