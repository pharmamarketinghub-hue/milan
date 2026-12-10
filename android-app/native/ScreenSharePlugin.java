package com.hoomie.app;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.provider.Settings;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioPlaybackCaptureConfiguration;
import android.media.AudioRecord;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.SystemClock;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebView;

import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebMessagePortCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.util.Arrays;

/**
 * Captures the phone screen (MediaProjection) and, on Android 10+, the audio of other apps
 * (AudioPlaybackCapture). Frames (JPEG, type byte 1) and PCM 16-bit 48 kHz stereo (type byte 2)
 * are posted to the page over a WebMessagePort; the page turns them into a MediaStream and
 * shares it with the room over WebRTC.
 */
@CapacitorPlugin(
    name = "ScreenShare",
    permissions = { @Permission(alias = "audio", strings = { Manifest.permission.RECORD_AUDIO }) }
)
public class ScreenSharePlugin extends Plugin {
    private static final String TAG = "MilanShare";
    private static final int SAMPLE_RATE = 48000;
    private static final int AUDIO_CHUNK = 3840; // 20 ms, 16-bit stereo

    private MediaProjection projection;
    private VirtualDisplay display;
    private ImageReader reader;
    private HandlerThread capThread;
    private Handler capHandler;
    private final Handler main = new Handler(Looper.getMainLooper());
    private AudioRecord audioRec;
    private Thread audioThread;
    private volatile boolean running = false;
    private WebMessagePortCompat port;
    private boolean binary = false;
    private DisplayManager.DisplayListener displayListener;

    private int maxSide = 1280;
    private int fps = 20;
    private int quality = 72;
    private int width, height, dpi;
    private int statusBarPx = 0;            // top strip cut from every frame (status bar icons)
    private int savedFilter = -1;
    private boolean hideNotifs = true;           // Do Not Disturb state to restore after sharing
    private int vdSize;                 // square virtual display: fits portrait AND landscape, no resize on rotation
    private volatile int[] crop = {0, 0, 2, 2}; // x, y, w, h of the real screen inside the square
    private long lastFrameAt = 0;
    private volatile int inFlight = 0;
    private Bitmap padBmp;
    private final ByteArrayOutputStream jpeg = new ByteArrayOutputStream(256 * 1024);

    // ---------------------------------------------------------------- JS API

    @PluginMethod
    public void start(PluginCall call) {
        if (running) { call.reject("already running"); return; }
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.CREATE_WEB_MESSAGE_CHANNEL)
            || !WebViewFeature.isFeatureSupported(WebViewFeature.POST_WEB_MESSAGE)) {
            call.reject("Android System WebView is too old on this phone. Please update it from the Play Store.");
            return;
        }
        maxSide = clamp(call.getInt("maxWidth", 1280), 480, 1920);
        fps = clamp(call.getInt("fps", 20), 5, 30);
        quality = clamp(call.getInt("quality", 72), 40, 92);
        hideNotifs = call.getBoolean("privacy", true);
        if (Build.VERSION.SDK_INT >= 29 && getPermissionState("audio") != PermissionState.GRANTED) {
            requestPermissionForAlias("audio", call, "audioPermCallback");
            return;
        }
        askProjection(call);
    }

    @PermissionCallback
    private void audioPermCallback(PluginCall call) {
        askProjection(call); // continue even if denied: video only
    }

    // While sharing, leaving Hoomie turns it into a small floating window (faces + chat)
    @PluginMethod
    public void setPip(PluginCall call) {
        final boolean on = call.getBoolean("on", false);
        if (on && Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(getContext(), "android.permission.POST_NOTIFICATIONS") != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            try { getActivity().requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 4711); } catch (Exception ignored) {}
        }
        Activity a = getActivity();
        if (a instanceof MainActivity) main.post(() -> ((MainActivity) a).setPipWanted(on));
        call.resolve();
    }

    // ---------------------------------------------------------------- notification privacy
    // While sharing: Do Not Disturb (alarms only) so no message pops up on the shared screen.
    private void privacyOn() {
        try {
            NotificationManager nm = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
            if (Build.VERSION.SDK_INT >= 23 && nm.isNotificationPolicyAccessGranted()) {
                savedFilter = nm.getCurrentInterruptionFilter();
                if (savedFilter == NotificationManager.INTERRUPTION_FILTER_ALL || savedFilter == NotificationManager.INTERRUPTION_FILTER_UNKNOWN)
                    nm.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_ALARMS);
                else savedFilter = -1; // user already had DND on: leave it alone
            }
        } catch (Exception ignored) { savedFilter = -1; }
    }
    private void privacyOff() {
        try {
            if (savedFilter < 0) return;
            NotificationManager nm = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
            if (Build.VERSION.SDK_INT >= 23 && nm.isNotificationPolicyAccessGranted()) nm.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_ALL);
        } catch (Exception ignored) {}
        savedFilter = -1;
    }
    @PluginMethod
    public void privacyStatus(PluginCall call) {
        JSObject r = new JSObject();
        boolean ok = false;
        try { NotificationManager nm = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE); ok = Build.VERSION.SDK_INT < 23 || nm.isNotificationPolicyAccessGranted(); } catch (Exception ignored) {}
        r.put("dnd", ok);
        call.resolve(r);
    }
    @PluginMethod
    public void openPrivacySettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
        } catch (Exception e) { call.reject("cannot open settings"); return; }
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        stopInternal();
        call.resolve();
    }

    // Opens a link in Chrome (or the default browser) so the user can browse while the room sees the shared screen
    @PluginMethod
    public void openBrowser(PluginCall call) {
        String url = call.getString("url", "https://www.google.com");
        if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) { call.reject("bad url"); return; }
        Activity act = getActivity();
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        i.setPackage("com.android.chrome");
        try {
            act.startActivity(i);
        } catch (Exception e) {
            try {
                Intent any = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                any.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                act.startActivity(any);
            } catch (Exception e2) { call.reject("No browser found"); return; }
        }
        call.resolve();
    }

    // Opens an app (or a link) next to Hoomie in split screen: shared app on one side, faces + chat on the other
    @PluginMethod
    public void info(PluginCall call) {
        JSObject r = new JSObject();
        r.put("build", 23);
        call.resolve(r);
    }

    @PluginMethod
    public void openSplit(PluginCall call) {
        String pkg = call.getString("pkg", null);
        String url = call.getString("url", null);
        Activity act = getActivity();
        Intent i = null;
        if (pkg != null && !pkg.isEmpty()) i = act.getPackageManager().getLaunchIntentForPackage(pkg);
        if (i == null && url != null && (url.startsWith("https://") || url.startsWith("http://"))) {
            i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            if (pkg != null && !pkg.isEmpty()) i.setPackage(pkg);
        }
        if (i == null) { call.reject("App not installed"); return; }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_LAUNCH_ADJACENT | Intent.FLAG_ACTIVITY_MULTIPLE_TASK);
        try { act.startActivity(i); } catch (Exception e) {
            try { i.setPackage(null); act.startActivity(i); } catch (Exception e2) { call.reject("Could not open"); return; }
        }
        JSObject r = new JSObject();
        r.put("multiWindow", Build.VERSION.SDK_INT >= 24 && act.isInMultiWindowMode());
        call.resolve(r);
    }

    @PluginMethod
    public void immersive(PluginCall call) {
        final boolean on = call.getBoolean("on", false);
        final boolean landscape = call.getBoolean("landscape", false);
        main.post(() -> {
            Activity a = getActivity();
            if (a == null) return;
            Window w = a.getWindow();
            WindowInsetsControllerCompat c = WindowCompat.getInsetsController(w, w.getDecorView());
            if (on) {
                c.hide(WindowInsetsCompat.Type.systemBars());
                c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                if (landscape) a.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            } else {
                c.show(WindowInsetsCompat.Type.systemBars());
                a.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            }
        });
        call.resolve();
    }

    // ---------------------------------------------------------------- permission + projection

    private void askProjection(PluginCall call) {
        MediaProjectionManager m = (MediaProjectionManager) getContext().getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        startActivityForResult(call, m.createScreenCaptureIntent(), "projectionResult");
    }

    @ActivityCallback
    private void projectionResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("denied");
            return;
        }
        final int code = result.getResultCode();
        final Intent data = result.getData();
        final boolean withMic = Build.VERSION.SDK_INT >= 29 && getPermissionState("audio") == PermissionState.GRANTED;
        // Android 14+: the mediaProjection foreground service must be running before getMediaProjection()
        ScreenShareService.onReady = () -> main.post(() -> {
            try {
                begin(call, code, data);
            } catch (Exception e) {
                Log.e(TAG, "begin failed", e);
                stopInternal();
                call.reject("start failed: " + e.getMessage());
            }
        });
        Intent svc = new Intent(getContext(), ScreenShareService.class);
        svc.putExtra("audio", withMic);
        ContextCompat.startForegroundService(getContext(), svc);
    }

    private void begin(PluginCall call, int code, Intent data) {
        MediaProjectionManager m = (MediaProjectionManager) getContext().getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        projection = m.getMediaProjection(code, data);
        if (projection == null) throw new IllegalStateException("no projection");
        projection.registerCallback(new MediaProjection.Callback() {
            @Override public void onStop() {
                main.post(() -> {
                    boolean was = running;
                    stopInternal();
                    if (was) notifyListeners("stopped", new JSObject());
                });
            }
        }, main);

        running = true;
        if (hideNotifs) privacyOn();
        capThread = new HandlerThread("milan-capture");
        capThread.start();
        capHandler = new Handler(capThread.getLooper());

        computeSize();
        reader = ImageReader.newInstance(vdSize, vdSize, PixelFormat.RGBA_8888, 3);
        reader.setOnImageAvailableListener(this::onImage, capHandler);
        display = projection.createVirtualDisplay("milan-screen", vdSize, vdSize, dpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, reader.getSurface(), null, capHandler);

        // follow rotation (e.g. a video app going landscape)
        DisplayManager dm = (DisplayManager) getContext().getSystemService(Context.DISPLAY_SERVICE);
        displayListener = new DisplayManager.DisplayListener() {
            @Override public void onDisplayAdded(int id) {}
            @Override public void onDisplayRemoved(int id) {}
            @Override public void onDisplayChanged(int id) { if (running) capHandler.post(() -> resizeIfNeeded()); }
        };
        dm.registerDisplayListener(displayListener, capHandler);

        boolean audio = startAudio();
        openPort();

        JSObject ret = new JSObject();
        ret.put("width", width);
        ret.put("height", height);
        ret.put("audio", audio);
        call.resolve(ret);
    }

    // ---------------------------------------------------------------- page channel

    private void openPort() {
        WebView wv = getBridge().getWebView();
        WebMessagePortCompat[] ports = WebViewCompat.createWebMessageChannel(wv);
        port = ports[0];
        binary = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER);
        WebViewCompat.postWebMessage(wv, new WebMessageCompat("milan-screen", new WebMessagePortCompat[] { ports[1] }), Uri.parse("*"));
    }

    private void send(final byte[] bytes) {
        final WebMessagePortCompat p = port;
        if (p == null) return;
        main.post(() -> {
            try {
                if (!running || port == null) return;
                if (binary) p.postMessage(new WebMessageCompat(bytes));
                else p.postMessage(new WebMessageCompat(android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)));
            } catch (Exception e) {
                Log.w(TAG, "post failed", e);
            }
        });
    }

    // ---------------------------------------------------------------- video

    private void computeSize() {
        DisplayMetrics metrics = new DisplayMetrics();
        WindowManager wm = (WindowManager) getContext().getSystemService(Context.WINDOW_SERVICE);
        wm.getDefaultDisplay().getRealMetrics(metrics);
        int w = metrics.widthPixels, h = metrics.heightPixels;
        if (vdSize == 0) {
            vdSize = Math.max(2, Math.min(maxSide, Math.max(w, h)) & ~1);
            dpi = Math.max(120, Math.round(metrics.densityDpi * ((float) vdSize / Math.max(w, h))));
        }
        // Android mirrors the screen scaled-to-fit and centred inside the square
        float sc = Math.min((float) vdSize / w, (float) vdSize / h);
        int cw = Math.max(2, Math.min(vdSize, Math.round(w * sc)) & ~1);
        int ch = Math.max(2, Math.min(vdSize, Math.round(h * sc)) & ~1);
        // cut the status bar so viewers never see notification icons arriving
        int sb = 0;
        if (hideNotifs) {
            try { int id = getContext().getResources().getIdentifier("status_bar_height", "dimen", "android"); if (id > 0) sb = getContext().getResources().getDimensionPixelSize(id); } catch (Exception ignored) {}
        }
        int sbs = Math.min(ch / 4, Math.round(sb * sc)) & ~1;
        statusBarPx = sbs;
        crop = new int[] { (vdSize - cw) / 2, (vdSize - ch) / 2 + sbs, cw, ch - sbs };
        width = cw; height = ch - sbs;
    }

    private void resizeIfNeeded() {
        if (!running || display == null) return;
        computeSize(); // rotation: only the crop window changes
    }

    private void onImage(ImageReader r) {
        Image img = null;
        try {
            img = r.acquireLatestImage();
            if (img == null || !running) return;
            long now = SystemClock.uptimeMillis();
            if (now - lastFrameAt < 1000 / fps || inFlight > 2) return;
            lastFrameAt = now;
            Image.Plane plane = img.getPlanes()[0];
            ByteBuffer buf = plane.getBuffer();
            int pixelStride = plane.getPixelStride();
            int rowStride = plane.getRowStride();
            int w = img.getWidth(), h = img.getHeight();
            int padW = rowStride / pixelStride;
            if (padBmp == null || padBmp.getWidth() != padW || padBmp.getHeight() != h) {
                padBmp = Bitmap.createBitmap(padW, h, Bitmap.Config.ARGB_8888);
            }
            buf.rewind();
            padBmp.copyPixelsFromBuffer(buf);
            int[] c = crop;
            int cx = Math.min(c[0], w - 2), cy = Math.min(c[1], h - 2);
            int cw = Math.min(c[2], w - cx), ch = Math.min(c[3], h - cy);
            Bitmap frame = (cx == 0 && cy == 0 && cw == padW && ch == h) ? padBmp : Bitmap.createBitmap(padBmp, cx, cy, cw, ch);
            jpeg.reset();
            jpeg.write(1);
            frame.compress(Bitmap.CompressFormat.JPEG, quality, jpeg);
            if (frame != padBmp) frame.recycle();
            final byte[] out = jpeg.toByteArray();
            inFlight++;
            main.post(() -> inFlight = Math.max(0, inFlight - 1));
            send(out);
        } catch (Exception e) {
            Log.w(TAG, "frame failed", e);
        } finally {
            if (img != null) img.close();
        }
    }

    // ---------------------------------------------------------------- audio (Android 10+)

    private boolean startAudio() {
        if (Build.VERSION.SDK_INT < 29) return false;
        if (getPermissionState("audio") != PermissionState.GRANTED) return false;
        try {
            AudioPlaybackCaptureConfiguration cfg = new AudioPlaybackCaptureConfiguration.Builder(projection)
                .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                .addMatchingUsage(AudioAttributes.USAGE_GAME)
                .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                .build();
            AudioFormat fmt = new AudioFormat.Builder()
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(SAMPLE_RATE)
                .setChannelMask(AudioFormat.CHANNEL_IN_STEREO)
                .build();
            int min = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_STEREO, AudioFormat.ENCODING_PCM_16BIT);
            audioRec = new AudioRecord.Builder()
                .setAudioFormat(fmt)
                .setBufferSizeInBytes(Math.max(min * 2, AUDIO_CHUNK * 8))
                .setAudioPlaybackCaptureConfig(cfg)
                .build();
            if (audioRec.getState() != AudioRecord.STATE_INITIALIZED) { audioRec.release(); audioRec = null; return false; }
            audioRec.startRecording();
            audioThread = new Thread(() -> {
                byte[] b = new byte[AUDIO_CHUNK + 1];
                b[0] = 2;
                while (running && audioRec != null) {
                    int n = audioRec.read(b, 1, AUDIO_CHUNK);
                    if (n > 0) send(Arrays.copyOf(b, n + 1));
                    else if (n < 0) break;
                }
            }, "milan-audio");
            audioThread.start();
            return true;
        } catch (Exception e) {
            Log.w(TAG, "audio capture unavailable", e);
            if (audioRec != null) { try { audioRec.release(); } catch (Exception ignored) {} audioRec = null; }
            return false;
        }
    }

    // ---------------------------------------------------------------- lifecycle

    private void stopInternal() {
        boolean was = running;
        running = false;
        if (was) privacyOff();
        vdSize = 0;
        if (audioRec != null) {
            try { audioRec.stop(); } catch (Exception ignored) {}
            try { audioRec.release(); } catch (Exception ignored) {}
            audioRec = null;
        }
        if (displayListener != null) {
            try { ((DisplayManager) getContext().getSystemService(Context.DISPLAY_SERVICE)).unregisterDisplayListener(displayListener); } catch (Exception ignored) {}
            displayListener = null;
        }
        if (display != null) { try { display.release(); } catch (Exception ignored) {} display = null; }
        if (reader != null) { try { reader.close(); } catch (Exception ignored) {} reader = null; }
        if (projection != null) { try { projection.stop(); } catch (Exception ignored) {} projection = null; }
        if (port != null) { try { port.close(); } catch (Exception ignored) {} port = null; }
        if (capThread != null) { capThread.quitSafely(); capThread = null; }
        padBmp = null;
        try { getContext().stopService(new Intent(getContext(), ScreenShareService.class)); } catch (Exception ignored) {}
    }

    /** While sharing, keep the WebView "visible" so the page keeps sending when another app is in front. */
    @Override
    protected void handleOnStop() {
        super.handleOnStop();
        if (!running) return;
        main.postDelayed(() -> {
            try {
                if (running) getBridge().getWebView().dispatchWindowVisibilityChanged(View.VISIBLE);
            } catch (Exception ignored) {}
        }, 600);
    }

    @Override
    protected void handleOnDestroy() {
        stopInternal();
        super.handleOnDestroy();
    }

    private static int clamp(Integer v, int lo, int hi) {
        int x = v == null ? lo : v;
        return Math.max(lo, Math.min(hi, x));
    }
}
