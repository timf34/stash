package app.stash.reader;

import android.content.ContentValues;
import android.content.Context;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;

/** Everything saved on this phone, plus the queue of changes the server hasn't seen. */
final class Library extends SQLiteOpenHelper {
    private static Library instance;
    static synchronized Library get(Context c) {
        if (instance == null) instance = new Library(c.getApplicationContext());
        return instance;
    }

    private final SharedPreferences prefs;

    private Library(Context c) {
        super(c, "stash.db", null, 1);
        prefs = c.getSharedPreferences("stash", Context.MODE_PRIVATE);
        // Fetch every record once more, to learn when older things were archived.
        if (!prefs.getBoolean("archive_dates", false)) prefs.edit().putLong("cursor", 0).putBoolean("archive_dates", true).commit();
    }

    @Override public void onConfigure(SQLiteDatabase db) {
        // FULL makes each commit wait for the disk: "Saved" must survive even a dead battery.
        Cursor c = db.rawQuery("PRAGMA synchronous = FULL", null);
        c.moveToFirst(); c.close();
    }
    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE records (id TEXT PRIMARY KEY, data TEXT NOT NULL)");
        db.execSQL("CREATE TABLE content (id TEXT PRIMARY KEY, html TEXT NOT NULL, at INTEGER NOT NULL)");
        db.execSQL("CREATE TABLE outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, op TEXT NOT NULL)");
        db.execSQL("CREATE TABLE tries (id TEXT PRIMARY KEY, n INTEGER NOT NULL, at INTEGER NOT NULL)");
    }
    @Override public void onUpgrade(SQLiteDatabase db, int from, int to) { }

    // ---- changes ----

    /** Stores a change and queues it for the server in one transaction. Throws if it was not stored. */
    void apply(JSONObject op) throws JSONException {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            String id = op.getString("id");
            JSONObject record = record(db, id);
            if (record == null) record = new JSONObject().put("id", id);
            merge(record, op);
            putRecord(db, record);
            JSONObject queued = new JSONObject(op.toString());
            if (op.has("html")) {
                putContent(db, id, op.getString("html"), op.getLong("at"));
                queued.remove("html"); // read from the content table when sending
            }
            ContentValues v = new ContentValues();
            v.put("id", id); v.put("op", queued.toString());
            db.insertOrThrow("outbox", null, v);
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
    }

    private static void merge(JSONObject record, JSONObject op) throws JSONException {
        String type = op.getString("type");
        record.put("type", type.equals("content") ? "item" : type);
        JSONObject set = op.getJSONObject("set");
        for (Iterator<String> it = set.keys(); it.hasNext(); ) { String k = it.next(); record.put(k, set.get(k)); }
        if (type.equals("content")) record.put("content_at", op.getLong("at"));
        // The day it was read, for the stats page. The server and the web page work it out in the same way.
        if (set.has("archived") && !set.has("archived_at")) record.put("archived_at", set.optInt("archived") != 0 ? op.getLong("at") : 0);
    }

    /** Saves whatever another app shared. Returns the item's id. */
    String saveShared(String text, String subject) throws JSONException {
        long now = System.currentTimeMillis();
        String url = UrlTools.find(text);
        String clean = UrlTools.normalize(url);
        JSONObject set = new JSONObject().put("saved_at", now).put("deleted", 0).put("archived", 0);
        String id;
        String hint = subject == null ? "" : subject.trim();
        if (clean != null) {
            id = UrlTools.idFor(clean);
            set.put("url", url).put("kind", UrlTools.isTweet(url) ? "tweet" : "article");
            if (hint.isEmpty()) {
                String rest = text.replace(url, "").trim();
                if (rest.length() > 3) hint = rest;
            }
        } else {
            String body = text == null ? "" : text.trim();
            if (body.isEmpty() && hint.isEmpty()) throw new JSONException("Nothing to save");
            id = UrlTools.idFor("text:" + body + hint);
            set.put("url", "").put("kind", "text");
            if (hint.isEmpty() || body.length() > hint.length()) hint = body;
        }
        if (!hint.isEmpty()) set.put("hint", hint.length() > 4000 ? hint.substring(0, 4000) : hint);
        apply(new JSONObject().put("type", "item").put("id", id).put("at", now).put("set", set));
        getWritableDatabase().delete("tries", "id = ?", new String[]{id});
        return id;
    }

    void update(String id, String field, Object value) throws JSONException {
        apply(new JSONObject().put("type", "item").put("id", id).put("at", System.currentTimeMillis())
                .put("set", new JSONObject().put(field, value)));
    }

    // ---- reading ----

    private static JSONObject record(SQLiteDatabase db, String id) throws JSONException {
        try (Cursor c = db.rawQuery("SELECT data FROM records WHERE id = ?", new String[]{id})) {
            return c.moveToFirst() ? new JSONObject(c.getString(0)) : null;
        }
    }
    JSONObject record(String id) throws JSONException { return record(getReadableDatabase(), id); }

    /** All records as a JSON array. */
    String snapshot() {
        StringBuilder out = new StringBuilder("[");
        try (Cursor c = getReadableDatabase().rawQuery("SELECT data FROM records", null)) {
            while (c.moveToNext()) { if (out.length() > 1) out.append(','); out.append(c.getString(0)); }
        }
        return out.append(']').toString();
    }

    /** Read in pieces, because Android refuses to return a row of more than about 2 MB at once. */
    String content(String id) {
        StringBuilder out = new StringBuilder();
        final int step = 250_000;
        for (int from = 1; ; from += step) {
            try (Cursor c = getReadableDatabase().rawQuery("SELECT substr(html, " + from + ", " + step + ") FROM content WHERE id = ?", new String[]{id})) {
                if (!c.moveToFirst()) return null;
                String part = c.getString(0);
                if (part == null || part.isEmpty()) break;
                out.append(part);
            }
        }
        return out.toString();
    }

    int pending() { return count("SELECT COUNT(*) FROM outbox"); }
    private int count(String sql) {
        try (Cursor c = getReadableDatabase().rawQuery(sql, null)) { return c.moveToFirst() ? c.getInt(0) : 0; }
    }

    // ---- syncing ----

    static final class Queued { long seq; JSONObject op; }

    List<Queued> outbox() throws JSONException {
        List<Queued> out = new ArrayList<>();
        int size = 0;
        try (Cursor c = getReadableDatabase().rawQuery("SELECT seq, id, op FROM outbox ORDER BY seq LIMIT 100", null)) {
            while (c.moveToNext()) {
                Queued q = new Queued();
                q.seq = c.getLong(0);
                q.op = new JSONObject(c.getString(2));
                if (q.op.getString("type").equals("content")) {
                    String html = content(c.getString(1));
                    q.op.put("html", html == null ? "" : html);
                    size += html == null ? 0 : html.length();
                }
                if (!out.isEmpty() && size > 1_500_000) break;
                out.add(q);
            }
        }
        return out;
    }

    /** Takes in the server's answer, keeping any change made here since the request left. */
    void received(List<Queued> sent, JSONArray records, long cursor) throws JSONException {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            for (Queued q : sent) db.delete("outbox", "seq = ?", new String[]{String.valueOf(q.seq)});
            for (int i = 0; i < records.length(); i++) {
                JSONObject record = records.getJSONObject(i);
                try (Cursor c = db.rawQuery("SELECT op FROM outbox WHERE id = ? ORDER BY seq", new String[]{record.getString("id")})) {
                    while (c.moveToNext()) merge(record, new JSONObject(c.getString(0)));
                }
                putRecord(db, record);
            }
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
        prefs.edit().putLong("cursor", cursor).commit();
    }

    /** Items whose text exists on the server but not yet (or not in its newest form) here. */
    List<JSONObject> contentToDownload() throws JSONException {
        List<JSONObject> out = new ArrayList<>();
        for (JSONObject r : items()) {
            long at = r.optLong("content_at");
            if (at > 0 && at > contentAt(r.getString("id"))) out.add(r);
        }
        return out;
    }
    /** Items nobody has fetched the text of. Gives up after four tries unless asked again. */
    List<JSONObject> contentToExtract() throws JSONException {
        List<JSONObject> out = new ArrayList<>();
        for (JSONObject r : items()) {
            if (r.optLong("content_at") > 0 || r.optString("url").isEmpty()) continue;
            if (count("SELECT n FROM tries WHERE id = '" + r.getString("id").replace("'", "''") + "'") < 4) out.add(r);
        }
        return out;
    }
    private List<JSONObject> items() throws JSONException {
        List<JSONObject> out = new ArrayList<>();
        JSONArray all = new JSONArray(snapshot());
        for (int i = 0; i < all.length(); i++) {
            JSONObject r = all.getJSONObject(i);
            if (r.optString("type").equals("item") && r.optInt("deleted") == 0) out.add(r);
        }
        return out;
    }
    private long contentAt(String id) {
        try (Cursor c = getReadableDatabase().rawQuery("SELECT at FROM content WHERE id = ?", new String[]{id})) { return c.moveToFirst() ? c.getLong(0) : 0; }
    }
    void tried(String id) {
        getWritableDatabase().execSQL("INSERT OR REPLACE INTO tries (id, n, at) VALUES (?1, COALESCE((SELECT n FROM tries WHERE id = ?1), 0) + 1, ?2)", new Object[]{id, System.currentTimeMillis()});
    }
    void retry(String id) { getWritableDatabase().delete("tries", "id = ?", new String[]{id}); }
    void storeContent(String id, String html, long at) { putContent(getWritableDatabase(), id, html, at); }

    private static void putRecord(SQLiteDatabase db, JSONObject r) throws JSONException {
        ContentValues v = new ContentValues();
        v.put("id", r.getString("id")); v.put("data", r.toString());
        db.insertWithOnConflict("records", null, v, SQLiteDatabase.CONFLICT_REPLACE);
    }
    private static void putContent(SQLiteDatabase db, String id, String html, long at) {
        ContentValues v = new ContentValues();
        v.put("id", id); v.put("html", html); v.put("at", at);
        db.insertWithOnConflict("content", null, v, SQLiteDatabase.CONFLICT_REPLACE);
    }

    // ---- connection ----

    String serverUrl() { return prefs.getString("url", ""); }
    String key() { return prefs.getString("key", ""); }
    long cursor() { return prefs.getLong("cursor", 0); }

    /** Pointing at a different server sends the whole library there, not only new changes. */
    void connect(String url, String key) throws JSONException {
        boolean moved = !url.equals(serverUrl());
        prefs.edit().putString("url", url).putString("key", key).putLong("cursor", 0).commit();
        if (!moved) return;
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            db.delete("outbox", null, null);
            JSONArray all = new JSONArray(snapshot());
            for (int i = 0; i < all.length(); i++) {
                JSONObject r = all.getJSONObject(i);
                String id = r.getString("id");
                long content = r.optLong("content_at");
                String type = r.getString("type");
                JSONObject set = new JSONObject(r.toString());
                set.remove("id"); set.remove("type"); set.remove("content_at");
                boolean hasText = type.equals("item") && content > 0 && contentAt(id) > 0;
                JSONObject op = new JSONObject().put("type", hasText ? "content" : type).put("id", id)
                        .put("at", hasText ? content : r.optLong("saved_at", r.optLong("created_at", 1))).put("set", set);
                ContentValues v = new ContentValues();
                v.put("id", id); v.put("op", op.toString());
                db.insertOrThrow("outbox", null, v);
            }
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
    }
}
