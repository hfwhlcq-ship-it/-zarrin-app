package com.zarrin.app;

import android.app.Activity;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.os.Build;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebResourceRequest;
import android.net.Uri;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;

import androidx.annotation.NonNull;
import androidx.credentials.CredentialManager;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialException;

import com.google.android.libraries.identity.googleid.GetGoogleIdOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;
import com.google.android.libraries.identity.googleid.GoogleIdTokenParsingException;
import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;
import com.google.firebase.auth.AuthCredential;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.GoogleAuthProvider;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.functions.FirebaseFunctions;
import com.google.firebase.firestore.FirebaseFirestore;
import com.google.firebase.firestore.QueryDocumentSnapshot;
import com.google.firebase.firestore.Query;
import com.google.firebase.Timestamp;

import org.json.JSONObject;
import org.json.JSONArray;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import java.util.concurrent.Executor;

public class MainActivity extends Activity {

    private WebView webView;
    private FirebaseAuth firebaseAuth;
    private CredentialManager credentialManager;
    private boolean firebaseConfigured = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        configureFirebase();
        credentialManager = CredentialManager.create(this);

        webView = new WebView(this);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);

        webView.addJavascriptInterface(new ZarrinBridge(), "ZarrinNative");
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                return !("file".equals(uri.getScheme())
                        && uri.toString().startsWith("file:///android_asset/"));
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                publishAuthState("");
            }
        });
        webView.setWebChromeClient(new WebChromeClient());
        webView.loadUrl("file:///android_asset/index.html");
        setContentView(webView);
    }

    private void configureFirebase() {
        String apiKey = BuildConfig.FIREBASE_API_KEY;
        String appId = BuildConfig.FIREBASE_APP_ID;
        String projectId = BuildConfig.FIREBASE_PROJECT_ID;
        if (apiKey.isEmpty() || appId.isEmpty() || projectId.isEmpty()) {
            firebaseConfigured = false;
            return;
        }

        try {
            if (FirebaseApp.getApps(this).isEmpty()) {
                FirebaseOptions options = new FirebaseOptions.Builder()
                        .setApiKey(apiKey)
                        .setApplicationId(appId)
                        .setProjectId(projectId)
                        .build();
                FirebaseApp.initializeApp(this, options);
            }
            firebaseAuth = FirebaseAuth.getInstance();
            firebaseConfigured = true;
        } catch (Exception error) {
            firebaseConfigured = false;
        }
    }

    private void sendToWeb(String callback, JSONObject payload) {
        if (webView == null) return;
        final String json = payload.toString();
        runOnUiThread(() -> webView.evaluateJavascript(
                "if (window." + callback + ") window." + callback + "(" + JSONObject.quote(json) + ");",
                null
        ));
    }

    private JSONObject authPayload(String status, FirebaseUser user, String message) {
        JSONObject data = new JSONObject();
        try {
            data.put("status", status);
            data.put("configured", firebaseConfigured);
            data.put("uid", user == null ? JSONObject.NULL : user.getUid());
            data.put("email", user == null ? JSONObject.NULL : user.getEmail());
            data.put("displayName", user == null ? JSONObject.NULL : user.getDisplayName());
            data.put("message", message == null ? "" : message);
        } catch (Exception ignored) {
        }
        return data;
    }

    private void publishAuthState(String message) {
        FirebaseUser user = firebaseConfigured && firebaseAuth != null
                ? firebaseAuth.getCurrentUser() : null;
        sendToWeb("onZarrinAuthState", authPayload(
                !firebaseConfigured ? "not_configured" : (user == null ? "signed_out" : "signed_in"),
                user,
                message
        ));
    }

    private void sendNativeResult(String callbackId, JSONObject payload) {
        if (webView == null) return;
        String id = JSONObject.quote(callbackId == null ? "" : callbackId);
        String json = JSONObject.quote(payload.toString());
        runOnUiThread(() -> webView.evaluateJavascript(
                "if(window.onZarrinNativeResult)window.onZarrinNativeResult(" + id + "," + json + ");",
                null
        ));
    }

    private Map<String, Object> jsonObjectToMap(JSONObject object) throws Exception {
        Map<String, Object> map = new HashMap<>();
        Iterator<String> keys = object.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            Object value = object.get(key);
            if (value == JSONObject.NULL) value = null;
            else if (value instanceof JSONObject) value = jsonObjectToMap((JSONObject) value);
            else if (value instanceof JSONArray) value = jsonArrayToList((JSONArray) value);
            map.put(key, value);
        }
        return map;
    }

    private List<Object> jsonArrayToList(JSONArray array) throws Exception {
        List<Object> list = new ArrayList<>();
        for (int i = 0; i < array.length(); i++) {
            Object value = array.get(i);
            if (value == JSONObject.NULL) value = null;
            else if (value instanceof JSONObject) value = jsonObjectToMap((JSONObject) value);
            else if (value instanceof JSONArray) value = jsonArrayToList((JSONArray) value);
            list.add(value);
        }
        return list;
    }

    private JSONObject nativeResult(boolean ok, Object data, String message) {
        JSONObject result = new JSONObject();
        try {
            result.put("ok", ok);
            result.put("data", data == null ? JSONObject.NULL : data);
            result.put("message", message == null ? "" : message);
        } catch (Exception ignored) {
        }
        return result;
    }

    private final class ZarrinBridge {
        @JavascriptInterface
        public void registerCurrentDevice(String shopId, String appVersion, String callbackId) {
            if (!firebaseConfigured || firebaseAuth == null || firebaseAuth.getCurrentUser() == null) {
                sendNativeResult(callbackId, nativeResult(false, null, "ابتدا با حساب Google وارد شوید."));
                return;
            }
            if (shopId == null || !shopId.matches("[A-Za-z0-9_-]{1,128}")) {
                sendNativeResult(callbackId, nativeResult(false, null, "شناسه فروشگاه معتبر نیست."));
                return;
            }
            SharedPreferences preferences = getSharedPreferences("zarrin_device", MODE_PRIVATE);
            String deviceKey = preferences.getString("device_key", null);
            if (deviceKey == null || deviceKey.length() < 16) {
                deviceKey = UUID.randomUUID().toString() + UUID.randomUUID().toString();
                preferences.edit().putString("device_key", deviceKey).apply();
            }
            Map<String, Object> args = new HashMap<>();
            args.put("shopId", shopId);
            args.put("deviceKey", deviceKey);
            args.put("appVersion", appVersion == null || appVersion.isEmpty() ? BuildConfig.VERSION_NAME : appVersion);
            String manufacturer = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER.trim();
            String model = Build.MODEL == null ? "Android" : Build.MODEL.trim();
            args.put("deviceName", (manufacturer + " " + model).trim());
            runOnUiThread(() -> FirebaseFunctions.getInstance()
                    .getHttpsCallable("registerDevice")
                    .call(args)
                    .addOnCompleteListener(task -> {
                        if (task.isSuccessful()) {
                            Object resultObject = task.getResult().getData();
                            if (resultObject instanceof Map) {
                                Object slot = ((Map<?, ?>) resultObject).get("slotId");
                                if (slot != null) {
                                    getSharedPreferences("zarrin_device", MODE_PRIVATE).edit()
                                            .putString("device_slot_" + shopId, slot.toString()).apply();
                                }
                            }
                            sendNativeResult(callbackId, nativeResult(true, resultObject, ""));
                        } else {
                            String message = task.getException() == null
                                    ? "ثبت دستگاه انجام نشد."
                                    : task.getException().getMessage();
                            sendNativeResult(callbackId, nativeResult(false, null, message));
                        }
                    }));
        }

        @JavascriptInterface
        public void getAuthState() {
            publishAuthState("");
        }

        @JavascriptInterface
        public void callFunction(String name, String payload, String callbackId) {
            List<String> allowed = Arrays.asList(
                    "createShop", "updateShop", "createInvite", "revokeInvite",
                    "acceptInvite", "listShopMembers", "updateMemberAccess", "saveFinancialRecord", "loadShopRecords", "setMarketInsightsParticipation", "getMarketInsights", "listShopDevices", "revokeDevice", "restoreDevice", "releaseRevokedDeviceSlot", "loadShopAudit", "getPlatformAdminProfile", "listPlatformShops", "listPlatformShopDevices", "setPlatformShopDeviceStatus", "getPlatformShopSupportSummary", "setShopSubscription"
            );
            if (!allowed.contains(name)) {
                sendNativeResult(callbackId, nativeResult(false, null, "عملیات درخواستی مجاز نیست."));
                return;
            }
            if (!firebaseConfigured || firebaseAuth == null || firebaseAuth.getCurrentUser() == null) {
                sendNativeResult(callbackId, nativeResult(false, null, "ابتدا با حساب Google وارد شوید."));
                return;
            }
            try {
                Map<String, Object> args = jsonObjectToMap(new JSONObject(payload));
                if ("saveFinancialRecord".equals(name) || "loadShopRecords".equals(name) || "loadShopAudit".equals(name)) {
                    Object shopValue = args.get("shopId");
                    String shopId = shopValue == null ? "" : shopValue.toString();
                    SharedPreferences preferences = getSharedPreferences("zarrin_device", MODE_PRIVATE);
                    String deviceKey = preferences.getString("device_key", null);
                    String deviceSlotId = preferences.getString("device_slot_" + shopId, null);
                    if (deviceKey == null || deviceKey.length() < 16 ||
                            deviceSlotId == null || !deviceSlotId.matches("slot-[1-5]")) {
                        sendNativeResult(callbackId, nativeResult(false, null,
                                "ابتدا همین دستگاه را در مدیریت دستگاه‌های فروشگاه ثبت کنید."));
                        return;
                    }
                    args.put("deviceKey", deviceKey);
                    args.put("deviceSlotId", deviceSlotId);
                }
                runOnUiThread(() -> FirebaseFunctions.getInstance()
                        .getHttpsCallable(name)
                        .call(args)
                        .addOnCompleteListener(task -> {
                            if (task.isSuccessful()) {
                                sendNativeResult(callbackId, nativeResult(true, task.getResult().getData(), ""));
                            } else {
                                String message = task.getException() == null
                                        ? "ارتباط با سرویس انجام نشد."
                                        : task.getException().getMessage();
                                sendNativeResult(callbackId, nativeResult(false, null, message));
                            }
                        }));
            } catch (Exception error) {
                sendNativeResult(callbackId, nativeResult(false, null, "داده ارسالی معتبر نیست."));
            }
        }

        private void appendRecordsPage(Query query, JSONArray records, String callbackId) {
            query.limit(200).get()
                    .addOnSuccessListener(snapshot -> {
                        for (QueryDocumentSnapshot document : snapshot) {
                            try {
                                JSONObject item = new JSONObject();
                                item.put("id", document.getId());
                                item.put("type", document.getString("type"));
                                Object data = document.get("data");
                                item.put("data", data instanceof Map ? new JSONObject((Map<?, ?>) data) : JSONObject.NULL);
                                Long revision = document.getLong("revision");
                                item.put("revision", revision == null ? 0 : revision);
                                records.put(item);
                            } catch (Exception ignored) {
                            }
                        }
                        if (snapshot.size() == 200) {
                            appendRecordsPage(query.startAfter(snapshot.getDocuments().get(snapshot.size() - 1)), records, callbackId);
                        } else {
                            sendNativeResult(callbackId, nativeResult(true, records, ""));
                        }
                    })
                    .addOnFailureListener(error -> sendNativeResult(
                            callbackId, nativeResult(false, null, error.getMessage())
                    ));
        }

        @JavascriptInterface
        public void loadShopRecords(String shopId, String afterId, String callbackId) {
            if (!firebaseConfigured || firebaseAuth == null || firebaseAuth.getCurrentUser() == null) {
                sendNativeResult(callbackId, nativeResult(false, null, "ابتدا با حساب Google وارد شوید."));
                return;
            }
            if (shopId == null || !shopId.matches("[A-Za-z0-9_-]{1,128}")) {
                sendNativeResult(callbackId, nativeResult(false, null, "شناسه فروشگاه معتبر نیست."));
                return;
            }
            SharedPreferences preferences = getSharedPreferences("zarrin_device", MODE_PRIVATE);
            String deviceKey = preferences.getString("device_key", null);
            String deviceSlotId = preferences.getString("device_slot_" + shopId, null);
            if (deviceKey == null || deviceKey.length() < 16 ||
                    deviceSlotId == null || !deviceSlotId.matches("slot-[1-5]")) {
                sendNativeResult(callbackId, nativeResult(false, null,
                        "ابتدا همین دستگاه را در مدیریت دستگاه‌های فروشگاه ثبت کنید."));
                return;
            }
            Map<String, Object> args = new HashMap<>();
            args.put("shopId", shopId);
            args.put("deviceKey", deviceKey);
            args.put("deviceSlotId", deviceSlotId);
            args.put("pageSize", 200);
            if (afterId != null && !afterId.isEmpty()) args.put("afterId", afterId);
            runOnUiThread(() -> FirebaseFunctions.getInstance()
                    .getHttpsCallable("loadShopRecords")
                    .call(args)
                    .addOnCompleteListener(task -> {
                        if (task.isSuccessful()) {
                            sendNativeResult(callbackId, nativeResult(true, task.getResult().getData(), ""));
                        } else {
                            String message = task.getException() == null
                                    ? "دریافت اسناد انجام نشد."
                                    : task.getException().getMessage();
                            sendNativeResult(callbackId, nativeResult(false, null, message));
                        }
                    }));
        }

        @JavascriptInterface
        public void loadShopAudit(String shopId, String filtersJson, String afterId, int pageSize, String callbackId) {
            if (!firebaseConfigured || firebaseAuth == null || firebaseAuth.getCurrentUser() == null) {
                sendNativeResult(callbackId, nativeResult(false, null, "ابتدا با حساب Google وارد شوید."));
                return;
            }
            if (shopId == null || !shopId.matches("[A-Za-z0-9_-]{1,128}") ||
                    pageSize < 1 || pageSize > 100) {
                sendNativeResult(callbackId, nativeResult(false, null, "شناسه فروشگاه یا اندازه صفحه معتبر نیست."));
                return;
            }
            SharedPreferences preferences = getSharedPreferences("zarrin_device", MODE_PRIVATE);
            String deviceKey = preferences.getString("device_key", null);
            String deviceSlotId = preferences.getString("device_slot_" + shopId, null);
            if (deviceKey == null || deviceKey.length() < 16 ||
                    deviceSlotId == null || !deviceSlotId.matches("slot-[1-5]")) {
                sendNativeResult(callbackId, nativeResult(false, null,
                        "ابتدا همین دستگاه را در مدیریت دستگاه‌های فروشگاه ثبت کنید."));
                return;
            }
            Map<String, Object> args = new HashMap<>();
            args.put("shopId", shopId);
            args.put("deviceKey", deviceKey);
            args.put("deviceSlotId", deviceSlotId);
            args.put("pageSize", pageSize);
            if (afterId != null && !afterId.isEmpty()) args.put("afterId", afterId);
            try {
                JSONObject filterObject = new JSONObject(filtersJson == null ? "{}" : filtersJson);
                args.put("filters", jsonObjectToMap(filterObject));
            } catch (Exception exception) {
                sendNativeResult(callbackId, nativeResult(false, null, "فیلتر تاریخچه معتبر نیست."));
                return;
            }
            runOnUiThread(() -> FirebaseFunctions.getInstance()
                    .getHttpsCallable("loadShopAudit")
                    .call(args)
                    .addOnCompleteListener(task -> {
                        if (task.isSuccessful()) {
                            Object resultObject = task.getResult().getData();
                            sendNativeResult(callbackId, nativeResult(true, resultObject, ""));
                        } else {
                            String message = task.getException() == null
                                    ? "دریافت تاریخچه تغییرات انجام نشد."
                                    : task.getException().getMessage();
                            sendNativeResult(callbackId, nativeResult(false, null, message));
                        }
                    }));
        }

        @JavascriptInterface
        public void signInWithGoogle() {
            runOnUiThread(() -> beginGoogleSignIn());
        }

        @JavascriptInterface
        public void signOut() {
            runOnUiThread(() -> {
                if (!firebaseConfigured || firebaseAuth == null) {
                    publishAuthState("Firebase هنوز پیکربندی نشده است.");
                    return;
                }
                firebaseAuth.signOut();
                publishAuthState("از حساب خارج شدید.");
            });
        }
    }

    private void beginGoogleSignIn() {
        if (!firebaseConfigured || firebaseAuth == null) {
            publishAuthState("ابتدا تنظیمات Firebase را در local.properties وارد کنید.");
            return;
        }
        String webClientId = BuildConfig.GOOGLE_WEB_CLIENT_ID;
        if (webClientId.isEmpty()) {
            publishAuthState("شناسه OAuth نوع Web Client هنوز تنظیم نشده است.");
            return;
        }

        GetGoogleIdOption googleOption = new GetGoogleIdOption.Builder()
                .setFilterByAuthorizedAccounts(false)
                .setServerClientId(webClientId)
                .setAutoSelectEnabled(false)
                .build();

        GetCredentialRequest request = new GetCredentialRequest.Builder()
                .addCredentialOption(googleOption)
                .build();

        Executor mainExecutor = command -> runOnUiThread(command);
        credentialManager.getCredentialAsync(
                this,
                request,
                null,
                mainExecutor,
                new androidx.credentials.CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override
                    public void onResult(@NonNull GetCredentialResponse result) {
                        handleGoogleCredential(result);
                    }

                    @Override
                    public void onError(@NonNull GetCredentialException error) {
                        publishAuthState("ورود Google انجام نشد: " + error.getMessage());
                    }
                }
        );
    }

    private void handleGoogleCredential(GetCredentialResponse result) {
        if (!(result.getCredential() instanceof CustomCredential)) {
            publishAuthState("نوع اعتبارنامه Google قابل قبول نیست.");
            return;
        }
        CustomCredential credential = (CustomCredential) result.getCredential();
        if (!GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType())) {
            publishAuthState("اعتبارنامه دریافتی، Google ID Token نیست.");
            return;
        }

        try {
            GoogleIdTokenCredential googleToken =
                    GoogleIdTokenCredential.createFrom(credential.getData());
            AuthCredential firebaseCredential =
                    GoogleAuthProvider.getCredential(googleToken.getIdToken(), null);

            firebaseAuth.signInWithCredential(firebaseCredential)
                    .addOnCompleteListener(this, task -> {
                        if (task.isSuccessful()) {
                            publishAuthState("ورود Google موفق بود.");
                        } else {
                            String reason = task.getException() == null
                                    ? "خطای نامشخص" : task.getException().getMessage();
                            publishAuthState("Firebase ورود را نپذیرفت: " + reason);
                        }
                    });
        } catch (GoogleIdTokenParsingException error) {
            publishAuthState("خواندن Google ID Token ناموفق بود.");
        }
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
