package app.stash.reader;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class Net {
    static final class Page { String url; String type; String text; }
    static final class RefusedException extends IOException { RefusedException() { super("The server did not accept your key."); } }

    private static final int MAX = 12_000_000;
    private static final Pattern CHARSET = Pattern.compile("charset\\s*=\\s*[\"']?([A-Za-z0-9_-]+)", Pattern.CASE_INSENSITIVE);

    /** Sends queued changes and takes in new ones until both sides agree. */
    static void sync(Library lib) throws Exception {
        if (lib.serverUrl().isEmpty()) return;
        boolean more = true;
        for (int round = 0; more && round < 500; round++) {
            List<Library.Queued> sending = lib.outbox();
            JSONArray ops = new JSONArray();
            for (Library.Queued q : sending) ops.put(q.op);
            JSONObject res = new JSONObject(call(lib, "/api/sync", new JSONObject().put("since", lib.cursor()).put("ops", ops).toString()));
            lib.received(sending, res.getJSONArray("records"), res.getLong("cursor"));
            more = res.optBoolean("more") || lib.pending() > 0;
        }
    }
    static void download(Library lib, JSONObject item) throws Exception {
        String id = item.getString("id");
        JSONObject res = new JSONObject(call(lib, "/api/content/" + id, null));
        // The row's own time is what the list compares against, so use the later of the two.
        lib.storeContent(id, res.getString("html"), Math.max(res.getLong("at"), item.optLong("content_at")));
    }

    private static String call(Library lib, String path, String body) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(lib.serverUrl() + path).openConnection();
        try {
            c.setConnectTimeout(15000); c.setReadTimeout(30000);
            c.setInstanceFollowRedirects(false); // never carry the key to another address
            c.setRequestProperty("Authorization", "Bearer " + lib.key());
            if (body != null) {
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                c.setDoOutput(true); c.setRequestMethod("POST");
                c.setRequestProperty("Content-Type", "application/json");
                c.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream out = c.getOutputStream()) { out.write(bytes); }
            }
            int code = c.getResponseCode();
            if (code == 401) throw new RefusedException();
            if (code != 200) throw new IOException("The server answered " + code);
            return new String(read(c.getInputStream(), 60_000_000), StandardCharsets.UTF_8);
        } finally { c.disconnect(); }
    }

    static Page page(String address) throws IOException {
        String url = address;
        for (int hop = 0; hop < 8; hop++) {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            try {
                c.setConnectTimeout(15000); c.setReadTimeout(20000);
                c.setInstanceFollowRedirects(false);
                c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36");
                c.setRequestProperty("Accept", "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8");
                c.setRequestProperty("Accept-Language", "en");
                int code = c.getResponseCode();
                String to = c.getHeaderField("Location");
                if (code >= 300 && code < 400 && to != null) {
                    url = new URL(new URL(url), to).toString();
                    if (!url.startsWith("http")) throw new IOException("The link leads somewhere that isn\u2019t a web page.");
                    continue;
                }
                if (code != 200) throw new IOException("The site answered " + code + ".");
                Page p = new Page();
                p.url = url;
                p.type = c.getContentType() == null ? "" : c.getContentType();
                if (!p.type.isEmpty() && !p.type.matches("(?is).*(html|json|xml|text/plain).*")) throw new IOException("This link is a file, not an article.");
                byte[] bytes = read(c.getInputStream(), MAX);
                p.text = new String(bytes, charset(p.type, bytes));
                return p;
            } finally { c.disconnect(); }
        }
        throw new IOException("The link redirects too many times.");
    }
    private static Charset charset(String type, byte[] bytes) {
        Matcher m = CHARSET.matcher(type);
        boolean found = m.find();
        if (!found) {
            m = CHARSET.matcher(new String(bytes, 0, Math.min(bytes.length, 4096), StandardCharsets.ISO_8859_1));
            found = m.find();
        }
        try { return found ? Charset.forName(m.group(1)) : StandardCharsets.UTF_8; } catch (Exception e) { return StandardCharsets.UTF_8; }
    }
    private static byte[] read(InputStream in, int max) throws IOException {
        try (InputStream s = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            for (int n; (n = s.read(buf)) > 0; ) { out.write(buf, 0, n); if (out.size() > max) throw new IOException("The page is too large."); }
            return out.toByteArray();
        }
    }
}
