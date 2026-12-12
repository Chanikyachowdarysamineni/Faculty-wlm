package com.vignan.csefaculty;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

public class MainActivity extends BridgeActivity {
    private WebView printWebViewRef;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) == 0) {
            WebView.setWebContentsDebuggingEnabled(false);
        }

        // Apply safe system bar + IME insets for Android 15/16 (targetSdk 36) edge-to-edge enforcement
        View contentView = findViewById(android.R.id.content);
        if (contentView != null) {
            contentView.setBackgroundColor(0xFF0D0D0D);
            ViewCompat.setOnApplyWindowInsetsListener(contentView, (v, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.ime()
                );
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsetsCompat.CONSUMED;
            });
        }

        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().addJavascriptInterface(new AndroidExportBridge(), "AndroidExporter");
        }
    }

    private final class AndroidExportBridge {
        @JavascriptInterface
        public String saveAndShareFile(String base64Data, String rawFileName, String mimeType) {
            try {
                if (base64Data == null || base64Data.isEmpty()) {
                    return "ERROR:Empty export payload";
                }

                String cleanName = (rawFileName == null || rawFileName.trim().isEmpty())
                    ? "export_" + System.currentTimeMillis()
                    : rawFileName.replaceAll("[^a-zA-Z0-9._-]", "_");
                String safeMime = (mimeType == null || mimeType.trim().isEmpty())
                    ? "application/octet-stream"
                    : mimeType;

                byte[] bytes = Base64.decode(base64Data, Base64.DEFAULT);

                // 1. Save into cache/exports/ for FileProvider sharing across all Android API levels
                File exportDir = new File(getCacheDir(), "exports");
                if (!exportDir.exists()) {
                    exportDir.mkdirs();
                }
                File cacheFile = new File(exportDir, cleanName);
                try (FileOutputStream fos = new FileOutputStream(cacheFile)) {
                    fos.write(bytes);
                    fos.flush();
                }

                // 2. Also save into public Downloads/CSE Faculty Work on Android 10+ (scoped storage, no permission prompt)
                boolean savedToPublicDownloads = false;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    try {
                        ContentValues values = new ContentValues();
                        values.put(MediaStore.Downloads.DISPLAY_NAME, cleanName);
                        values.put(MediaStore.Downloads.MIME_TYPE, safeMime);
                        values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/CSE Faculty Work");
                        ContentResolver resolver = getContentResolver();
                        Uri downloadUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                        if (downloadUri != null) {
                            try (OutputStream os = resolver.openOutputStream(downloadUri)) {
                                if (os != null) {
                                    os.write(bytes);
                                    os.flush();
                                    savedToPublicDownloads = true;
                                }
                            }
                        }
                    } catch (Exception ignored) {
                        // Fall back smoothly to FileProvider share sheet below
                    }
                }

                final Uri shareUri = FileProvider.getUriForFile(
                    MainActivity.this,
                    getPackageName() + ".fileprovider",
                    cacheFile
                );
                final boolean publicSaved = savedToPublicDownloads;

                runOnUiThread(() -> {
                    String msg = publicSaved
                        ? "Saved to Downloads/CSE Faculty Work/" + cleanName
                        : "Export ready: " + cleanName;
                    Toast.makeText(MainActivity.this, msg, Toast.LENGTH_LONG).show();

                    Intent shareIntent = new Intent(Intent.ACTION_SEND);
                    shareIntent.setType(safeMime);
                    shareIntent.putExtra(Intent.EXTRA_STREAM, shareUri);
                    shareIntent.putExtra(Intent.EXTRA_SUBJECT, cleanName);
                    shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

                    Intent chooser = Intent.createChooser(shareIntent, "Open or Share " + cleanName);
                    chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivity(chooser);
                });

                return "OK";
            } catch (Exception ex) {
                runOnUiThread(() -> Toast.makeText(
                    MainActivity.this,
                    "Export failed: " + ex.getMessage(),
                    Toast.LENGTH_LONG
                ).show());
                return "ERROR:" + ex.getMessage();
            }
        }

        @JavascriptInterface
        public void printHtml(String htmlContent, String jobName) {
            final String safeJob = (jobName == null || jobName.trim().isEmpty())
                ? "Workload Forms"
                : jobName.trim();

            runOnUiThread(() -> {
                try {
                    WebView printWebView = new WebView(MainActivity.this);
                    printWebView.setWebViewClient(new WebViewClient() {
                        @Override
                        public void onPageFinished(WebView view, String url) {
                            PrintManager printManager = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                            if (printManager != null) {
                                PrintDocumentAdapter adapter = view.createPrintDocumentAdapter(safeJob);
                                printManager.print(safeJob, adapter, new PrintAttributes.Builder().build());
                            }
                            printWebViewRef = null;
                        }
                    });
                    printWebViewRef = printWebView;
                    printWebView.loadDataWithBaseURL(null, htmlContent, "text/html", "UTF-8", null);
                } catch (Exception ex) {
                    Toast.makeText(MainActivity.this, "Print unavailable: " + ex.getMessage(), Toast.LENGTH_LONG).show();
                }
            });
        }
    }
}
