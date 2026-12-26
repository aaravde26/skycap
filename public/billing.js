(() => {
  'use strict';

  const PLAY_BILLING_METHOD = 'https://play.google.com/billing';

  class SkycapBilling {
    constructor() {
      this.provider = 'sandbox'; // 'android_native' | 'google_play_twa' | 'sandbox'
      this.digitalGoodsService = null;
      this.localizedPrices = new Map();
      this._pendingCallbacks = new Map();
      this._initPromise = this._detectProvider();

      // Callback receiver invoked by Android native WebView BillingClient
      window.__skycapBillingCallback = (callbackId, payloadJson) => {
        const resolver = this._pendingCallbacks.get(callbackId);
        if (!resolver) return;
        this._pendingCallbacks.delete(callbackId);
        try {
          const parsed = typeof payloadJson === 'string' ? JSON.parse(payloadJson) : payloadJson;
          resolver(parsed);
        } catch {
          resolver({ ok: false, error: 'Invalid billing response.' });
        }
      };

      // Optional price-update push from Android BillingClient once Play SKUs load
      window.__skycapBillingPrices = (pricesJson) => {
        try {
          const map = typeof pricesJson === 'string' ? JSON.parse(pricesJson) : pricesJson;
          if (map && typeof map === 'object') {
            for (const [sku, formatted] of Object.entries(map)) {
              this.localizedPrices.set(sku, String(formatted));
            }
          }
        } catch {
          // Ignore malformed price updates
        }
      };
    }

    async _detectProvider() {
      // 1. Native Android WebView bridge (Google Play BillingClient in Kotlin)
      if (
        window.AndroidBilling &&
        (typeof window.AndroidBilling.startPurchase === 'function' ||
          typeof window.AndroidBilling.purchase === 'function')
      ) {
        this.provider = 'android_native';
        return this.provider;
      }

      // 2. Google Play Billing via Digital Goods API (Android Play Store TWA)
      if (typeof window.getDigitalGoodsService === 'function') {
        try {
          const svc = await window.getDigitalGoodsService(PLAY_BILLING_METHOD);
          if (svc) {
            this.digitalGoodsService = svc;
            this.provider = 'google_play_twa';
            return this.provider;
          }
        } catch {
          // Not running inside Play Store TWA; fall back to sandbox
        }
      }

      this.provider = 'sandbox';
      return this.provider;
    }

    async ready() {
      await this._initPromise;
      return this.provider;
    }

    getProviderLabel() {
      if (this.provider === 'android_native') return 'Google Play Billing';
      if (this.provider === 'google_play_twa') return 'Google Play Billing';
      return 'Secure Checkout';
    }

    async loadLocalizedPrices(skus) {
      await this._initPromise;

      if (this.provider === 'android_native' && window.AndroidBilling && typeof window.AndroidBilling.getPrice === 'function') {
        for (const sku of skus || []) {
          try {
            const p = window.AndroidBilling.getPrice(sku);
            if (p) this.localizedPrices.set(sku, String(p));
          } catch {
            // Ignore per-SKU lookup errors
          }
        }
        return;
      }

      if (this.provider !== 'google_play_twa' || !this.digitalGoodsService || !Array.isArray(skus) || skus.length === 0) {
        return;
      }
      try {
        const details = await this.digitalGoodsService.getDetails(skus);
        for (const item of details) {
          if (item && item.itemId && item.price) {
            const fmt = new Intl.NumberFormat(undefined, {
              style: 'currency',
              currency: item.price.currency,
            }).format(Number(item.price.value));
            this.localizedPrices.set(item.itemId, fmt);
          }
        }
      } catch {
        // Fallback to default USD display strings
      }
    }

    getDisplayPrice(pack) {
      return this.localizedPrices.get(pack.sku) || pack.priceUsd;
    }

    async purchasePack(pack) {
      await this._initPromise;

      // Path A: Native Android WebView BillingClient bridge
      if (this.provider === 'android_native' && window.AndroidBilling) {
        if (typeof window.AndroidBilling.startPurchase === 'function') {
          const callbackId = `cb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
          return await new Promise((resolve) => {
            this._pendingCallbacks.set(callbackId, resolve);
            try {
              window.AndroidBilling.startPurchase(pack.sku, callbackId);
            } catch (err) {
              this._pendingCallbacks.delete(callbackId);
              resolve({ ok: false, error: 'Could not launch Google Play Billing.' });
            }
          });
        }
        const res = await window.AndroidBilling.purchase(pack.sku);
        if (!res || !res.purchaseToken) {
          return { ok: false, cancelled: true, error: 'Purchase cancelled.' };
        }
        return {
          ok: true,
          provider: 'google_play',
          sku: pack.sku,
          purchaseToken: res.purchaseToken,
        };
      }

      // Path B: Google Play Billing via W3C Digital Goods + Payment Request API (TWA)
      if (this.provider === 'google_play_twa' && this.digitalGoodsService && typeof window.PaymentRequest === 'function') {
        try {
          const paymentMethods = [
            {
              supportedMethods: PLAY_BILLING_METHOD,
              data: { sku: pack.sku },
            },
          ];
          const paymentDetails = {
            total: {
              label: `${pack.name} (${pack.credits} CR)`,
              amount: { currency: 'USD', value: pack.priceUsd.replace(/[^0-9.]/g, '') || '0.99' },
            },
          };
          const request = new PaymentRequest(paymentMethods, paymentDetails);
          const response = await request.show();
          const { purchaseToken } = response.details || {};
          await response.complete('success');

          if (purchaseToken && typeof this.digitalGoodsService.consume === 'function') {
            await this.digitalGoodsService.consume(purchaseToken);
          }

          return {
            ok: true,
            provider: 'google_play',
            sku: pack.sku,
            purchaseToken,
          };
        } catch (err) {
          return {
            ok: false,
            cancelled: true,
            error: err && err.name === 'AbortError' ? 'Purchase cancelled.' : 'Google Play checkout did not complete.',
          };
        }
      }

      // Path C: Local / Web Sandbox Test Mode (instant test receipt)
      const rand = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
      return {
        ok: true,
        provider: 'sandbox',
        sku: pack.sku,
        quantity: 1,
        purchaseToken: `sandbox_${rand}`,
      };
    }

    async restorePurchases() {
      await this._initPromise;

      // Path A: Native Android Google Play BillingClient unconsumed purchase recovery
      if (
        this.provider === 'android_native' &&
        window.AndroidBilling &&
        typeof window.AndroidBilling.restorePurchases === 'function'
      ) {
        const callbackId = `rst_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        return await new Promise((resolve) => {
          this._pendingCallbacks.set(callbackId, resolve);
          try {
            window.AndroidBilling.restorePurchases(callbackId);
          } catch {
            this._pendingCallbacks.delete(callbackId);
            resolve({ ok: false, restored: [], error: 'Could not query Google Play purchases.' });
          }
        });
      }

      // Path B: Google Play TWA Digital Goods API
      if (
        this.provider === 'google_play_twa' &&
        this.digitalGoodsService &&
        typeof this.digitalGoodsService.listPurchases === 'function'
      ) {
        try {
          const list = await this.digitalGoodsService.listPurchases();
          const restored = [];
          for (const item of list || []) {
            if (item && item.itemId && item.purchaseToken) {
              if (typeof this.digitalGoodsService.consume === 'function') {
                await this.digitalGoodsService.consume(item.purchaseToken);
              }
              restored.push({
                provider: 'google_play',
                sku: item.itemId,
                quantity: 1,
                purchaseToken: item.purchaseToken,
              });
            }
          }
          return { ok: true, provider: 'google_play', restored };
        } catch {
          return { ok: false, restored: [], error: 'Could not check Google Play purchases.' };
        }
      }

      // Path C: Cloud account sync (web or older bridge)
      return { ok: true, provider: 'server_sync', restored: [] };
    }
  }

  window.SkycapBilling = new SkycapBilling();
})();
