package com.skycap.game

import android.annotation.SuppressLint
import android.graphics.Color
import android.os.Bundle
import android.view.ViewGroup
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.graphics.Color as ComposeColor

class MainActivity : ComponentActivity() {

    private var webView: WebView? = null
    private lateinit var billingBridge: PlayBillingBridge

    private var isLoading by mutableStateOf(true)
    private var errorText by mutableStateOf<String?>(null)

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.parseColor("#070B18")),
            navigationBarStyle = SystemBarStyle.dark(Color.parseColor("#070B18")),
        )

        billingBridge = PlayBillingBridge(this) { webView }
        billingBridge.connect()

        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        setContent {
            MaterialTheme {
                SkycapScreen(
                    serverUrl = BuildConfig.SKYCAP_URL,
                    isLoading = isLoading,
                    errorText = errorText,
                    onRetry = {
                        errorText = null
                        isLoading = true
                        webView?.loadUrl(BuildConfig.SKYCAP_URL)
                    },
                    onWebViewCreated = { created ->
                        webView = created
                    },
                )
            }
        }
    }

    override fun onDestroy() {
        billingBridge.destroy()
        webView?.destroy()
        webView = null
        super.onDestroy()
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Composable
    private fun SkycapScreen(
        serverUrl: String,
        isLoading: Boolean,
        errorText: String?,
        onRetry: () -> Unit,
        onWebViewCreated: (WebView) -> Unit,
    ) {
        BackHandler(enabled = webView?.canGoBack() == true) {
            webView?.goBack()
        }

        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(ComposeColor(0xFF070B18))
                .safeDrawingPadding()
        ) {
            AndroidView(
                modifier = Modifier.fillMaxSize(),
                factory = { ctx ->
                    WebView(ctx).apply {
                        layoutParams = ViewGroup.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT,
                        )
                        setBackgroundColor(Color.parseColor("#070B18"))
                        overScrollMode = WebView.OVER_SCROLL_NEVER

                        settings.apply {
                            javaScriptEnabled = true
                            domStorageEnabled = true
                            databaseEnabled = true
                            useWideViewPort = true
                            loadWithOverviewMode = true
                            mediaPlaybackRequiresUserGesture = false
                            cacheMode = WebSettings.LOAD_DEFAULT
                        }

                        addJavascriptInterface(billingBridge, "AndroidBilling")

                        webChromeClient = WebChromeClient()
                        webViewClient = object : WebViewClient() {
                            override fun onPageFinished(view: WebView?, url: String?) {
                                this@MainActivity.isLoading = false
                            }

                            override fun onReceivedError(
                                view: WebView?,
                                request: WebResourceRequest?,
                                error: WebResourceError?,
                            ) {
                                if (request?.isForMainFrame == true) {
                                    this@MainActivity.isLoading = false
                                    this@MainActivity.errorText =
                                        "Could not reach SKYCAP server at $serverUrl.\n${error?.description ?: ""}"
                                }
                            }
                        }

                        onWebViewCreated(this)
                        loadUrl(serverUrl)
                    }
                },
            )

            if (isLoading && errorText == null) {
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(ComposeColor(0xFF070B18)),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center,
                ) {
                    Text(
                        text = "SKYCAP",
                        color = ComposeColor(0xFFF1F5F9),
                        fontSize = 32.sp,
                        fontWeight = FontWeight.Black,
                        letterSpacing = 4.sp,
                    )
                    Spacer(Modifier.height(14.dp))
                    CircularProgressIndicator(color = ComposeColor(0xFF38BDF8))
                    Spacer(Modifier.height(12.dp))
                    Text(
                        text = "Connecting to Live Skyline...",
                        color = ComposeColor(0xFF94A3B8),
                        fontSize = 13.sp,
                    )
                }
            }

            if (errorText != null) {
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(ComposeColor(0xFF070B18))
                        .padding(28.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center,
                ) {
                    Text(
                        text = "SKYCAP Offline",
                        color = ComposeColor(0xFFFBBF24),
                        fontSize = 24.sp,
                        fontWeight = FontWeight.ExtraBold,
                    )
                    Spacer(Modifier.height(10.dp))
                    Text(
                        text = errorText,
                        color = ComposeColor(0xFFCBD5E1),
                        fontSize = 14.sp,
                        textAlign = TextAlign.Center,
                    )
                    Spacer(Modifier.height(20.dp))
                    Button(
                        onClick = onRetry,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = ComposeColor(0xFF38BDF8),
                            contentColor = ComposeColor(0xFF070B18),
                        ),
                    ) {
                        Text("Retry Connection", fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
    }
}
