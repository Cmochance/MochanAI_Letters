package com.mochance.mocletters;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.appcompat.app.AppCompatActivity;
import java.util.Locale;

public class MainActivity extends AppCompatActivity {
  private static final String HOME_URL = "https://chenmo.mochance.xyz/";
  private static final String[] ALLOWED_DOMAINS = {
    "mochance.xyz",
    "alyse.store",
  };
  private static final String[] ALLOWED_EXTERNAL_SCHEMES = {
    "https",
    "http",
    "mailto",
    "tel",
  };
  private WebView webView;

  private boolean isAllowedInAppUri(Uri uri) {
    String scheme = uri.getScheme();
    if (!"https".equalsIgnoreCase(scheme)) {
      return false;
    }

    String host = uri.getHost();
    if (host == null || host.isEmpty()) {
      return false;
    }

    String normalizedHost = host.toLowerCase(Locale.ROOT);
    for (String domain : ALLOWED_DOMAINS) {
      if (normalizedHost.equals(domain) || normalizedHost.endsWith("." + domain)) {
        return true;
      }
    }
    return false;
  }

  private boolean isAllowedExternalUri(Uri uri) {
    String scheme = uri.getScheme();
    if (scheme == null) {
      return false;
    }

    String normalizedScheme = scheme.toLowerCase(Locale.ROOT);
    for (String allowedScheme : ALLOWED_EXTERNAL_SCHEMES) {
      if (allowedScheme.equals(normalizedScheme)) {
        return true;
      }
    }
    return false;
  }

  @Override
  protected void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    setContentView(R.layout.activity_main);

    webView = findViewById(R.id.webview);
    WebSettings settings = webView.getSettings();
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    settings.setDatabaseEnabled(true);
    settings.setBuiltInZoomControls(false);
    settings.setDisplayZoomControls(false);
    settings.setSupportZoom(false);
    settings.setLoadWithOverviewMode(true);
    settings.setUseWideViewPort(true);
    settings.setMediaPlaybackRequiresUserGesture(false);

    webView.setWebChromeClient(new WebChromeClient());
    webView.setWebViewClient(
        new WebViewClient() {
          @Override
          public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (request == null) return true;
            Uri uri = request.getUrl();
            if (uri == null) return true;

            if (isAllowedInAppUri(uri)) {
              return false;
            }

            if (!request.isForMainFrame()) {
              return true;
            }

            if (!isAllowedExternalUri(uri)) {
              return true;
            }

            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            try {
              startActivity(intent);
            } catch (ActivityNotFoundException | SecurityException ignored) {
              // Ignore unresolvable or restricted external intents to prevent crashes.
            }
            return true;
          }
        });

    if (savedInstanceState != null) {
      webView.restoreState(savedInstanceState);
    } else {
      webView.loadUrl(HOME_URL);
    }
  }

  @Override
  public void onBackPressed() {
    if (webView != null && webView.canGoBack()) {
      webView.goBack();
      return;
    }
    super.onBackPressed();
  }

  @Override
  protected void onSaveInstanceState(Bundle outState) {
    super.onSaveInstanceState(outState);
    if (webView != null) {
      webView.saveState(outState);
    }
  }
}
