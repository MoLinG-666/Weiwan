package app.weiwan.reader;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.animation.ValueAnimator;
import android.graphics.ImageDecoder;
import android.graphics.drawable.Animatable;
import android.graphics.drawable.Drawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.ImageView;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.URL;

public final class MainActivity extends Activity {
    private static final int OPEN_BOOK = 401, SAVE_BOOK = 402;
    private static final int PAPER = 0xfff8f4ed, INK = 0xffb64129;
    private WebView web;
    private FrameLayout base;
    private LinearLayout splash;
    private TextView status;
    private ImageView print;
    private boolean revealing;
    private String origin;
    private String pendingExport;
    private ValueCallback<Uri[]> picker;
    private boolean gone;
    private BookApplication app() {
        return (BookApplication) getApplication();
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (state != null)
            pendingExport = state.getString("export");
        // Virtual GPUs in the Android emulator can stall on syncAndDrawFrame.
        // Keep a software window there, and use normal GPU composition on phones.
        if (!"ranchu".equals(Build.HARDWARE) && !"goldfish".equals(Build.HARDWARE)) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED);
        }
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        base = new FrameLayout(this);
        base.setBackgroundColor(PAPER);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            base.setOnApplyWindowInsetsListener((v, wi) -> {
                android.graphics.Insets insets = wi.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(insets.left, insets.top, insets.right, insets.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(base);
        splash = new LinearLayout(this);
        splash.setOrientation(LinearLayout.VERTICAL);
        splash.setGravity(Gravity.CENTER);
        splash.setBackgroundColor(PAPER);
        splash.setPadding(dp(16), 0, dp(16), dp(28));
        print = new ImageView(this);
        print.setContentDescription("未完书局");
        print.setScaleType(ImageView.ScaleType.FIT_CENTER);
        int width = Math.min(dp(380), getResources().getDisplayMetrics().widthPixels - dp(32));
        int height = Math.min(Math.round(width * 328f / 360f),
            Math.max(dp(88), getResources().getDisplayMetrics().heightPixels - dp(152)));
        print.setImageResource(R.drawable.still);
        splash.addView(print, new LinearLayout.LayoutParams(width, height));
        if (ValueAnimator.areAnimatorsEnabled()) {
            print.setScaleX(.978f);
            print.setScaleY(.978f);
            print.setTranslationY(dp(6));
            print.animate().scaleX(1f).scaleY(1f).translationY(0).setDuration(420).start();
            if (Build.VERSION.SDK_INT >= 28)
                print.postOnAnimation(() -> {
                    if (!gone && !revealing && splash.isShown())
                        openIllustration();
                });
        }
        status = label("正在打开书架", 17);
        status.setLetterSpacing(0.09f);
        status.setPadding(0, dp(14), 0, 0);
        status.setTextColor(0xff6f5140);
        splash.addView(status);
        base.addView(splash, -1, -1);
        awaitEngine();
    }

    @android.annotation.TargetApi(28)
    private void openIllustration() {
        try {
            Drawable image = ImageDecoder.decodeDrawable(
                ImageDecoder.createSource(getResources(), R.drawable.opening));
            print.setImageDrawable(image);
            animatePrint(true);
        } catch (java.io.IOException | RuntimeException e) {
            print.setImageResource(R.drawable.still);
        }
    }
    private void animatePrint(boolean play) {
        Drawable image = print.getDrawable();
        if (image instanceof Animatable) {
            if (play && splash.getVisibility() == View.VISIBLE && ValueAnimator.areAnimatorsEnabled())
                ((Animatable)image).start();
            else
                ((Animatable)image).stop();
        }
    }
    private TextView label(String value, int size) {
        TextView t = new TextView(this);
        t.setText(value);
        t.setTextColor(INK);
        t.setTextSize(size);
        t.setGravity(Gravity.CENTER);
        return t;
    }
    private int dp(int size) {
        return Math.round(size * getResources().getDisplayMetrics().density);
    }
    private void awaitEngine() {
        if (gone)
            return;
        if (app().error != null) {
            status.setText(app().error);
            return;
        }
        String address = app().launchUrl;
        if (address == null) {
            base.postDelayed(this::awaitEngine, 100);
            return;
        }
        origin = address.substring(0, address.indexOf("/#"));
        try {
            openReader(address);
        } catch (RuntimeException e) {
            status.setText("请更新或启用系统 WebView 后重试。");
        }
    }
    private boolean ownPage(Uri uri) {
        return uri != null && "http".equals(uri.getScheme()) && "127.0.0.1".equals(uri.getHost())
            && uri.getUserInfo() == null && ("http://" + uri.getAuthority()).equals(origin);
    }
    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void openReader(String url) {
        web = new WebView(this);
        web.setBackgroundColor(PAPER);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setTextZoom(100);
        settings.setBuiltInZoomControls(false);
        web.addJavascriptInterface(new BookFiles(), "WeiwanFiles");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest r) {
                return !ownPage(r.getUrl());
            }
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest r) {
                if (ownPage(r.getUrl()))
                    return null;
                return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
            }
            @Override
            public void onPageFinished(WebView view, String url) {
                if (gone || !ownPage(Uri.parse(url)))
                    return;
                revealWhenReady(0);
            }
            @Override
            public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError err) {
                if (req.isForMainFrame()) {
                    splash.animate().cancel();
                    revealing = false;
                    splash.setAlpha(1f);
                    splash.setVisibility(View.VISIBLE);
                    print.setImageResource(R.drawable.still);
                    status.setText("未能打开本机书架。点此重试。");
                    splash.setOnClickListener(x -> web.loadUrl(app().launchUrl));
                }
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (picker != null)
                    picker.onReceiveValue(null);
                picker = cb;
                boolean image = false;
                for (String type : params.getAcceptTypes())
                    if (type != null && type.startsWith("image/")) image = true;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                                    .addCategory(Intent.CATEGORY_OPENABLE)
                                    .setType(image ? "image/*" : "*/*")
                                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, false);
                try {
                    startActivityForResult(intent, OPEN_BOOK);
                } catch (ActivityNotFoundException e) {
                    picker = null;
                    cb.onReceiveValue(null);
                    message("未找到文件选择器");
                }
                return true;
            }
        });
        base.addView(web, 0, new FrameLayout.LayoutParams(-1, -1));
        web.loadUrl(url);
    }
    private void revealWhenReady(int tries) {
        if (gone || revealing || web == null || splash.getVisibility() != View.VISIBLE)
            return;
        web.evaluateJavascript("!!document.querySelector('#root > *') && !document.querySelector('.library[aria-busy=true]')", ok -> {
            if (gone)
                return;
            if ("true".equals(ok)) {
                if (revealing)
                    return;
                revealing = true;
                splash.setOnClickListener(null);
                splash.setClickable(false);
                web.requestFocus();
                splash.animate().alpha(0f).setDuration(260).withEndAction(() -> {
                    if (gone)
                        return;
                    animatePrint(false);
                    splash.setVisibility(View.GONE);
                    print.setImageDrawable(null);
                }).start();
            } else if (tries < 140)
                base.postDelayed(() -> revealWhenReady(tries + 1), 125);
            else
                status.setText("无法载入阅读界面，请更新 Android 系统 WebView 后重新打开。");
        });
    }

    private final class BookFiles {
        // Restrict the JS bridge to known reader surfaces. On edge-to-edge
        // phones the root view also paints the strip behind both system bars.
        @JavascriptInterface
        public void appearance(String theme) {
            runOnUiThread(() -> {
                if (gone || web == null || !ownPage(Uri.parse(web.getUrl())))
                    return;
                boolean night = "night".equals(theme);
                int color = night ? 0xff161922 : "paper".equals(theme) ? 0xfff8f3ea :
                    "white".equals(theme) ? 0xffffffff : "mist".equals(theme) ? 0xffe9edf6 : PAPER;
                base.setBackgroundColor(color);
                web.setBackgroundColor(color);
                getWindow().setStatusBarColor(color);
                getWindow().setNavigationBarColor(color);
                View decor = getWindow().getDecorView();
                int light = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                int flags = decor.getSystemUiVisibility();
                decor.setSystemUiVisibility(night ? (flags & ~light) : (flags | light));
            });
        }

        @JavascriptInterface
        public void save(String path, String name) {
            if (path == null || name == null || !allowedExport(path))
                return;
            runOnUiThread(() -> {
                if (gone || pendingExport != null || !ownPage(Uri.parse(web.getUrl())))
                    return;
                pendingExport = path;
                String type = path.endsWith(".jpg") ? "image/jpeg"
                    : path.endsWith(".png") ? "image/png"
                    : path.endsWith(".webp") ? "image/webp"
                    : path.contains("format=txt") ? "text/plain"
                    : path.contains("format=md")          ? "text/markdown"
                                                          : "application/json";
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                               .addCategory(Intent.CATEGORY_OPENABLE)
                               .setType(type)
                               .putExtra(Intent.EXTRA_TITLE, name);
                try {
                    startActivityForResult(i, SAVE_BOOK);
                } catch (ActivityNotFoundException e) {
                    pendingExport = null;
                    message("未找到系统保存窗口");
                }
            });
        }
    }
    private static boolean allowedExport(String s) {
        return "/api/backup".equals(s)
            || s.matches("/api/studio/download/[0-9a-f-]{36}[.](jpg|png|webp)")
            || s.matches("/api/books/[0-9a-f-]{36}/export[?]format=(json|txt|md)(&branch=[0-9a-f-]{36})?");
    }
    private void writeExport(Uri dest, String path) {
        new Thread(() -> {
            HttpURLConnection connection = null;
            try {
                String launch = app().launchUrl;
                if (launch == null || !allowedExport(path))
                    throw new IllegalStateException();
                connection = (HttpURLConnection) new URL(launch.substring(0, launch.indexOf("/#")) + path)
                                 .openConnection(Proxy.NO_PROXY);
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(8000);
                connection.setReadTimeout(180000);
                connection.setRequestProperty("X-Weiwan-Window", launch.substring(launch.indexOf('=') + 1));
                if (connection.getResponseCode() == 409) {
                    message("请等当前生成结束后再导出。");
                    return;
                }
                if (connection.getResponseCode() != 200)
                    throw new IllegalStateException();
                try (InputStream in = connection.getInputStream();
                     OutputStream out = getContentResolver().openOutputStream(dest, "wt")) {
                    if (out == null)
                        throw new IllegalStateException();
                    byte[] buffer = new byte[65536];
                    int n;
                    while ((n = in.read(buffer)) != -1) out.write(buffer, 0, n);
                }
                message("已保存到所选位置");
            } catch (Exception e) {
                message("保存未完成，请检查存储空间并重试。");
            } finally {
                if (connection != null)
                    connection.disconnect();
            }
        }, "weiwan-save").start();
    }
    private void message(String text) {
        runOnUiThread(() -> Toast.makeText(getApplicationContext(), text, Toast.LENGTH_LONG).show());
    }
    @Override
    protected void onSaveInstanceState(Bundle out) {
        out.putString("export", pendingExport);
        super.onSaveInstanceState(out);
    }
    @Override
    protected void onActivityResult(int request, int result, Intent intent) {
        super.onActivityResult(request, result, intent);
        Uri uri = (result == RESULT_OK && intent != null) ? intent.getData() : null;
        if (uri != null && !"content".equals(uri.getScheme()))
            uri = null;
        if (request == OPEN_BOOK && picker != null) {
            picker.onReceiveValue(uri == null ? null : new Uri[] {uri});
            picker = null;
        } else if (request == SAVE_BOOK) {
            String path = pendingExport;
            pendingExport = null;
            if (uri != null && path != null)
                writeExport(uri, path);
        }
    }
    @Override
    public void onBackPressed() {
        if (web == null || splash.getVisibility() == View.VISIBLE) {
            moveTaskToBack(true);
            return;
        }
        web.evaluateJavascript("(()=>{const modals=document.querySelectorAll('dialog[open]');"
                + "if(modals.length){modals[modals.length-1].dispatchEvent(new "
                  + "Event('cancel',{cancelable:true}));return true;}"
                + "const exit=document.querySelector('.closeFind')||document.querySelector('.exitFocus,.returnToStory');"
                + "if(exit){exit.click();return true;}"
                + "if(location.hash.length>2){location.hash='#/';return true;}return false})()",
            handled -> {
                if (!gone && !"true".equals(handled))
                    moveTaskToBack(true);
            });
    }
    @Override
    protected void onResume() {
        super.onResume();
        animatePrint(true);
        if (web != null)
            web.onResume();
    }
    @Override
    protected void onPause() {
        animatePrint(false);
        if (web != null)
            web.onPause();
        super.onPause();
    }
    @Override
    protected void onDestroy() {
        gone = true;
        splash.animate().cancel();
        print.animate().cancel();
        animatePrint(false);
        if (picker != null) {
            picker.onReceiveValue(null);
            picker = null;
        }
        if (web != null) {
            web.removeJavascriptInterface("WeiwanFiles");
            base.removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
