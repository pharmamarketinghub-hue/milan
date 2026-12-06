package com.hoomie.app;

import android.app.PictureInPictureParams;
import android.content.Intent;
import android.content.res.Configuration;
import android.os.Build;
import android.util.Rational;
import android.net.Uri;
import android.os.Bundle;
import android.view.WindowManager;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private boolean pipWanted = false;

    void setPipWanted(boolean on) {
        pipWanted = on;
        if (Build.VERSION.SDK_INT >= 31) {
            try { setPictureInPictureParams(pipParams().setAutoEnterEnabled(on).build()); } catch (Exception ignored) {}
        }
    }

    private PictureInPictureParams.Builder pipParams() {
        return new PictureInPictureParams.Builder().setAspectRatio(new Rational(3, 4));
    }

    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (pipWanted && Build.VERSION.SDK_INT >= 26 && Build.VERSION.SDK_INT < 31) {
            try { enterPictureInPictureMode(pipParams().build()); } catch (Exception ignored) {}
        }
    }

    @Override
    public void onMultiWindowModeChanged(boolean inMw, Configuration cfg) {
        super.onMultiWindowModeChanged(inMw, cfg);
        if (getBridge() == null) return;
        final String js = "window.dispatchEvent(new CustomEvent('hoomie-mw',{detail:" + inMw + "}))";
        getBridge().getWebView().post(() -> getBridge().getWebView().evaluateJavascript(js, null));
    }

    @Override
    public void onPictureInPictureModeChanged(boolean inPip, Configuration cfg) {
        super.onPictureInPictureModeChanged(inPip, cfg);
        if (getBridge() == null) return;
        final String js = "window.dispatchEvent(new CustomEvent('hoomie-pip',{detail:" + inPip + "}))";
        getBridge().getWebView().post(() -> getBridge().getWebView().evaluateJavascript(js, null));
    }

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
