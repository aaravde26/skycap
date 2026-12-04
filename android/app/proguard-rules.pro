# Keep Android WebView JavascriptInterface methods for Google Play Billing bridge
-keepclassmembers class com.skycap.game.PlayBillingBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes *Annotation*
