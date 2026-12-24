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
import androidx.compose.ui.graphics.Color as ComposeColor
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.net.HttpURLConnection
import java.net.URL

class MainActivity : ComponentActivity() {

    private var webView: WebView? = null
    private lateinit var billingBridge: PlayBillingBridge
    private var healthJob: Job? = null

    private var isLoading by mutableStateOf(true)
    private var loadingStatus by mutableStateOf("Connecting to Live Skyline...")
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
                    isLoading = isLoading,
                    loadingStatus = loadingStatus,
                    errorText = errorText,
                    onRetry = {
                        waitForServerAndLoad(BuildConfig.SKYCAP_URL)
                    },
                    onWebViewCreated = { created ->
                        webView = created
                        waitForServerAndLoad(BuildConfig.SKYCAP_URL)
                    },
                )
            }
        }
    }

    /**
     * Pings `/health` in the background while keeping the native SKYCAP splash screen up,
     * so players NEVER see the server host's cold-start/waking-up HTML page.
     */
    private fun waitForServerAndLoad(baseUrl: String) {
        healthJob?.cancel()
        errorText = null
        isLoading = true
        loadingStatus = "Connecting to Live Skyline..."

        val cleanBase = baseUrl.trimEnd('/')
        val healthUrl = "$cleanBase/health"

        healthJob = lifecycleScope.launch(Dispatchers.IO) {
            val deadline = System.currentTimeMillis() + 75_000L
            var attempt = 0
            var ready = false

            while (System.currentTimeMillis() < deadline) {
                attempt++
                if (attempt == 3) {
                    withContext(Dispatchers.Main) {
                        loadingStatus = "Waking up Live Skyline..."
                    }
                } else if (attempt == 10) {
                    withContext(Dispatchers.Main) {
                        loadingStatus = "Almost ready..."
                    }
                }

                try {
                    val conn = (URL(healthUrl).openConnection() as HttpURLConnection).apply {
                        connectTimeout = 6_000
                        readTimeout = 6_000
                        requestMethod = "GET"
                        instanceFollowRedirects = true
                    }
                    val code = conn.responseCode
                    val body = if (code == 200) {
                        conn.inputStream.bufferedReader().use { it.readText() }
                    } else {
                        ""
                    }
                    conn.disconnect()

                    if (code == 200 && body.contains("\"ok\":true")) {
                        ready = true
                        break
                    }
                } catch (_: Exception) {
                    // Server still waking up or temporary network blip; retry
                }
                delay(1_800L)
            }

            withContext(Dispatchers.Main) {
                if (ready) {
                    loadingStatus = "Entering Skyline..."
                    webView?.loadUrl(cleanBase)
                } else {
                    isLoading = false
                    errorText = "Unable to connect to the SkyCap skyline right now. Please check your connection and try again."
                }
            }
        }
    }

    override fun onDestroy() {
        healthJob?.cancel()
        billingBridge.destroy()
        webView?.destroy()
        webView = null
        super.onDestroy()
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Composable
    private fun SkycapScreen(
        isLoading: Boolean,
        loadingStatus: String,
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
                            useWideViewPort = true
                            loadWithOverviewMode = true
                            mediaPlaybackRequiresUserGesture = false
                            cacheMode = WebSettings.LOAD_DEFAULT
                        }

                        addJavascriptInterface(billingBridge, "AndroidBilling")

                        webChromeClient = WebChromeClient()
                        webViewClient = object : WebViewClient() {
                            override fun onPageFinished(view: WebView?, url: String?) {
                                val title = view?.title.orEmpty()
                                if (title.contains("SKYCAP", ignoreCase = true)) {
                                    this@MainActivity.isLoading = false
                                } else if (!url.isNullOrBlank() && url != "about:blank") {
                                    // Host wake-up interstitial slipped through; re-poll /health under splash
                                    waitForServerAndLoad(BuildConfig.SKYCAP_URL)
                                }
                            }

                            override fun onReceivedError(
                                view: WebView?,
                                request: WebResourceRequest?,
                                error: WebResourceError?,
                            ) {
                                if (request?.isForMainFrame == true) {
                                    this@MainActivity.isLoading = false
                                    this@MainActivity.errorText =
                                        "Could not reach the SkyCap server. Please check your internet connection and retry."
                                }
                            }
                        }

                        onWebViewCreated(this)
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
                        fontSize = 34.sp,
                        fontWeight = FontWeight.Black,
                        letterSpacing = 5.sp,
                    )
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = "LIVE 9-DOT PASSCODE SKYLINE",
                        color = ComposeColor(0xFF38BDF8),
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = 2.sp,
                    )
                    Spacer(Modifier.height(22.dp))
                    CircularProgressIndicator(color = ComposeColor(0xFF38BDF8))
                    Spacer(Modifier.height(14.dp))
                    Text(
                        text = loadingStatus,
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
