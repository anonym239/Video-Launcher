package de.videolauncher.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.webkit.WebSettingsCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONObject;

import java.util.Collections;

/**
 * Anmeldung direkt in der App: zeigt die offizielle Google-Anmeldeseite. Nach dem Login
 * werden die YouTube-Cookies an den eigenen Server übergeben (wie "Mit Browser-Cookies
 * anmelden", nur automatisch). Das Passwort sieht die App nie – es geht direkt an Google.
 */
public class LoginActivity extends Activity {
    static final String PREFS = "login";
    static final String KEY_COOKIE_LOGIN = "cookieLogin";
    static final String KEY_LAST_REFRESH = "lastRefresh";

    private static final String START_URL = "https://accounts.google.com/ServiceLogin?service=youtube&uilel=3&passive=true&hl=de&continue="
            + Uri.encode("https://www.youtube.com/signin?action_handle_signin=true&app=m&hl=de&next=https%3A%2F%2Fm.youtube.com%2F");

    private final Handler ui = new Handler(Looper.getMainLooper());
    private WebView web;
    private ProgressBar progress;
    private boolean sending = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.parseColor("#0f0f0f"));

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setBackgroundColor(Color.WHITE);

        LinearLayout bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(Color.parseColor("#0f0f0f"));
        bar.setPadding(24, 16, 24, 16);
        TextView close = new TextView(this);
        close.setText("✕");
        close.setTextColor(Color.WHITE);
        close.setTextSize(20);
        close.setPadding(16, 8, 32, 8);
        close.setOnClickListener(v -> finish());
        TextView title = new TextView(this);
        title.setText("Mit Google anmelden");
        title.setTextColor(Color.WHITE);
        title.setTextSize(17);
        bar.addView(close);
        bar.addView(title);
        box.addView(bar);

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setIndeterminate(true);
        box.addView(progress, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 8));

        web = new WebView(this);
        box.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        setContentView(box);

        setupWebView(this, web);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String scheme = request.getUrl().getScheme();
                // Nur normale Webseiten; App-Links (intent:, market: …) nicht öffnen.
                return !("https".equals(scheme) || "http".equals(scheme));
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                progress.setVisibility(View.VISIBLE);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                progress.setVisibility(View.GONE);
                checkLoggedIn(url);
            }
        });
        web.loadUrl(START_URL);
    }

    /** Einstellungen, damit Google die Anmeldung in der WebView zulässt (wie in einem normalen Browser). */
    @SuppressLint("SetJavaScriptEnabled")
    static void setupWebView(Context ctx, WebView web) {
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportMultipleWindows(false);
        // "; wv" und "Version/4.0" verraten die WebView – Google blockiert dort sonst die Anmeldung.
        String ua = WebSettings.getDefaultUserAgent(ctx).replace("; wv", "").replaceAll("Version/\\d+\\.\\d+ ", "");
        s.setUserAgentString(ua);
        // Auch den Header "X-Requested-With: de.videolauncher.app" weglassen.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.REQUESTED_WITH_HEADER_ALLOW_LIST)) {
            WebSettingsCompat.setRequestedWithHeaderOriginAllowList(s, Collections.emptySet());
        }
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(web, true);
    }

    /** YouTube-Cookies, sobald die Anmeldung fertig ist (SAPISID ist gesetzt), sonst null. */
    static String youtubeCookies() {
        String c = CookieManager.getInstance().getCookie("https://www.youtube.com");
        if (c == null) return null;
        return (c.contains("SAPISID=") || c.contains("__Secure-3PAPISID=")) ? c : null;
    }

    private void checkLoggedIn(String url) {
        if (sending || url == null) return;
        String host = Uri.parse(url).getHost();
        if (host == null || !(host.equals("youtube.com") || host.endsWith(".youtube.com"))) return;
        String cookie = youtubeCookies();
        if (cookie == null) return;
        sending = true;
        CookieManager.getInstance().flush();
        progress.setVisibility(View.VISIBLE);
        new Thread(() -> {
            String error = null;
            try {
                String[] r = NodeBridge.postJson("/api/auth/cookie", new JSONObject().put("cookie", cookie).toString());
                if (!r[0].startsWith("2")) error = new JSONObject(r[1]).optString("error", "HTTP " + r[0]);
            } catch (Exception e) {
                error = e.getMessage();
            }
            final String err = error;
            ui.post(() -> {
                if (err == null) {
                    getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                            .putBoolean(KEY_COOKIE_LOGIN, true)
                            .putLong(KEY_LAST_REFRESH, System.currentTimeMillis())
                            .apply();
                    setResult(RESULT_OK);
                    finish();
                } else {
                    sending = false;
                    progress.setVisibility(View.GONE);
                    Toast.makeText(this, "Anmeldung fehlgeschlagen: " + err, Toast.LENGTH_LONG).show();
                }
            });
        }, "login-send").start();
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    // ---- Angemeldet bleiben ------------------------------------------------------------
    // Google erneuert die Sitzungs-Cookies nur, wenn YouTube geöffnet wird. Deshalb einmal am Tag
    // unsichtbar m.youtube.com laden und die frischen Cookies an den Server geben – so bleibt
    // die Anmeldung auch über Jahre gültig.

    /** Wird beim App-Start aufgerufen; macht nur etwas, wenn per In-App-Login angemeldet. */
    static void refreshInBackground(Activity act) {
        SharedPreferences p = act.getSharedPreferences(PREFS, MODE_PRIVATE);
        if (!p.getBoolean(KEY_COOKIE_LOGIN, false)) return;
        if (System.currentTimeMillis() - p.getLong(KEY_LAST_REFRESH, 0) < 20L * 60 * 60 * 1000) {
            // Auch ohne Seitenaufruf: aktuelle Cookies (z. B. nach App-Update) einmal abgleichen.
            pushCookies(act, false);
            return;
        }
        WebView hidden = new WebView(act);
        setupWebView(act, hidden);
        final Handler h = new Handler(Looper.getMainLooper());
        final boolean[] finished = {false};
        Runnable done = () -> {
            if (finished[0]) return;
            finished[0] = true;
            CookieManager.getInstance().flush();
            pushCookies(act, true);
            hidden.destroy();
        };
        hidden.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                // Der Seite etwas Zeit geben, die Cookies zu erneuern.
                h.postDelayed(done, 12000);
            }
        });
        h.postDelayed(done, 45000); // Sicherheitsnetz, falls die Seite nicht fertig lädt
        hidden.loadUrl("https://m.youtube.com/");
    }

    private static void pushCookies(Activity act, boolean markRefreshed) {
        String cookie = youtubeCookies();
        if (cookie == null) return;
        new Thread(() -> {
            try {
                JSONObject body = new JSONObject().put("cookie", cookie).put("refresh", true);
                String[] r = NodeBridge.postJson("/api/auth/cookie", body.toString());
                if (markRefreshed && r[0].startsWith("2")) {
                    act.getSharedPreferences(PREFS, MODE_PRIVATE).edit().putLong(KEY_LAST_REFRESH, System.currentTimeMillis()).apply();
                }
            } catch (Exception ignored) {
            }
        }, "login-refresh").start();
    }

    /** Abmelden: Google-Cookies der WebView löschen, damit nichts automatisch wieder anmeldet. */
    static void clearLogin(Context ctx) {
        ctx.getSharedPreferences(PREFS, MODE_PRIVATE).edit().clear().apply();
        CookieManager cm = CookieManager.getInstance();
        cm.removeAllCookies(null);
        cm.flush();
    }
}
