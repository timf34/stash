package app.stash.reader;

import android.annotation.SuppressLint;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONObject;

import java.io.IOException;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/** Runs the shared page-reading script (web/core.js) in a web view nobody sees. */
final class Extractor {
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Context context;
    private WebView view;
    private volatile CountDownLatch ready;
    private volatile CountDownLatch done;
    private volatile String url, text, finalUrl, source, result;

    Extractor(Context c) { context = c.getApplicationContext(); }

    final class Bridge {
        @JavascriptInterface public void ready() { ready.countDown(); }
        @JavascriptInterface public String url() { return url; }
        @JavascriptInterface public String text() { return text; }
        @JavascriptInterface public String finalUrl() { return finalUrl; }
        @JavascriptInterface public void source(String s) { source = s; done.countDown(); }
        @JavascriptInterface public void result(String s) { result = s; done.countDown(); }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void open() throws Exception {
        if (view != null) return;
        // Starting a web view briefly ties up the screen thread, so let the share card go first.
        for (int i = 0; i < 100 && ShareActivity.showing; i++) Thread.sleep(50);
        ready = new CountDownLatch(1);
        main.post(new Runnable() { @Override public void run() {
            view = new WebView(context);
            view.getSettings().setJavaScriptEnabled(true);
            view.setWebViewClient(new LocalPages(context, null));
            view.addJavascriptInterface(new Bridge(), "Extract");
            view.loadUrl(LocalPages.ORIGIN + "extract.html");
        } });
        if (!ready.await(30, TimeUnit.SECONDS)) throw new IOException("The page reader did not start.");
    }
    private void run(final String script) throws Exception {
        done = new CountDownLatch(1);
        main.post(new Runnable() { @Override public void run() { view.evaluateJavascript(script, null); } });
        if (!done.await(45, TimeUnit.SECONDS)) throw new IOException("Reading the page took too long.");
    }

    /** Off the main thread only. */
    void extract(Library lib, JSONObject item) throws Exception {
        String id = item.getString("id");
        lib.tried(id);
        String problem;
        try {
            open();
            url = item.getString("url"); text = null; finalUrl = null; source = null; result = null;
            run("sendSource()");
            Net.Page page = Net.page(source);
            text = page.text; finalUrl = page.url;
            run("sendResult()");
            text = null;
            JSONObject got = new JSONObject(result);
            if (got.has("html")) {
                lib.apply(new JSONObject().put("type", "content").put("id", id).put("at", System.currentTimeMillis())
                        .put("set", got.getJSONObject("set")).put("html", got.getString("html")));
                return;
            }
            problem = got.optString("error", "No readable article was found on that page.");
        } catch (java.net.UnknownHostException | java.net.SocketException | java.net.SocketTimeoutException e) {
            lib.retry(id); // no connection: not the page's fault, so it doesn't count
            throw e;
        } catch (IOException e) {
            problem = e.getMessage();
        }
        lib.update(id, "status", "failed: " + problem);
    }
    void close() {
        main.post(new Runnable() { @Override public void run() { if (view != null) { view.destroy(); view = null; } } });
    }
}
