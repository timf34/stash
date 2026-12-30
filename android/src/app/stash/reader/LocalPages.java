package app.stash.reader;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.util.Collections;

/** Serves the bundled web files from a private https origin, and sends every other link to the browser. */
class LocalPages extends WebViewClient {
    static final String ORIGIN = "https://stash.invalid/";
    private final Context context;
    private final Context opener;

    LocalPages(Context context, Context opener) { this.context = context; this.opener = opener; }

    @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
        Uri u = r.getUrl();
        if (!"stash.invalid".equals(u.getHost())) return null;
        String path = u.getPath() == null || u.getPath().equals("/") ? "index.html" : u.getPath().substring(1);
        try {
            return new WebResourceResponse(type(path), path.endsWith(".woff2") ? null : "utf-8", 200, "OK",
                    Collections.singletonMap("Cache-Control", "no-cache"), context.getAssets().open("web/" + path));
        } catch (Exception e) {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", Collections.<String, String>emptyMap(), new ByteArrayInputStream(new byte[0]));
        }
    }
    private static String type(String p) {
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js")) return "text/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".woff2")) return "font/woff2";
        return "application/octet-stream";
    }
    @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
        Uri u = r.getUrl();
        if ("stash.invalid".equals(u.getHost())) return false;
        String s = u.getScheme();
        if (opener != null && ("https".equals(s) || "http".equals(s) || "mailto".equals(s))) {
            try { opener.startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) { }
        }
        return true;
    }
}
