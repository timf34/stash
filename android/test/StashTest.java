package app.stash.reader;

import static org.junit.Assert.*;

import android.content.*;
import android.os.SystemClock;
import android.view.*;
import android.widget.*;
import org.json.*;
import org.junit.*;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import java.nio.file.*;
import java.util.List;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 27, manifest = Config.NONE)
public class StashTest {
    Library lib;
    static final String SERVER = System.getenv("STASH_URL"), KEY = System.getenv("STASH_KEY");

    @Before public void open() throws Exception {
        java.lang.reflect.Field f = Library.class.getDeclaredField("instance"); f.setAccessible(true); f.set(null, null);
        lib = Library.get(RuntimeEnvironment.application);
    }
    static Intent share(String text, String subject) {
        return new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text).putExtra(Intent.EXTRA_SUBJECT, subject);
    }
    static JSONObject only(Library l) throws Exception { JSONArray a = new JSONArray(l.snapshot()); assertEquals(1, a.length()); return a.getJSONObject(0); }

    @Test public void linksMatchTheWebApp() throws Exception {
        JSONArray cases = new JSONArray(new String(Files.readAllBytes(Paths.get(System.getenv("STASH_DIR"), "tests/urls.json")), "UTF-8"));
        for (int i = 0; i < cases.length(); i++) {
            JSONArray c = cases.getJSONArray(i);
            assertEquals(c.getString(0), c.isNull(1) ? null : c.getString(1), UrlTools.normalize(c.getString(0)));
        }
        assertEquals("https://a.com/b", UrlTools.find("Read this: https://a.com/b."));
        assertEquals("https://a.com/b_(c)", UrlTools.find("(see https://a.com/b_(c)"));
    }

    @Test public void savedBeforeAnythingIsShown() throws Exception {
        ActivityController<ShareActivity> c = Robolectric.buildActivity(ShareActivity.class, share("Great essay https://example.com/essay?utm_source=x", "An essay"));
        c.create(); // not started, not resumed, not drawn
        JSONObject r = only(lib);
        assertEquals("https://example.com/essay?utm_source=x", r.getString("url"));
        assertEquals("An essay", r.getString("hint"));
        assertEquals(1, lib.pending());
    }

    @Test public void tappingOutsideClosesAtOnceAndKeepsTheSave() throws Exception {
        ShareActivity a = Robolectric.buildActivity(ShareActivity.class, share("https://x.com/a/status/12?s=20", null)).create().start().resume().get();
        int flags = a.getWindow().getAttributes().flags;
        assertTrue("touches outside reach the app below", (flags & WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL) != 0);
        assertTrue((flags & WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH) != 0);
        assertFalse(a.isFinishing());
        a.onTouchEvent(MotionEvent.obtain(0, 0, MotionEvent.ACTION_OUTSIDE, 0, 0, 0));
        assertTrue(a.isFinishing());
        assertEquals("tweet", only(lib).getString("kind"));
    }

    @Test public void closesByItself() throws Exception {
        ShareActivity a = Robolectric.buildActivity(ShareActivity.class, share("https://example.com/z", null)).create().start().resume().get();
        Robolectric.getForegroundThreadScheduler().advanceBy(ShareActivity.SHOWN_FOR_MS + 50, java.util.concurrent.TimeUnit.MILLISECONDS);
        assertTrue(a.isFinishing());
    }

    @Test public void favouriteFromTheCardAndSaveTwice() throws Exception {
        ShareActivity a = Robolectric.buildActivity(ShareActivity.class, share("https://example.com/f", null)).create().start().resume().get();
        LinearLayout card = (LinearLayout) ((ViewGroup) a.findViewById(android.R.id.content)).getChildAt(0);
        assertEquals("Saved", ((TextView) card.getChildAt(0)).getText().toString());
        card.getChildAt(1).performClick();
        assertEquals(1, only(lib).getInt("fav"));
        lib.update(only(lib).getString("id"), "archived", 1);
        lib.saveShared("http://www.example.com/f/?utm_campaign=q", null);
        assertEquals("saving again brings it back", 0, only(lib).getInt("archived"));
        assertEquals("and keeps the favourite", 1, only(lib).getInt("fav"));
    }

    @Test public void brokenDatabaseStillKeepsTheLink() throws Exception {
        lib.getWritableDatabase().execSQL("DROP TABLE outbox");
        ShareActivity a = Robolectric.buildActivity(ShareActivity.class, share("https://example.com/lost", "Title")).create().start().resume().get();
        assertEquals("[]", lib.snapshot());
        java.io.File[] kept = new java.io.File(a.getFilesDir(), "unsaved").listFiles();
        assertEquals(1, kept.length);
        lib.getWritableDatabase().execSQL("CREATE TABLE outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, op TEXT NOT NULL)");
        java.lang.reflect.Method m = SyncJob.class.getDeclaredMethod("recover", Context.class, Library.class); m.setAccessible(true);
        m.invoke(null, a, lib);
        assertEquals("https://example.com/lost", only(lib).getString("url"));
        assertEquals(0, new java.io.File(a.getFilesDir(), "unsaved").listFiles().length);
    }

    @Test public void theChosenColourIsThereFromTheStart() throws Exception {
        MainActivity a = Robolectric.buildActivity(MainActivity.class, new Intent()).create().get();
        a.new Bridge().look("black", "#000000", true);
        a.new Bridge().look("cream", "not a colour", false);
        assertEquals(0xFF000000, a.getWindow().getStatusBarColor());
        MainActivity next = Robolectric.buildActivity(MainActivity.class, new Intent()).create().get(); // before any page has loaded
        int bars = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        assertEquals(0xFF000000, next.getWindow().getStatusBarColor());
        assertEquals("light icons on a dark bar", 0, next.getWindow().getDecorView().getSystemUiVisibility() & bars);
        next.new Bridge().look("cream", "#f6ecd6", false);
        assertEquals(0xFFF6ECD6, next.getWindow().getNavigationBarColor());
        assertEquals("dark icons on a light bar", bars, next.getWindow().getDecorView().getSystemUiVisibility() & bars);
        assertFalse(next.new Bridge().night());
    }

    @Test public void plainTextIsKeptToo() throws Exception {
        lib.saveShared("A thought worth keeping", null);
        assertEquals("text", only(lib).getString("kind"));
    }

    @Test public void archivingNotesTheDay() throws Exception {
        String id = lib.saveShared("https://example.com/day", null);
        long before = System.currentTimeMillis();
        lib.update(id, "archived", 1);
        long day = only(lib).getLong("archived_at");
        assertTrue(day >= before && day <= System.currentTimeMillis());
        lib.update(id, "archived", 0);
        assertEquals(0, only(lib).getLong("archived_at"));
        lib.apply(new JSONObject().put("type", "item").put("id", id).put("at", day + 9).put("set", new JSONObject().put("archived", 1).put("archived_at", day)));
        assertEquals("undo keeps the old day", day, only(lib).getLong("archived_at"));

        // The day survives moving to a server, which sends one change per item, dated when it was saved.
        lib.connect(SERVER, KEY);
        Net.sync(lib);
        assertEquals(day, lib.record(id).getLong("archived_at"));

        // An app updated from before this existed asks for everything once more, and only once.
        android.content.SharedPreferences p = RuntimeEnvironment.application.getSharedPreferences("stash", 0);
        assertTrue(lib.cursor() > 0);
        p.edit().remove("archive_dates").commit();
        open(); assertEquals(0, lib.cursor());
        Net.sync(lib); long cursor = lib.cursor(); assertTrue(cursor > 0);
        open(); assertEquals(cursor, lib.cursor());
    }

    @Test public void howLongASaveTakes() throws Exception {
        lib.saveShared("https://example.com/warm", null);
        long t = System.nanoTime();
        for (int i = 0; i < 200; i++) lib.saveShared("https://example.com/n" + i, "Title " + i);
        System.out.println("SAVE_MS " + (System.nanoTime() - t) / 200 / 1e6);
    }

    @Test public void syncsBothWaysWithTheRealServer() throws Exception {
        String tag = "s" + System.nanoTime();
        String id = lib.saveShared("https://example.com/" + tag, "From phone");
        StringBuilder big = new StringBuilder("<p>");
        for (int i = 0; i < 60000; i++) big.append("caf\u00e9 \ud83d\udcda text ");
        big.append("</p>");
        lib.apply(new JSONObject().put("type", "content").put("id", id).put("at", System.currentTimeMillis())
                .put("set", new JSONObject().put("title", "Full title").put("status", "ok")).put("html", big.toString()));
        assertEquals("long articles come back whole", big.toString(), lib.content(id));
        lib.connect(SERVER, KEY); // connecting after saving: the backlog must go up
        Net.sync(lib);
        assertEquals(0, lib.pending());

        // A second, empty phone
        RuntimeEnvironment.application.deleteDatabase("stash.db");
        RuntimeEnvironment.application.getSharedPreferences("stash", 0).edit().clear().commit();
        open();
        lib.connect(SERVER, KEY);
        Net.sync(lib);
        JSONObject got = lib.record(id);
        assertEquals("Full title", got.getString("title"));
        assertEquals("From phone", got.getString("hint"));
        boolean listed = false;
        for (JSONObject r : lib.contentToDownload()) if (r.getString("id").equals(id)) { listed = true; Net.download(lib, r); }
        assertTrue(listed);
        assertEquals(big.toString(), lib.content(id));
        for (JSONObject r : lib.contentToDownload()) assertNotEquals("not downloaded again", id, r.getString("id"));

        // Tags travel like everything else
        lib.apply(new JSONObject().put("type", "tag").put("id", "tag-" + tag).put("at", System.currentTimeMillis()).put("set", new JSONObject().put("name", "Opus 5").put("deleted", 0)));
        lib.update(id, "tag:tag-" + tag, 1);
        Net.sync(lib);
        lib.connect(SERVER + "/", KEY); // a different address: everything is sent and fetched again
        lib.connect(SERVER, KEY);
        Net.sync(lib);
        assertEquals("Opus 5", lib.record("tag-" + tag).getString("name"));
        assertEquals(1, lib.record(id).getInt("tag:tag-" + tag));

        // A change made here while the answer was on its way is kept
        List<Library.Queued> none = lib.outbox();
        lib.update(id, "note", "mine");
        lib.received(none, new JSONArray().put(new JSONObject(got.toString()).put("note", "older").put("fav", 1)), lib.cursor());
        assertEquals("mine", lib.record(id).getString("note"));
        assertEquals(1, lib.record(id).getInt("fav"));
        Net.sync(lib);
    }

    @Test public void wrongKeyAndNoServer() throws Exception {
        lib.saveShared("https://example.com/k", null);
        lib.connect(SERVER, "wrong-key-wrong-key");
        try { Net.sync(lib); fail(); } catch (Net.RefusedException expected) { }
        lib.connect("http://127.0.0.1:9", KEY);
        try { Net.sync(lib); fail(); } catch (java.io.IOException expected) { }
        assertEquals("nothing is lost", 1, lib.pending());
    }
}
