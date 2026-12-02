package com.zarrin.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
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
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.UUID;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.PBEKeySpec;
import org.json.JSONArray;
import org.json.JSONObject;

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
        webView.addJavascriptInterface(new SecurityBridge(), "ZarrinSecurityBridge");
        webView.loadUrl("https://appassets.androidplatform.net/assets/index.html");
        setContentView(webView);
    }


    private static final String STORE_KEY_ALIAS = "zarrin_local_store_v1";
    private static final String AUTH_PREFS = "zarrin_native_auth";
    private static final String AUTH_USERS_KEY = "users_encrypted";
    private static final int PIN_ITERATIONS = 210000;
    private static final long SESSION_TIMEOUT_MS = 10L * 60L * 1000L;

    private final class SecurityBridge {
        private String sessionUserId;
        private String sessionName;
        private String sessionRole;
        private long lastActivity;

        @JavascriptInterface
        public synchronized String getAuthStatus() {
            try {
                JSONArray users = loadUsers();
                return new JSONObject().put("setup", users.length() > 0).toString();
            } catch (Exception error) {
                try {
                    return new JSONObject().put("setup", true).put("error", true).toString();
                } catch (Exception ignored) {
                    return "{\"setup\":true,\"error\":true}";
                }
            }
        }

        @JavascriptInterface
        public synchronized String isAuthenticated() {
            return String.valueOf(sessionValid());
        }

        @JavascriptInterface
        public synchronized String isManager() {
            return String.valueOf(managerSession());
        }

        @JavascriptInterface
        public synchronized String getSessionInfo() {
            try {
                if (!sessionValid()) return new JSONObject().put("authenticated", false).toString();
                return new JSONObject().put("authenticated", true)
                        .put("id", sessionUserId).put("name", sessionName)
                        .put("role", sessionRole).toString();
            } catch (Exception error) {
                return "{\"authenticated\":false}";
            }
        }

        @JavascriptInterface
        public synchronized void touchSession() {
            if (sessionValid()) lastActivity = System.currentTimeMillis();
        }

        @JavascriptInterface
        public synchronized void logout() {
            clearSession();
        }

        @JavascriptInterface
        public synchronized String setupManager(String name, String pin) {
            try {
                pin = normalizePin(pin);
                String cleanName = name == null ? "" : name.trim();
                if (cleanName.isEmpty() || cleanName.length() > 60 || !validPin(pin)) {
                    return authResult(false, "نام مدیر و رمز ۶ تا ۱۲ رقمی معتبر وارد کنید");
                }
                JSONArray users = loadUsers();
                if (users.length() > 0) return authResult(false, "حساب مدیر قبلاً ساخته شده است");
                JSONObject user = createUser(cleanName, pin, "manager");
                users.put(user);
                saveUsers(users);
                setSession(user);
                return authResult(true, "حساب مدیر ساخته شد");
            } catch (Exception error) {
                return authResult(false, "ساخت حساب مدیر ناموفق بود");
            }
        }

        @JavascriptInterface
        public synchronized String authenticate(String pin) {
            try {
                pin = normalizePin(pin);
                android.content.SharedPreferences prefs = getSharedPreferences(AUTH_PREFS, MODE_PRIVATE);
                long now = System.currentTimeMillis(), lockUntil = prefs.getLong("lock_until", 0L);
                if (lockUntil > now) return authResult(false, "به‌دلیل چند تلاش ناموفق، ورود موقتاً قفل است. چند ثانیه دیگر تلاش کنید.");
                if (lockUntil > 0L) prefs.edit().remove("lock_until").putInt("failed_attempts", 0).apply();
                if (!validPin(pin)) return authResult(false, "رمز معتبر نیست");
                JSONArray users = loadUsers();
                for (int i = 0; i < users.length(); i++) {
                    JSONObject user = users.getJSONObject(i);
                    if (!user.optBoolean("active", true)) continue;
                    byte[] salt = Base64.decode(user.getString("salt"), Base64.NO_WRAP);
                    byte[] expected = Base64.decode(user.getString("hash"), Base64.NO_WRAP);
                    byte[] actual = derivePin(pin, salt);
                    if (MessageDigest.isEqual(expected, actual)) {
                        prefs.edit().remove("failed_attempts").remove("lock_until").remove("lockout_strikes").apply();
                        setSession(user);
                        return authResult(true, "ورود موفق");
                    }
                }
                int attempts = prefs.getInt("failed_attempts", 0) + 1;
                if (attempts >= 5) {
                    int strikes = prefs.getInt("lockout_strikes", 0) + 1;
                    long delay = strikes >= 3 ? 300000L : 30000L;
                    prefs.edit().putInt("failed_attempts", 0).putInt("lockout_strikes", strikes)
                            .putLong("lock_until", now + delay).apply();
                } else {
                    prefs.edit().putInt("failed_attempts", attempts).apply();
                }
                return authResult(false, "رمز ورود اشتباه است");
            } catch (Exception error) {
                return authResult(false, "اطلاعات ورود قابل خواندن نیست؛ از نسخه پشتیبان سالم استفاده کنید");
            }
        }

        @JavascriptInterface
        public synchronized String addEmployee(String name, String pin) {
            try {
                if (!managerSession()) return authResult(false, "فقط مدیر اجازه افزودن کارمند دارد");
                pin = normalizePin(pin);
                String cleanName = name == null ? "" : name.trim();
                if (cleanName.isEmpty() || cleanName.length() > 60 || !validPin(pin)) {
                    return authResult(false, "نام و رمز ۶ تا ۱۲ رقمی معتبر وارد کنید");
                }
                JSONArray users = loadUsers();
                if (users.length() >= 21) return authResult(false, "حداکثر ۲۰ کارمند قابل تعریف است");
                for (int i = 0; i < users.length(); i++) {
                    JSONObject existing = users.getJSONObject(i);
                    byte[] salt = Base64.decode(existing.getString("salt"), Base64.NO_WRAP);
                    byte[] expected = Base64.decode(existing.getString("hash"), Base64.NO_WRAP);
                    if (MessageDigest.isEqual(expected, derivePin(pin, salt))) {
                        return authResult(false, "این رمز قبلاً برای حساب دیگری استفاده شده است؛ رمز متفاوتی انتخاب کنید");
                    }
                }
                JSONObject user = createUser(cleanName, pin, "employee");
                users.put(user);
                saveUsers(users);
                return authResult(true, "کارمند اضافه شد");
            } catch (Exception error) {
                return authResult(false, "افزودن کارمند انجام نشد");
            }
        }

        @JavascriptInterface
        public synchronized String listEmployees() {
            JSONArray output = new JSONArray();
            try {
                if (!managerSession()) return output.toString();
                JSONArray users = loadUsers();
                for (int i = 0; i < users.length(); i++) {
                    JSONObject user = users.getJSONObject(i);
                    if (!"employee".equals(user.optString("role"))) continue;
                    output.put(new JSONObject().put("id", user.optString("id"))
                            .put("name", user.optString("name"))
                            .put("active", user.optBoolean("active", true)));
                }
            } catch (Exception ignored) {
            }
            return output.toString();
        }

        @JavascriptInterface
        public synchronized String deactivateEmployee(String employeeId) {
            try {
                if (!managerSession()) return authResult(false, "فقط مدیر اجازه تغییر حساب کارمند را دارد");
                JSONArray users = loadUsers();
                boolean found = false;
                for (int i = 0; i < users.length(); i++) {
                    JSONObject user = users.getJSONObject(i);
                    if ("employee".equals(user.optString("role")) &&
                            user.optString("id").equals(employeeId)) {
                        user.put("active", false);
                        found = true;
                        break;
                    }
                }
                if (!found) return authResult(false, "کارمند پیدا نشد");
                saveUsers(users);
                return authResult(true, "دسترسی کارمند غیرفعال شد");
            } catch (Exception error) {
                return authResult(false, "تغییر دسترسی انجام نشد");
            }
        }

        @JavascriptInterface
        public synchronized String encryptLocalData(String plainText) {
            if (!sessionValid()) return "ERROR:AUTH";
            if (plainText == null || plainText.length() > 40000000) return "ERROR:SIZE";
            try {
                lastActivity = System.currentTimeMillis();
                return encryptInternal(plainText);
            } catch (Exception error) {
                return "ERROR:ENCRYPT";
            }
        }

        @JavascriptInterface
        public synchronized String decryptLocalData(String encryptedText) {
            if (!sessionValid()) return "ERROR:AUTH";
            if (encryptedText == null || encryptedText.length() > 55000000) return "ERROR:SIZE";
            try {
                lastActivity = System.currentTimeMillis();
                return decryptInternal(encryptedText);
            } catch (Exception error) {
                return "ERROR:DECRYPT";
            }
        }

        private String normalizePin(String pin) {
            if (pin == null) return "";
            StringBuilder normalized = new StringBuilder();
            for (int i = 0; i < pin.length(); i++) {
                char ch = pin.charAt(i);
                if (ch >= 0x06F0 && ch <= 0x06F9) ch = (char) ('0' + ch - 0x06F0);
                else if (ch >= 0x0660 && ch <= 0x0669) ch = (char) ('0' + ch - 0x0660);
                normalized.append(ch);
            }
            return normalized.toString();
        }

        private boolean validPin(String pin) {
            return pin != null && pin.matches("[0-9]{6,12}");
        }

        private boolean sessionValid() {
            if (sessionUserId == null) return false;
            if (System.currentTimeMillis() - lastActivity > SESSION_TIMEOUT_MS) {
                clearSession();
                return false;
            }
            return true;
        }

        private boolean managerSession() {
            return sessionValid() && "manager".equals(sessionRole);
        }

        private void setSession(JSONObject user) {
            sessionUserId = user.optString("id");
            sessionName = user.optString("name");
            sessionRole = user.optString("role");
            lastActivity = System.currentTimeMillis();
        }

        private void clearSession() {
            sessionUserId = null;
            sessionName = null;
            sessionRole = null;
            lastActivity = 0L;
        }

        private JSONObject createUser(String name, String pin, String role) throws Exception {
            byte[] salt = new byte[16];
            new SecureRandom().nextBytes(salt);
            return new JSONObject().put("id", UUID.randomUUID().toString())
                    .put("name", name).put("role", role).put("active", true)
                    .put("salt", Base64.encodeToString(salt, Base64.NO_WRAP))
                    .put("hash", Base64.encodeToString(derivePin(pin, salt), Base64.NO_WRAP));
        }

        private byte[] derivePin(String pin, byte[] salt) throws Exception {
            PBEKeySpec spec = new PBEKeySpec(pin.toCharArray(), salt, PIN_ITERATIONS, 256);
            try {
                return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA1")
                        .generateSecret(spec).getEncoded();
            } finally {
                spec.clearPassword();
            }
        }

        private JSONArray loadUsers() throws Exception {
            String stored = getSharedPreferences(AUTH_PREFS, MODE_PRIVATE)
                    .getString(AUTH_USERS_KEY, null);
            if (stored == null) return new JSONArray();
            return new JSONArray(decryptInternal(stored));
        }

        private void saveUsers(JSONArray users) throws Exception {
            String encrypted = encryptInternal(users.toString());
            boolean saved = getSharedPreferences(AUTH_PREFS, MODE_PRIVATE).edit()
                    .putString(AUTH_USERS_KEY, encrypted).commit();
            if (!saved) throw new Exception("auth storage");
        }

        private String authResult(boolean ok, String message) {
            try {
                JSONObject result = new JSONObject().put("ok", ok).put("message", message);
                if (ok) result.put("name", sessionName).put("role", sessionRole);
                return result.toString();
            } catch (Exception error) {
                return "{\"ok\":false}";
            }
        }
    }

    private SecretKey getOrCreateStoreKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        if (keyStore.containsAlias(STORE_KEY_ALIAS)) {
            return (SecretKey) keyStore.getKey(STORE_KEY_ALIAS, null);
        }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(STORE_KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build());
        return generator.generateKey();
    }

    private String encryptInternal(String plainText) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateStoreKey());
        byte[] encrypted = cipher.doFinal(plainText.getBytes(StandardCharsets.UTF_8));
        byte[] iv = cipher.getIV();
        byte[] combined = new byte[iv.length + encrypted.length];
        System.arraycopy(iv, 0, combined, 0, iv.length);
        System.arraycopy(encrypted, 0, combined, iv.length, encrypted.length);
        return "ZARRIN1:" + Base64.encodeToString(combined, Base64.NO_WRAP);
    }

    private String decryptInternal(String envelope) throws Exception {
        if (envelope == null || !envelope.startsWith("ZARRIN1:")) throw new Exception("format");
        byte[] combined = Base64.decode(envelope.substring(8), Base64.NO_WRAP);
        if (combined.length < 29) throw new Exception("length");
        byte[] iv = new byte[12];
        byte[] encrypted = new byte[combined.length - iv.length];
        System.arraycopy(combined, 0, iv, 0, iv.length);
        System.arraycopy(combined, iv.length, encrypted, 0, encrypted.length);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateStoreKey(), new GCMParameterSpec(128, iv));
        return new String(cipher.doFinal(encrypted), StandardCharsets.UTF_8);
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
