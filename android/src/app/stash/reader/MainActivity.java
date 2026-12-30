package app.stash.reader;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebSettings;
import android.webkit.WebView;

import org.json.JSONObject;

/** The library and reader: the same web app as on the laptop, running from files inside the app. */
public class MainActivity extends Activity implements SyncJob.Listener {
    private WebView view;

    @SuppressLint("SetJavaScriptEnabled")
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        SharedPreferences look = getSharedPreferences("look", MODE_PRIVATE);
        if (look.contains("paper")) paint(look.getInt("paper", 0), look.getBoolean("dark", false));
        view = new WebView(this);
        view.setBackgroundColor(Color.TRANSPARENT);
        WebSettings s = view.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setTextZoom(100);
        view.setWebViewClient(new LocalPages(this, this));
        view.addJavascriptInterface(new Bridge(), "Native");
        setContentView(view);
        String item = getIntent().getStringExtra("item");
        view.loadUrl(LocalPages.ORIGIN + (item != null && item.matches("[0-9a-f]{24}") ? "#item/" + item : ""));
        handle(getIntent());
    }
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String item = intent.getStringExtra("item");
        if (item != null && item.matches("[0-9a-f]{24}")) js("nativeChanged(); location.hash = 'item/" + item + "'");
        handle(intent);
    }
    @Override protected void onResume() {
        super.onResume();
        SyncJob.listener = this;
        changed();
        SyncJob.now(this);
    }
    @Override protected void onPause() { super.onPause(); SyncJob.listener = null; }
    @Override protected void onDestroy() { view.destroy(); super.onDestroy(); }

    /** stash://connect, from the code on the website. Asks first: any web page could open such a link. */
    private void handle(Intent intent) {
        Uri u = intent.getData();
        if (u == null || !"stash".equals(u.getScheme())) return;
        final String url = u.getQueryParameter("url"), key = u.getQueryParameter("key");
        intent.setData(null);
        if (url == null || key == null || !valid(url)) return;
        new AlertDialog.Builder(this).setTitle("Connect to this server?")
                .setMessage(url + "\n\nEverything in this app will be sent there. Only continue if you just scanned the code from your own Stash website.")
                .setPositiveButton("Connect", new DialogInterface.OnClickListener() { @Override public void onClick(DialogInterface d, int w) { connect(url, key); } })
                .setNegativeButton("Cancel", null).show();
    }
    private static boolean valid(String url) {
        // Plain http is allowed only for a server on the home network.
        return url.matches("https://[^/\\s]+/?") || url.matches("http://(localhost|10\\.[0-9.]+|127\\.[0-9.]+|192\\.168\\.[0-9.]+|172\\.(1[6-9]|2[0-9]|3[01])\\.[0-9.]+)(:\\d+)?/?");
    }
    private boolean connect(String url, String key) {
        if (!valid(url) || key.isEmpty()) return false;
        try { Library.get(this).connect(url.replaceAll("/+$", ""), key); } catch (Exception e) { Log.e("Stash", "connect", e); return false; }
        SyncJob.now(this);
        return true;
    }

    @Override public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        js("window.nativeNight && nativeNight()");
    }
    private boolean night() { return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES; }
    /** Gives the window and the system bars the page's colour. */
    @SuppressWarnings("deprecation")
    private void paint(int paper, boolean dark) {
        getWindow().setBackgroundDrawable(new ColorDrawable(paper));
        getWindow().setStatusBarColor(paper);
        getWindow().setNavigationBarColor(paper);
        View decor = getWindow().getDecorView();
        int bars = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        decor.setSystemUiVisibility(dark ? decor.getSystemUiVisibility() & ~bars : decor.getSystemUiVisibility() | bars);
    }
    private void look(String theme, String colour, boolean dark) {
        int paper;
        try { paper = Color.parseColor(colour); } catch (Exception e) { return; }
        paint(paper, dark);
        getSharedPreferences("look", MODE_PRIVATE).edit().putInt("paper", paper).putBoolean("dark", dark).apply();
        if (Build.VERSION.SDK_INT >= 31) {
            try { getSplashScreen().setSplashScreenTheme(getResources().getIdentifier("Start_" + theme, "style", getPackageName())); }
            catch (Exception e) { Log.w("Stash", "start colour", e); }
        }
    }

    @Override public void changed() { js("window.nativeChanged && nativeChanged()"); }
    @Override public void state(String state, String error) { js("window.nativeSync && nativeSync(" + JSONObject.quote(state) + "," + JSONObject.quote(error) + ")"); }
    private void js(final String code) { runOnUiThread(new Runnable() { @Override public void run() { view.evaluateJavascript(code, null); } }); }

    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() {
        view.evaluateJavascript("window.nativeBack ? nativeBack() : false", new ValueCallback<String>() {
            @Override public void onReceiveValue(String used) { if (!"true".equals(used)) moveTaskToBack(true); }
        });
    }

    /** What the page can ask of the phone. The page itself runs only the app's own scripts. */
    final class Bridge {
        private final Library lib = Library.get(MainActivity.this);
        @JavascriptInterface public String snapshot() { return lib.snapshot(); }
        @JavascriptInterface public String content(String id) { return lib.content(id); }
        @JavascriptInterface public int pending() { return lib.serverUrl().isEmpty() ? 0 : lib.pending(); }
        @JavascriptInterface public boolean apply(String op) {
            try { lib.apply(new JSONObject(op)); SyncJob.now(MainActivity.this); return true; }
            catch (Exception e) { Log.e("Stash", "apply", e); return false; }
        }
        @JavascriptInterface public boolean night() { return MainActivity.this.night(); }
        @JavascriptInterface public void look(final String theme, final String colour, final boolean dark) {
            runOnUiThread(new Runnable() { @Override public void run() { MainActivity.this.look(theme, colour, dark); } });
        }
        @JavascriptInterface public void sync() { SyncJob.now(MainActivity.this); }
        @JavascriptInterface public void extract(final String id) {
            new Thread() { @Override public void run() {
                Extractor x = new Extractor(MainActivity.this);
                try { lib.retry(id); JSONObject r = lib.record(id); if (r != null) x.extract(lib, r); } catch (Exception e) { Log.w("Stash", "extract", e); }
                x.close(); changed(); SyncJob.now(MainActivity.this);
            } }.start();
        }
        @JavascriptInterface public String config() {
            try { return new JSONObject().put("url", lib.serverUrl()).put("key", lib.key()).toString(); } catch (Exception e) { return "{}"; }
        }
        @JavascriptInterface public boolean setConfig(String url, String key) { return connect(url, key); }
        @JavascriptInterface public void copy(String text) {
            ((ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("Highlights", text));
        }
    }
}
