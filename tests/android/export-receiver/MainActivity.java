package dev.housesignal.exportcheck;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.widget.TextView;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.regex.Pattern;

/** Local-only ACTION_SEND receiver, used solely for explicit native export acceptance. */
public final class MainActivity extends Activity {
    private static final String AUTHORITY = "dev.housesignal.app.SharingFileProvider";
    private static final Pattern NAME = Pattern.compile("house-signal-export-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.json");

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        TextView result = new TextView(this);
        result.setTextSize(22); result.setPadding(24, 48, 24, 24);
        setContentView(result);
        // Do not process a second intent after recreation or mistake an older capture for success.
        if (state != null) { result.setText("NOT RUN: Reopen the share chooser for a new check."); return; }
        try {
            capture(getIntent());
            result.setText("PASS: Fixture export received.\nCredentials included: false.\nSaved in private test storage.");
        } catch (Exception error) {
            // Never log exception messages: provider errors and JSON input can contain private data.
            result.setText("FAIL: Export was not captured.\nCheck the private test setup and fixture contract.");
        }
    }

    @SuppressWarnings("deprecation")
    private void capture(Intent intent) throws Exception {
        require(Intent.ACTION_SEND.equals(intent.getAction()));
        require("application/json".equals(intent.getType()));
        require((intent.getFlags() & Intent.FLAG_GRANT_READ_URI_PERMISSION) != 0);
        Object stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        require(stream instanceof Uri); Uri uri = (Uri) stream;
        require("content".equals(uri.getScheme()) && AUTHORITY.equals(uri.getAuthority()));
        require(uri.getQuery() == null && uri.getFragment() == null && NAME.matcher(uri.getLastPathSegment() == null ? "" : uri.getLastPathSegment()).matches());
        ClipData clip = intent.getClipData();
        if (clip != null) {
            require(clip.getItemCount() == 1 && uri.equals(clip.getItemAt(0).getUri()));
        }
        require("application/json".equals(getContentResolver().getType(uri)));
        try (Cursor info = getContentResolver().query(uri, new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, null, null, null)) {
            require(info != null && info.moveToFirst());
            require(NAME.matcher(info.getString(0)).matches());
            require(!info.isNull(1) && info.getLong(1) > 0 && info.getLong(1) <= ExportValidator.MAX_BYTES);
            require(!info.moveToNext());
        }
        File destination = new File(getFilesDir(), "captured-export.json");
        require(!destination.exists()); // Explicit cleanup is required before another capture.
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (InputStream input = getContentResolver().openInputStream(uri)) {
            require(input != null); byte[] chunk = new byte[8192]; int count;
            while ((count = input.read(chunk)) != -1) {
                require(count > 0 && bytes.size() + count <= ExportValidator.MAX_BYTES);
                bytes.write(chunk, 0, count);
            }
        }
        byte[] original = bytes.toByteArray();
        ExportValidator.validate(original, BuildConfig.FIXTURE_ID, BuildConfig.FIXTURE_NAME);
        require(destination.createNewFile());
        boolean complete = false;
        try {
            try (FileOutputStream output = new FileOutputStream(destination)) {
                output.write(original); output.getFD().sync();
            }
            complete = true;
        } finally {
            if (!complete && !destination.delete()) throw new IllegalStateException("Private capture cleanup failed.");
        }
    }

    private static void require(boolean condition) {
        if (!condition) throw new IllegalArgumentException("Export did not meet the receiver contract.");
    }
}
