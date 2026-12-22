package com.hoomie.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.PictureInPictureParams;
import androidx.core.app.NotificationCompat;
import android.content.Intent;
import android.content.res.Configuration;
import android.os.Build;
import android.util.Rational;
import android.net.Uri;
import android.os.Bundle;
import android.view.WindowManager;

import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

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

    private void tryPip() {
        if (!pipWanted || Build.VERSION.SDK_INT < 26 || isFinishing()) return;
        if (isInPictureInPictureMode()) return;
        try { enterPictureInPictureMode(pipParams().build()); } catch (Exception ignored) {}
    }

    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        // Android 12+ auto-enters PiP only from full screen; from split screen we must ask ourselves.
        if (Build.VERSION.SDK_INT < 31 || isInMultiWindowMode()) tryPip();
    }

    @Override
    public void onPause() {
        super.onPause();
        // Android 10+: in split screen both apps stay resumed, so a pause here means Hoomie is being hidden
        // (e.g. WhatsApp opened full screen). Shrink into the floating window instead of disappearing.
        if (Build.VERSION.SDK_INT >= 29 && isInMultiWindowMode()) tryPip();
    }

    @Override
    public void onStop() {
        super.onStop();
        if (pipWanted && Build.VERSION.SDK_INT >= 26 && !isInPictureInPictureMode()) backNotice(true);
    }

    @Override
    public void onResume() {
        super.onResume();
        backNotice(false);
    }

    // Fallback when the phone refused the floating window: a heads-up "tap to see faces & chat".
    private void backNotice(boolean show) {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (!show) { nm.cancel(1002); return; }
            if (Build.VERSION.SDK_INT >= 26) nm.createNotificationChannel(new NotificationChannel("hoomie_back", "Faces & chat while sharing", NotificationManager.IMPORTANCE_HIGH));
            Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent pi = PendingIntent.getActivity(this, 2, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            Notification n = new NotificationCompat.Builder(this, "hoomie_back")
                .setContentTitle("Hoomie: your screen is still shared")
                .setContentText("Tap to see faces & chat")
                .setSmallIcon(getApplicationInfo().icon)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setContentIntent(pi).setAutoCancel(true).setTimeoutAfter(8000)
                .build();
            nm.notify(1002, n);
        } catch (Exception ignored) {}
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
        if (inPip) backNotice(false);
        if (getBridge() == null) return;
        final String js = "window.dispatchEvent(new CustomEvent('hoomie-pip',{detail:" + inPip + "}))";
        getBridge().getWebView().post(() -> getBridge().getWebView().evaluateJavascript(js, null));
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ScreenSharePlugin.class);
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        // If the web page runs out of memory (for example a very heavy movie file), Android kills its
        // renderer. Without this the whole app closes; now Hoomie just reopens itself.
        try {
            getBridge().addWebViewListener(new WebViewListener() {
                @Override
                public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                    runOnUiThread(() -> { if (!isFinishing()) recreate(); });
                    return true;
                }
            });
        } catch (Exception ignored) {}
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
