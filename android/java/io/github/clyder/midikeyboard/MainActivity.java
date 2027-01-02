package io.github.clyder.midikeyboard;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.IOException;

/** Shows the piano page, which is packed inside the app, and hands it what the page cannot reach itself. */
public class MainActivity extends Activity {
    /** Google keeps this address free for pages inside apps. Being https, it gets everything a real site gets. */
    private static final String HOST = "appassets.androidplatform.net";
    private static final int PICK_FILE = 1;
    private static final int ALLOW_BLUETOOTH = 2;

    private WebView web;
    private Midi midi;
    private ValueCallback<Uri[]> picking;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        web.setBackgroundColor(getResources().getColor(R.color.stage));
        setContentView(web);

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        // A MIDI keyboard should sound without tapping the screen first.
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        // The page has its own layout for small screens. A large system font would break it.
        settings.setTextZoom(100);

        web.setWebViewClient(new PageClient());
        web.setWebChromeClient(new FileClient());
        midi = new Midi(this, new Midi.Listener() {
            @Override
            public void send(String call) {
                if (web != null) web.evaluateJavascript("window.onAndroidMidi&&onAndroidMidi(" + call + ")", null);
            }
        });
        web.addJavascriptInterface(new Bridge(), "AndroidMidi");
        web.loadUrl("https://" + HOST + "/index.html");
    }

    @Override
    protected void onDestroy() {
        midi.close();
        web.destroy();
        web = null;
        super.onDestroy();
    }

    /** Going back keeps the song and the keyboard connection, like the home button. */
    @Override
    public void onBackPressed() {
        moveTaskToBack(true);
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        // No results means that the question was interrupted, which also counts as not allowed for now.
        if (request == ALLOW_BLUETOOTH) midi.onBluetoothAnswer();
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (request != PICK_FILE || picking == null) return;
        Uri[] files = null;
        if (result == RESULT_OK && data != null) {
            ClipData several = data.getClipData();
            if (several != null) {
                files = new Uri[several.getItemCount()];
                for (int i = 0; i < files.length; i++) files[i] = several.getItemAt(i).getUri();
            } else if (data.getData() != null) {
                files = new Uri[] {data.getData()};
            }
        }
        picking.onReceiveValue(files);
        picking = null;
    }

    /** What the page may call. These arrive on a thread of their own. */
    private class Bridge {
        @JavascriptInterface
        public void start(final boolean ask) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (web == null) return;
                    midi.start();
                    if (midi.mayUseBluetooth()) midi.search();
                    else if (ask) requestPermissions(Midi.BLUETOOTH_PERMISSIONS, ALLOW_BLUETOOTH);
                }
            });
        }

        @JavascriptInterface
        public void keepAwake(final boolean on) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            });
        }
    }

    private class PageClient extends WebViewClient {
        /** Answers requests for the page and its sounds from the files inside the app. */
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (!HOST.equals(url.getHost())) return null;
            String path = url.getPath().substring(1);
            try {
                return new WebResourceResponse(type(path), "utf-8", getAssets().open(path));
            } catch (IOException missing) {
                return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", null,
                        new ByteArrayInputStream(new byte[0]));
            }
        }

        private String type(String path) {
            if (path.endsWith(".html")) return "text/html";
            if (path.endsWith(".js")) return "text/javascript";
            return path.endsWith(".ogg") ? "audio/ogg" : "application/octet-stream";
        }

        /** Links to other sites open in the browser. */
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            if (HOST.equals(Uri.parse(url).getHost())) return false;
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
            } catch (ActivityNotFoundException noBrowser) {
                // There is nothing to open it with.
            }
            return true;
        }
    }

    private class FileClient extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (picking != null) picking.onReceiveValue(null);
            picking = callback;
            // Everything is shown, because Android greys out files it does not know, such as MuseScore's.
            Intent pick = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
            pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
            try {
                startActivityForResult(pick, PICK_FILE);
            } catch (ActivityNotFoundException noFilesApp) {
                picking = null;
                return false;
            }
            return true;
        }
    }
}
