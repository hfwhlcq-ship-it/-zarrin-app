package com.zarrin.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.webkit.WebViewAssetLoader;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

public class MainActivity extends Activity {

    private static final int FILE_CHOOSER_REQUEST_CODE = 4107;
    private static final int BACKUP_CREATE_REQUEST_CODE = 4108;

    private WebView webView;
    private WebViewAssetLoader assetLoader;
    private ValueCallback<Uri[]> fileUploadCallback;
    private OutputStream backupOutputStream;
    private boolean backupPickerPending;
    private boolean backupWriteFailed;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);

        // Keep direct file access disabled. Bundled assets use WebViewAssetLoader.
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        WebView.setWebContentsDebuggingEnabled(false);
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
            settings.setSafeBrowsingEnabled(true);
        }

        assetLoader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public android.webkit.WebResourceResponse shouldInterceptRequest(
                    WebView view, WebResourceRequest request) {
                return assetLoader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String value = uri.toString();
                if (value.startsWith("https://appassets.androidplatform.net/") ||
                        value.startsWith("blob:https://appassets.androidplatform.net/")) {
                    return false;
                }
                if ("https".equalsIgnoreCase(uri.getScheme()) ||
                        "mailto".equalsIgnoreCase(uri.getScheme()) ||
                        "tel".equalsIgnoreCase(uri.getScheme())) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (Exception ignored) {
                        // Keep external navigation outside the trusted app WebView.
                    }
                }
                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(
                    WebView view,
                    ValueCallback<Uri[]> filePathCallback,
                    FileChooserParams fileChooserParams) {

                if (MainActivity.this.fileUploadCallback != null) {
                    MainActivity.this.fileUploadCallback.onReceiveValue(null);
                }
                MainActivity.this.fileUploadCallback = filePathCallback;

                try {
                    Intent chooserIntent = fileChooserParams.createIntent();
                    startActivityForResult(chooserIntent, FILE_CHOOSER_REQUEST_CODE);
                    return true;
                } catch (Exception error) {
                    MainActivity.this.fileUploadCallback = null;
                    filePathCallback.onReceiveValue(null);
                    return true;
                }
            }
        });

        webView.addJavascriptInterface(new BackupBridge(), "ZarrinBackupBridge");
        webView.loadUrl("https://appassets.androidplatform.net/assets/index.html");
        setContentView(webView);
    }

    private final class BackupBridge {
        @JavascriptInterface
        public void beginBackup(String requestedName) {
            runOnUiThread(() -> {
                synchronized (MainActivity.this) {
                    if (backupPickerPending || backupOutputStream != null) {
                        notifyBackupReady(false);
                        return;
                    }
                    backupPickerPending = true;
                    backupWriteFailed = false;
                }

                String safeName = requestedName == null
                        ? "zarrin-backup.json"
                        : requestedName.replaceAll("[^A-Za-z0-9._-]", "_");

                Intent createDocument = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                createDocument.addCategory(Intent.CATEGORY_OPENABLE);
                createDocument.setType("application/json");
                createDocument.putExtra(Intent.EXTRA_TITLE, safeName);

                try {
                    startActivityForResult(createDocument, BACKUP_CREATE_REQUEST_CODE);
                } catch (Exception error) {
                    synchronized (MainActivity.this) {
                        backupPickerPending = false;
                    }
                    notifyBackupReady(false);
                }
            });
        }

        @JavascriptInterface
        public boolean writeBackupChunk(String chunk) {
            synchronized (MainActivity.this) {
                if (backupOutputStream == null || backupWriteFailed || chunk == null ||
                        chunk.length() > 131072) {
                    return false;
                }
                try {
                    backupOutputStream.write(chunk.getBytes(StandardCharsets.UTF_8));
                    return true;
                } catch (IOException error) {
                    backupWriteFailed = true;
                    return false;
                }
            }
        }

        @JavascriptInterface
        public void finishBackup() {
            final boolean success;
            synchronized (MainActivity.this) {
                boolean result = backupOutputStream != null && !backupWriteFailed;
                if (backupOutputStream != null) {
                    try {
                        backupOutputStream.flush();
                        backupOutputStream.close();
                    } catch (IOException error) {
                        result = false;
                    }
                }
                backupOutputStream = null;
                backupWriteFailed = false;
                success = result;
            }
            runOnUiThread(() -> notifyBackupSaved(success));
        }

        @JavascriptInterface
        public void cancelBackup() {
            synchronized (MainActivity.this) {
                closeBackupStreamLocked();
                backupPickerPending = false;
            }
        }
    }

    private void notifyBackupReady(boolean ready) {
        if (webView != null) {
            webView.evaluateJavascript(
                    "if(window.onZarrinBackupReady){window.onZarrinBackupReady(" + ready + ");}",
                    null);
        }
    }

    private void notifyBackupSaved(boolean saved) {
        if (webView != null) {
            webView.evaluateJavascript(
                    "if(window.onZarrinBackupSaved){window.onZarrinBackupSaved(" + saved + ");}",
                    null);
        }
    }

    private void closeBackupStreamLocked() {
        if (backupOutputStream != null) {
            try {
                backupOutputStream.close();
            } catch (IOException ignored) {
            }
            backupOutputStream = null;
        }
        backupWriteFailed = false;
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_CHOOSER_REQUEST_CODE) {
            if (fileUploadCallback == null) {
                super.onActivityResult(requestCode, resultCode, data);
                return;
            }

            Uri[] results = null;
            if (resultCode == RESULT_OK && data != null) {
                ClipData clipData = data.getClipData();
                if (clipData != null) {
                    int count = clipData.getItemCount();
                    results = new Uri[count];
                    for (int i = 0; i < count; i++) {
                        results[i] = clipData.getItemAt(i).getUri();
                    }
                } else if (data.getData() != null) {
                    results = new Uri[] { data.getData() };
                }
            }

            fileUploadCallback.onReceiveValue(results);
            fileUploadCallback = null;
            return;
        }

        if (requestCode == BACKUP_CREATE_REQUEST_CODE) {
            boolean ready = false;
            synchronized (this) {
                backupPickerPending = false;
                closeBackupStreamLocked();
                if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                    try {
                        backupOutputStream = getContentResolver().openOutputStream(data.getData(), "w");
                        ready = backupOutputStream != null;
                    } catch (IOException error) {
                        closeBackupStreamLocked();
                    }
                }
            }
            notifyBackupReady(ready);
            return;
        }

        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    protected void onDestroy() {
        if (fileUploadCallback != null) {
            fileUploadCallback.onReceiveValue(null);
            fileUploadCallback = null;
        }
        synchronized (this) {
            closeBackupStreamLocked();
            backupPickerPending = false;
        }
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
