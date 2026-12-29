package com.zarrin.app;

import android.app.Activity;
import android.os.Bundle;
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

import org.json.JSONObject;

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

    private final class ZarrinBridge {
        @JavascriptInterface
        public void getAuthState() {
            publishAuthState("");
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
