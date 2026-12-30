package app.stash.reader;

import android.app.Activity;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

/**
 * What the share sheet opens. The link is on disk before anything is drawn, so by the time the card
 * is visible there is nothing left to wait for. The card is a small window at the bottom: touches
 * anywhere else go straight to the app underneath and also close it.
 */
public class ShareActivity extends Activity {
    static final long SHOWN_FOR_MS = 1600;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable close = new Runnable() { @Override public void run() { finish(); } };
    static volatile boolean showing;
    private String id;
    private boolean favourite;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        showing = true;
        Intent intent = getIntent();
        CharSequence chars = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        String text = chars == null ? null : chars.toString();
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        if (subject == null) subject = intent.getStringExtra(Intent.EXTRA_TITLE);

        String message = "Saved";
        boolean saved = true;
        if (state != null) {
            id = state.getString("id"); // recreated, already saved
            favourite = state.getBoolean("favourite");
        } else {
            try {
                id = Library.get(this).saveShared(text, subject);
            } catch (Throwable e) {
                Log.e("Stash", "save failed", e);
                saved = keepInFile(this, text, subject);
                message = saved ? "Saved" : "Couldn\u2019t save this";
            }
        }
        show(message, saved);
        if (saved) {
            SyncJob.now(this);
            handler.postDelayed(close, SHOWN_FOR_MS);
        } else handler.postDelayed(close, 6000);
    }

    /** Last resort when the database can't be written. SyncJob picks these up. */
    static boolean keepInFile(Activity a, String text, String subject) {
        if (text == null || text.trim().isEmpty()) return false;
        File dir = new File(a.getFilesDir(), "unsaved");
        dir.mkdirs();
        try (FileOutputStream out = new FileOutputStream(new File(dir, System.nanoTime() + ".txt"))) {
            out.write((subject == null ? "" : subject.replace('\n', ' ')).getBytes(StandardCharsets.UTF_8));
            out.write('\n');
            out.write(text.getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
            return true;
        } catch (Exception e) { return false; }
    }

    private void show(String message, boolean saved) {
        Window w = getWindow();
        w.requestFeature(Window.FEATURE_NO_TITLE);
        w.addFlags(WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL | WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH);
        w.clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);

        boolean dark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        int ink = dark ? 0xFF17201D : 0xFFF6F8F7;
        LinearLayout card = new LinearLayout(this);
        card.setGravity(Gravity.CENTER_VERTICAL);
        card.setPadding(dp(20), dp(4), dp(6), dp(4));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(dark ? 0xFFDFE6E3 : 0xFF17201D);
        bg.setCornerRadius(dp(16));
        card.setBackground(bg);
        TextView label = text(message, ink);
        label.setPadding(0, 0, dp(12), 0);
        card.addView(label, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        if (saved && id != null) {
            final TextView star = button(favourite ? "\u2605 Favourite" : "\u2606 Favourite", ink);
            star.setOnClickListener(new View.OnClickListener() {
                @Override public void onClick(View v) {
                    try {
                        Library.get(ShareActivity.this).update(id, "fav", favourite ? 0 : 1);
                        favourite = !favourite;
                        star.setText(favourite ? "\u2605 Favourite" : "\u2606 Favourite");
                        SyncJob.now(ShareActivity.this);
                    } catch (Exception e) { star.setText("Not changed"); }
                    linger();
                }
            });
            card.addView(star);
            TextView open = button("Open", ink);
            open.setOnClickListener(new View.OnClickListener() {
                @Override public void onClick(View v) {
                    startActivity(new Intent(ShareActivity.this, MainActivity.class).putExtra("item", id).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                    finish();
                }
            });
            card.addView(open);
        }
        setContentView(card);

        WindowManager.LayoutParams lp = w.getAttributes();
        lp.gravity = Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL;
        lp.width = Math.min(getResources().getDisplayMetrics().widthPixels - dp(24), dp(420));
        lp.height = WindowManager.LayoutParams.WRAP_CONTENT;
        lp.y = dp(28);
        w.setAttributes(lp);
        w.setBackgroundDrawableResource(android.R.color.transparent);
    }
    private void linger() { handler.removeCallbacks(close); handler.postDelayed(close, SHOWN_FOR_MS); }
    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }
    private TextView text(String s, int color) {
        TextView t = new TextView(this);
        t.setText(s); t.setTextColor(color); t.setTextSize(16);
        return t;
    }
    private TextView button(String s, int color) {
        TextView t = text(s, color);
        t.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        t.setTextSize(14);
        t.setGravity(Gravity.CENTER);
        t.setMinHeight(dp(48));
        t.setPadding(dp(12), 0, dp(12), 0);
        t.setClickable(true);
        return t;
    }

    @Override public boolean onTouchEvent(MotionEvent e) {
        if (e.getAction() == MotionEvent.ACTION_OUTSIDE) { finish(); return true; }
        return super.onTouchEvent(e);
    }
    @Override protected void onSaveInstanceState(Bundle out) { out.putString("id", id); out.putBoolean("favourite", favourite); super.onSaveInstanceState(out); }
    @Override protected void onStop() { super.onStop(); finish(); }
    @Override protected void onDestroy() { showing = false; handler.removeCallbacks(close); super.onDestroy(); }
    @Override public void finish() { showing = false; super.finish(); overridePendingTransition(0, 0); }
}
