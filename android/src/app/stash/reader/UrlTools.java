package app.stash.reader;

import java.net.IDN;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Must agree with normalizeUrl and idFor in web/core.js; tests/urls.json checks both. */
final class UrlTools {
    private static final Pattern URL = Pattern.compile("https?://[^\\s<>\"]+", Pattern.CASE_INSENSITIVE);
    private static final Pattern PARTS = Pattern.compile("(https?)://([^/?#\\\\]+)([^?#]*)(?:\\?([^#]*))?(?:#.*)?", Pattern.CASE_INSENSITIVE | Pattern.DOTALL);
    private static final Pattern TRACKING = Pattern.compile("utm_.*|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid|ref_src|ref_url|_hsenc|_hsmi|r|s|t|publication_id|post_id|triedRedirect|isFreemail|token|showWelcomeOnShare|si");
    private static final Set<String> SITE_ONLY = new HashSet<>(Arrays.asList("r", "s", "t", "publication_id", "post_id", "token", "si", "triedRedirect", "isFreemail", "showWelcomeOnShare"));
    private static final Pattern TWEET_HOST = Pattern.compile("(?:mobile\\.|m\\.)?(?:twitter|x)\\.com");
    private static final Pattern TWEET_PATH = Pattern.compile("^/(?:i/(?:web/)?|[A-Za-z0-9_]+/)status(?:es)?/(\\d+)");
    private static final Pattern OPEN_SUBSTACK = Pattern.compile("^/pub/([^/]+)/p/([^/]+)");

    /** The first web link in shared text, or null. */
    static String find(String text) {
        if (text == null) return null;
        Matcher m = URL.matcher(text);
        if (!m.find()) return null;
        String url = m.group();
        while (!url.isEmpty()) {
            char end = url.charAt(url.length() - 1);
            boolean loose = ".,;:!?'\u201d\u2019\u2026]}".indexOf(end) >= 0 || (end == ')' && url.indexOf('(') < 0);
            if (!loose) break;
            url = url.substring(0, url.length() - 1);
        }
        return url;
    }

    static String normalize(String raw) {
        if (raw == null) return null;
        Matcher parts = PARTS.matcher(raw.trim());
        if (!parts.matches()) return null;
        String scheme = parts.group(1), authority = parts.group(2);
        String path = encode(parts.group(3), "\"<>`{}^");
        String query = parts.group(4) == null ? "" : encode(parts.group(4), "\"<>'");
        String host = authority.substring(authority.lastIndexOf('@') + 1);
        String port = "";
        int colon = host.lastIndexOf(':');
        if (colon >= 0) { port = host.substring(colon + 1); host = host.substring(0, colon); }
        if (port.equals(scheme.equalsIgnoreCase("http") ? "80" : "443")) port = "";
        try { host = IDN.toASCII(decode(host)); } catch (Exception e) { return null; }
        host = host.toLowerCase(Locale.ROOT);
        if (host.isEmpty()) return null;
        if (host.startsWith("www.")) host = host.substring(4);

        if (TWEET_HOST.matcher(host).matches()) {
            Matcher t = TWEET_PATH.matcher(path);
            if (t.find()) return "https://x.com/i/status/" + t.group(1);
        }
        if (host.equals("open.substack.com")) {
            Matcher s = OPEN_SUBSTACK.matcher(path);
            if (s.find()) { host = s.group(1).toLowerCase(Locale.ROOT) + ".substack.com"; path = "/p/" + s.group(2); }
        }
        boolean substack = host.endsWith(".substack.com") || path.matches("^/p/[^/]+/?$");
        StringBuilder keep = new StringBuilder();
        if (!query.isEmpty()) {
            for (String pair : query.split("&")) {
                String name = pair.split("=", 2)[0];
                if (name.isEmpty()) continue;
                if (TRACKING.matcher(name).matches() && !(SITE_ONLY.contains(name) && !substack)) continue;
                keep.append(keep.length() == 0 ? '?' : '&').append(pair);
            }
        }
        while (path.endsWith("/")) path = path.substring(0, path.length() - 1);
        return "https://" + host + (port.isEmpty() ? "" : ":" + port) + path + keep;
    }

    static boolean isTweet(String url) {
        String n = normalize(url);
        return n != null && n.startsWith("https://x.com/i/status/");
    }

    static String idFor(String text) {
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));
            StringBuilder out = new StringBuilder();
            for (int i = 0; i < 12; i++) out.append(String.format(Locale.ROOT, "%02x", hash[i]));
            return out.toString();
        } catch (Exception e) { throw new IllegalStateException(e); }
    }

    /** Percent-encodes the characters a browser would. */
    private static String encode(String s, String extra) {
        StringBuilder out = new StringBuilder();
        for (byte b : s.getBytes(StandardCharsets.UTF_8)) {
            int c = b & 0xff;
            if (c <= 32 || c >= 127 || extra.indexOf(c) >= 0) out.append(String.format(Locale.ROOT, "%%%02X", c));
            else out.append((char) c);
        }
        return out.toString();
    }
    private static String decode(String s) throws Exception { return s.indexOf('%') < 0 ? s : java.net.URLDecoder.decode(s, "UTF-8"); }
}
