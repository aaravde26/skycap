package com.skycap.game

import android.app.Activity
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingFlowParams
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.ConsumeParams
import com.android.billingclient.api.PendingPurchasesParams
import com.android.billingclient.api.ProductDetails
import com.android.billingclient.api.Purchase
import com.android.billingclient.api.PurchasesUpdatedListener
import com.android.billingclient.api.QueryProductDetailsParams
import com.android.billingclient.api.QueryPurchasesParams
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

/**
 * Native Google Play Billing v7 bridge exposed to SKYCAP's WebView as `window.AndroidBilling`.
 * Automatically matches the 4 consumable SKUs configured in Google Play Console:
 *   skycap_credits_250, skycap_credits_750, skycap_credits_2000, skycap_credits_5000
 */
class PlayBillingBridge(
    private val activity: Activity,
    private val webViewProvider: () -> WebView?,
) : PurchasesUpdatedListener {

    companion object {
        val PRODUCT_SKUS = listOf(
            "skycap_credits_250",
            "skycap_credits_750",
            "skycap_credits_2000",
            "skycap_credits_5000",
        )
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val productMap = ConcurrentHashMap<String, ProductDetails>()
    private var pendingCallbackId: String? = null
    private var pendingSku: String? = null

    private val billingClient: BillingClient = BillingClient.newBuilder(activity)
        .setListener(this)
        .enablePendingPurchases(
            PendingPurchasesParams.newBuilder()
                .enableOneTimeProducts()
                .build()
        )
        .build()

    fun connect() {
        if (billingClient.isReady) {
            queryProducts()
            return
        }
        billingClient.startConnection(object : BillingClientStateListener {
            override fun onBillingSetupFinished(result: BillingResult) {
                if (result.responseCode == BillingClient.BillingResponseCode.OK) {
                    queryProducts()
                }
            }

            override fun onBillingServiceDisconnected() {
                // Will reconnect automatically on next purchase attempt
            }
        })
    }

    fun destroy() {
        if (billingClient.isReady) {
            billingClient.endConnection()
        }
    }

    private fun queryProducts() {
        val productList = PRODUCT_SKUS.map { sku ->
            QueryProductDetailsParams.Product.newBuilder()
                .setProductId(sku)
                .setProductType(BillingClient.ProductType.INAPP)
                .build()
        }
        val params = QueryProductDetailsParams.newBuilder()
            .setProductList(productList)
            .build()

        billingClient.queryProductDetailsAsync(params) { billingResult, queryProductDetailsResult ->
            if (billingResult.responseCode == BillingClient.BillingResponseCode.OK) {
                val priceJson = JSONObject()
                for (details in queryProductDetailsResult.productDetailsList) {
                    productMap[details.productId] = details
                    val formatted = details.oneTimePurchaseOfferDetails?.formattedPrice
                    if (!formatted.isNullOrBlank()) {
                        priceJson.put(details.productId, formatted)
                    }
                }
                if (priceJson.length() > 0) {
                    val escaped = JSONObject.quote(priceJson.toString())
                    mainHandler.post {
                        webViewProvider()?.evaluateJavascript(
                            "window.__skycapBillingPrices && window.__skycapBillingPrices($escaped);",
                            null
                        )
                    }
                }
            }
        }
    }

    @JavascriptInterface
    fun getPrice(sku: String): String {
        return productMap[sku]?.oneTimePurchaseOfferDetails?.formattedPrice ?: ""
    }

    @JavascriptInterface
    fun restorePurchases(callbackId: String) {
        mainHandler.post {
            if (!billingClient.isReady) {
                connect()
                val payload = JSONObject().apply {
                    put("ok", true)
                    put("provider", "google_play")
                    put("restored", JSONArray())
                }
                deliverCallback(callbackId, payload)
                return@post
            }

            val params = QueryPurchasesParams.newBuilder()
                .setProductType(BillingClient.ProductType.INAPP)
                .build()

            billingClient.queryPurchasesAsync(params) { billingResult, purchases ->
                if (billingResult.responseCode != BillingClient.BillingResponseCode.OK) {
                    val payload = JSONObject().apply {
                        put("ok", false)
                        put("restored", JSONArray())
                        put("error", "Could not query Google Play purchases (${billingResult.debugMessage}).")
                    }
                    deliverCallback(callbackId, payload)
                    return@queryPurchasesAsync
                }

                val purchasedList = purchases.filter { it.purchaseState == Purchase.PurchaseState.PURCHASED }
                if (purchasedList.isEmpty()) {
                    val payload = JSONObject().apply {
                        put("ok", true)
                        put("provider", "google_play")
                        put("restored", JSONArray())
                    }
                    deliverCallback(callbackId, payload)
                    return@queryPurchasesAsync
                }

                val restoredArray = JSONArray()
                val remaining = AtomicInteger(purchasedList.size)
                for (purchase in purchasedList) {
                    val sku = purchase.products.firstOrNull() ?: ""
                    val qty = purchase.quantity.coerceAtLeast(1)
                    val consumeParams = ConsumeParams.newBuilder()
                        .setPurchaseToken(purchase.purchaseToken)
                        .build()
                    billingClient.consumeAsync(consumeParams) { consumeResult, token ->
                        if (consumeResult.responseCode == BillingClient.BillingResponseCode.OK && sku.isNotBlank()) {
                            synchronized(restoredArray) {
                                restoredArray.put(JSONObject().apply {
                                    put("provider", "google_play")
                                    put("sku", sku)
                                    put("quantity", qty)
                                    put("purchaseToken", token)
                                })
                            }
                        }
                        if (remaining.decrementAndGet() == 0) {
                            val payload = JSONObject().apply {
                                put("ok", true)
                                put("provider", "google_play")
                                put("restored", restoredArray)
                            }
                            deliverCallback(callbackId, payload)
                        }
                    }
                }
            }
        }
    }

    @JavascriptInterface
    fun startPurchase(sku: String, callbackId: String) {
        mainHandler.post {
            val details = productMap[sku]
            if (!billingClient.isReady || details == null) {
                // In debug builds on emulators without Play Console SKUs live yet, fall back to sandbox test receipt
                if (BuildConfig.DEBUG) {
                    val payload = JSONObject().apply {
                        put("ok", true)
                        put("provider", "sandbox")
                        put("sku", sku)
                        put("quantity", 1)
                        put("purchaseToken", "android_dbg_${UUID.randomUUID().toString().take(12)}")
                    }
                    deliverCallback(callbackId, payload)
                } else {
                    val payload = JSONObject().apply {
                        put("ok", false)
                        put("error", "Google Play Store product not available yet. Please try again shortly.")
                    }
                    deliverCallback(callbackId, payload)
                    connect()
                }
                return@post
            }

            pendingCallbackId = callbackId
            pendingSku = sku

            val productParamsBuilder = BillingFlowParams.ProductDetailsParams.newBuilder()
                .setProductDetails(details)
            val offerToken = details.oneTimePurchaseOfferDetails?.offerToken
            if (!offerToken.isNullOrBlank()) {
                productParamsBuilder.setOfferToken(offerToken)
            }
            val productParams = productParamsBuilder.build()
            val flowParams = BillingFlowParams.newBuilder()
                .setProductDetailsParamsList(listOf(productParams))
                .build()

            val launchResult = billingClient.launchBillingFlow(activity, flowParams)
            if (launchResult.responseCode != BillingClient.BillingResponseCode.OK) {
                val cb = pendingCallbackId
                pendingCallbackId = null
                pendingSku = null
                if (cb != null) {
                    val payload = JSONObject().apply {
                        put("ok", false)
                        put("error", "Could not start Google Play checkout (${launchResult.debugMessage}).")
                    }
                    deliverCallback(cb, payload)
                }
            }
        }
    }

    override fun onPurchasesUpdated(billingResult: BillingResult, purchases: MutableList<Purchase>?) {
        val callbackId = pendingCallbackId ?: return
        val expectedSku = pendingSku
        pendingCallbackId = null
        pendingSku = null

        if (billingResult.responseCode == BillingClient.BillingResponseCode.OK && !purchases.isNullOrEmpty()) {
            val purchase = purchases.firstOrNull { p ->
                expectedSku == null || p.products.contains(expectedSku)
            } ?: purchases.first()

            if (purchase.purchaseState == Purchase.PurchaseState.PURCHASED) {
                // Respect multi-pack quantity chosen by the player in Google Play checkout!
                val purchasedQty = purchase.quantity.coerceAtLeast(1)
                // Consume so the player can purchase credit packs repeatedly
                val consumeParams = ConsumeParams.newBuilder()
                    .setPurchaseToken(purchase.purchaseToken)
                    .build()
                billingClient.consumeAsync(consumeParams) { consumeResult, token ->
                    if (consumeResult.responseCode == BillingClient.BillingResponseCode.OK) {
                        val payload = JSONObject().apply {
                            put("ok", true)
                            put("provider", "google_play")
                            put("sku", purchase.products.firstOrNull() ?: expectedSku ?: "")
                            put("quantity", purchasedQty)
                            put("purchaseToken", token)
                        }
                        deliverCallback(callbackId, payload)
                    } else {
                        val payload = JSONObject().apply {
                            put("ok", false)
                            put("error", "Purchase verification failed to consume. Please retry.")
                        }
                        deliverCallback(callbackId, payload)
                    }
                }
                return
            }
        }

        val cancelled = billingResult.responseCode == BillingClient.BillingResponseCode.USER_CANCELED
        val payload = JSONObject().apply {
            put("ok", false)
            put("cancelled", cancelled)
            put("error", if (cancelled) "Purchase cancelled." else "Google Play checkout failed.")
        }
        deliverCallback(callbackId, payload)
    }

    private fun deliverCallback(callbackId: String, payload: JSONObject) {
        val cbQuoted = JSONObject.quote(callbackId)
        val payloadQuoted = JSONObject.quote(payload.toString())
        mainHandler.post {
            webViewProvider()?.evaluateJavascript(
                "window.__skycapBillingCallback && window.__skycapBillingCallback($cbQuoted, $payloadQuoted);",
                null
            )
        }
    }
}
