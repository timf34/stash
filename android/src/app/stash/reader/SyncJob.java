package app.stash.reader;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Build;
import android.util.Log;

import org.json.JSONObject;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/** Sends, receives and fetches article text. Android runs it when there is a connection, and again if it fails. */
public class SyncJob extends JobService {
    private static final int NOW = 1, REGULAR = 2;
    interface Listener { void changed(); void state(String state, String error); }
    static volatile Listener listener;

    static void now(Context c) {
        try {
            JobScheduler js = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            JobInfo.Builder b = new JobInfo.Builder(NOW, new ComponentName(c, SyncJob.class))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY);
            if (Build.VERSION.SDK_INT >= 31) b.setExpedited(true);
            else b.setMinimumLatency(0).setOverrideDeadline(1000);
            b.setPersisted(Build.VERSION.SDK_INT < 31);
            if (js.schedule(b.build()) != JobScheduler.RESULT_SUCCESS) js.schedule(plain(c));
            boolean regular = false;
            for (JobInfo j : js.getAllPendingJobs()) if (j.getId() == REGULAR) regular = true;
            if (!regular) js.schedule(new JobInfo.Builder(REGULAR, new ComponentName(c, SyncJob.class))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPeriodic(3 * 3600_000L).setPersisted(true).build());
        } catch (Exception e) { Log.e("Stash", "could not schedule", e); } // the regular job or opening the app will catch up
    }
    private static JobInfo plain(Context c) {
        return new JobInfo.Builder(NOW, new ComponentName(c, SyncJob.class)).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true).build();
    }

    private volatile boolean stopped;

    @Override public boolean onStartJob(final JobParameters params) {
        stopped = false;
        new Thread("stash-sync") { @Override public void run() {
            boolean ok = work(SyncJob.this);
            if (!stopped) jobFinished(params, !ok);
        } }.start();
        return true;
    }
    @Override public boolean onStopJob(JobParameters params) { stopped = true; return true; }

    private static final Object LOCK = new Object();

    /** Returns false when it should be tried again later. */
    static boolean work(Context c) {
        synchronized (LOCK) {
            Library lib = Library.get(c);
            Extractor extractor = null;
            tell("busy", "");
            boolean ok = true;
            String error = "";
            try {
                recover(c, lib);
                try { Net.sync(lib); } catch (Net.RefusedException e) { error = e.getMessage() + " Check it in Settings."; }
                catch (Exception e) { Log.w("Stash", "sync", e); ok = false; error = "Can\u2019t reach your server. Changes are safe on this phone."; }
                changed();
                if (ok && error.isEmpty() && !lib.serverUrl().isEmpty()) {
                    for (JSONObject item : lib.contentToDownload()) {
                        try { Net.download(lib, item); changed(); } catch (Exception e) { Log.w("Stash", "download", e); ok = false; }
                    }
                }
                boolean fetched = false;
                for (JSONObject item : lib.contentToExtract()) {
                    if (extractor == null) extractor = new Extractor(c);
                    try { extractor.extract(lib, item); } catch (Exception e) { Log.w("Stash", "extract", e); ok = false; }
                    fetched = true;
                    changed();
                }
                if (fetched && error.isEmpty()) Net.sync(lib);
            } catch (Exception e) {
                Log.w("Stash", "work", e);
                ok = false;
            } finally { if (extractor != null) extractor.close(); }
            tell("idle", error);
            return ok;
        }
    }
    private static void recover(Context c, Library lib) throws Exception {
        File[] files = new File(c.getFilesDir(), "unsaved").listFiles();
        if (files == null) return;
        for (File f : files) {
            String all = new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8);
            int cut = all.indexOf('\n');
            lib.saveShared(all.substring(cut + 1), all.substring(0, cut));
            f.delete();
        }
    }
    private static void changed() { Listener l = listener; if (l != null) l.changed(); }
    private static void tell(String s, String e) { Listener l = listener; if (l != null) l.state(s, e); }
}
