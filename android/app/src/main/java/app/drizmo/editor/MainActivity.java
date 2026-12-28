package app.drizmo.editor;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;
import java.io.*;
import java.util.Collections;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Android owns the document picker. Only the offline editor can use the export bridge. */
public final class MainActivity extends Activity {
    private static final int OPEN = 10, CREATE = 11;
    private static final String PAGE = "https://appassets.androidplatform.net/editor/index.html";
    private static final String CSP = "default-src 'none'; script-src 'unsafe-inline'; "
            + "style-src 'unsafe-inline'; img-src data: blob:; font-src data:; "
            + "connect-src blob: data:; frame-src 'none'; base-uri 'none'; form-action 'none'";
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final ExportBridge bridge = new ExportBridge();
    private WebView editor;
    private ValueCallback<Uri[]> pendingOpen;
    private boolean leaving;

    @Override @SuppressLint("SetJavaScriptEnabled")
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(25, 26, 29));
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets i = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        editor = new WebView(this);
        editor.setBackgroundColor(Color.rgb(16, 17, 19));
        editor.setOverScrollMode(View.OVER_SCROLL_NEVER);
        editor.setVerticalScrollBarEnabled(false);
        editor.setHorizontalScrollBarEnabled(false);
        root.addView(editor, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        WebSettings prefs = editor.getSettings();
        prefs.setJavaScriptEnabled(true);
        prefs.setDomStorageEnabled(true);
        prefs.setTextZoom(100);
        prefs.setAllowFileAccess(false);
        prefs.setAllowContentAccess(false);
        prefs.setSupportZoom(false);
        prefs.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        prefs.setBlockNetworkLoads(true);
        editor.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                if (!r.isForMainFrame() && "data".equals(r.getUrl().getScheme())) return null;
                if (r.isForMainFrame() && PAGE.equals(r.getUrl().toString())) {
                    try {
                        return new WebResourceResponse("text/html", "UTF-8", 200, "OK",
                            Collections.singletonMap("Content-Security-Policy", CSP),
                            getAssets().open("index.html"));
                    } catch (IOException ignored) { /* local error below */ }
                }
                return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                    Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onPageFinished(WebView view, String url) {
                view.evaluateJavascript("!!window.DrizmoMobile", result -> {
                    if (!"true".equals(result) && !isFinishing() && !isDestroyed()) {
                        new AlertDialog.Builder(MainActivity.this)
                            .setTitle("Не удалось запустить Drizmo")
                            .setMessage("Обновите Android System WebView и откройте приложение снова.")
                            .setPositiveButton("Закрыть", (d, which) -> finish()).show();
                    }
                });
            }
        });
        editor.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> callback,
                                                        FileChooserParams params) {
                if (pendingOpen != null) pendingOpen.onReceiveValue(null);
                pendingOpen = callback;
                boolean image = false;
                for (String type : params.getAcceptTypes()) {
                    if (type.startsWith("image/")) image = true;
                }
                Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(image ? "image/*" : "*/*");
                if (image) pick.putExtra(Intent.EXTRA_MIME_TYPES,
                    new String[]{"image/png", "image/jpeg", "image/webp"});
                try {
                    startActivityForResult(pick, OPEN);
                } catch (ActivityNotFoundException e) {
                    pendingOpen = null;
                    callback.onReceiveValue(null);
                    toast("Нет приложения для выбора файлов");
                }
                return true;
            }
        });
        editor.addJavascriptInterface(bridge, "DrizmoFiles");
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::handleBack);
        }
        editor.loadUrl(PAGE);
    }

    private void toast(String message) {
        Toast.makeText(this, message, Toast.LENGTH_LONG).show();
    }

    // API 26–32 only. On Android 13+ onCreate registers the native back callback.
    @SuppressLint("GestureBackNavigation")
    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() { handleBack(); }

    private void handleBack() {
        if (leaving || editor == null) return;
        if (bridge.busy()) { toast("Дождитесь сохранения файла"); return; }
        leaving = true;
        editor.evaluateJavascript("window.DrizmoMobile ? DrizmoMobile.back() : true", result -> {
            if ("true".equals(result)) finish();
            else if (!"2".equals(result)) leaving = false;
        });
    }

    @Override protected void onPause() {
        if (editor != null) editor.evaluateJavascript("window.DrizmoMobile && DrizmoMobile.pause()", null);
        super.onPause();
    }

    @Override protected void onDestroy() {
        if (pendingOpen != null) pendingOpen.onReceiveValue(null);
        pendingOpen = null;
        bridge.dispose();
        worker.shutdown();
        if (editor != null) {
            editor.removeJavascriptInterface("DrizmoFiles");
            ((FrameLayout)editor.getParent()).removeView(editor);
            editor.destroy();
            editor = null;
        }
        super.onDestroy();
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
        if (uri != null && !"content".equals(uri.getScheme())) uri = null;
        if (code == OPEN && pendingOpen != null) {
            ValueCallback<Uri[]> cb = pendingOpen;
            pendingOpen = null;
            cb.onReceiveValue(uri == null ? null : new Uri[] { uri });
        } else if (code == CREATE) {
            bridge.writeDocument(uri);
        }
    }

    // Write bounded chunks to app-private cache before asking the user for a destination.
    // No method exposed to JavaScript takes a filesystem path, URL or Android URI.
    public final class ExportBridge {
        private static final long LIMIT = 512L * 1024 * 1024;
        private File temp;
        private BufferedOutputStream stream;
        private String title, mime;
        private long expected, received;
        private boolean copying, disposed;

        synchronized boolean busy() { return temp != null; }

        @JavascriptInterface public synchronized boolean start(String name, long size) {
            if (disposed || busy() || name == null || size <= 0 || size > LIMIT) return false;
            title = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
            String lower = title.toLowerCase(Locale.ROOT);
            if (lower.endsWith(".png")) mime = "image/png";
            else if (lower.endsWith(".jpg")) mime = "image/jpeg";
            else if (lower.endsWith(".drizmo")) mime = "application/octet-stream";
            else return false;
            try {
                expected = size;
                received = 0;
                temp = File.createTempFile("drizmo-", ".export", getCacheDir());
                stream = new BufferedOutputStream(new FileOutputStream(temp));
                return true;
            } catch (IOException e) { cleanup(); return false; }
        }

        @JavascriptInterface public synchronized boolean append(String encoded) {
            if (stream == null || encoded == null || encoded.length() > 262144) return false;
            try {
                byte[] bytes = Base64.decode(encoded, Base64.NO_WRAP);
                if (received + bytes.length > expected) { cleanup(); return false; }
                stream.write(bytes);
                received += bytes.length;
                return true;
            } catch (IOException | IllegalArgumentException e) { cleanup(); return false; }
        }

        @JavascriptInterface public synchronized void abort() {
            if (stream != null) cleanup();
        }

        @JavascriptInterface public synchronized boolean choose() {
            if (stream == null || received != expected) return false;
            try { stream.close(); stream = null; }
            catch (IOException e) { cleanup(); return false; }
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;
                Intent target = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE).setType(mime).putExtra(Intent.EXTRA_TITLE, title);
                try { startActivityForResult(target, CREATE); }
                catch (ActivityNotFoundException e) { complete("failed"); }
            });
            return true;
        }

        synchronized void writeDocument(Uri dest) {
            if (temp == null || copying || stream != null) return;
            if (dest == null) { complete("cancelled"); return; }
            copying = true;
            final File data = temp;
            worker.execute(() -> {
                String status = "failed";
                try (FileInputStream input = new FileInputStream(data);
                     OutputStream output = getContentResolver().openOutputStream(dest, "wt")) {
                    if (output == null) throw new IOException();
                    byte[] buf = new byte[65536];
                    int count;
                    while ((count = input.read(buf)) != -1) output.write(buf, 0, count);
                    output.flush();
                    status = "saved";
                } catch (Exception e) { status = "failed"; }
                final String result = status;
                runOnUiThread(() -> complete(result));
            });
        }

        private synchronized void complete(String status) {
            copying = false;
            cleanup();
            if (!disposed && editor != null) {
                editor.evaluateJavascript("window.DrizmoMobile && DrizmoMobile.saved('" + status + "')", null);
            }
        }

        @JavascriptInterface public void leave(boolean saved) {
            runOnUiThread(() -> {
                if (!leaving || isDestroyed()) return;
                if (saved) finish();
                else {
                    leaving = false;
                    new AlertDialog.Builder(MainActivity.this).setTitle("Черновик не сохранён")
                        .setMessage("Вернитесь в редактор, чтобы сохранить проект в файл .drizmo.")
                        .setNegativeButton("Выйти", (d, which) -> finish())
                        .setPositiveButton("Вернуться", null).show();
                }
            });
        }

        private void cleanup() {
            if (stream != null) try { stream.close(); } catch (IOException ignored) {}
            if (temp != null) temp.delete();
            temp = null;
            stream = null;
        }

        synchronized void dispose() {
            disposed = true;
            if (!copying) cleanup();
        }
    }
}
