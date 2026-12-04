# Publishing SKYCAP to Android & the Google Play Store

This project includes both the live multiplayer **Node.js server** and the native **Android Kotlin + Google Play Billing v7 app** in `android/`.

---

## 1. Deploy Your Live Multiplayer Server (Required for Play Store)
Players around the world connect over HTTPS / WebSockets (`wss://`).

1. Push this folder to a GitHub repository.
2. Deploy to **Render** (using the included `render.yaml`), **Railway**, or **Fly.io** (using `Dockerfile`).
3. Copy your live HTTPS URL (for example: `https://skycap-server.onrender.com`).
4. Paste it into `android/gradle.properties`:
   ```properties
   SKYCAP_PROD_URL=https://your-live-server-url.com
   ```

---

## 2. Configure Your Upload Keystore (One-Time)
Generate a Play Store upload keystore inside `android/`:

```powershell
& "C:\Program Files\Android\Android Studio\jbr\bin\keytool.exe" -genkey -v `
  -keystore android\skycap-upload-key.jks `
  -keyalg RSA -keysize 2048 -validity 10000 -alias skycap
```

Then copy `android/keystore.properties.example` to `android/keystore.properties` and fill in your passwords. *(Both `.jks` and `keystore.properties` are already in `.gitignore`.)*

---

## 3. Build the Signed Android App Bundle (`.aab`)
Google Play requires an `.aab` (not `.apk`) for Play Store submissions:

```powershell
cd android
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
.\gradlew.bat bundleRelease
```

Your uploadable bundle will be at:
`android\app\build\outputs\bundle\release\app-release.aab`

---

## 4. Set Up Google Play Console & In-App Credits
1. Open [Google Play Console](https://play.google.com/console) ($25 one-time developer fee) and create a new app named **SKYCAP** with package ID `com.skycap.game` (or edit `applicationId` in `android/app/build.gradle.kts` before first upload).
2. Under **Monetize -> Products -> In-app products**, create these **4 exact Product IDs** (already wired in `PlayBillingBridge.kt` and `game-engine.js`):
   - `skycap_credits_250` — Starter Pack (250 CR) — `$0.99`
   - `skycap_credits_750` — Builder Pack (750 CR) — `$2.99`
   - `skycap_credits_2000` — Skyline Pack (2,000 CR) — `$6.99`
   - `skycap_credits_5000` — Architect Vault (5,000 CR) — `$14.99`
3. Upload `app-release.aab` to **Internal Testing** first to test real Play Billing checkout with your License Tester Gmail account!
4. Complete the Play Store listing:
   - App icon (512×512 PNG), feature graphic (1024×500 PNG), 2+ phone screenshots
   - Privacy Policy URL (required for apps with internet & in-app purchases)
   - Content rating & Data Safety questionnaire

---

## 5. Testing Locally on an Android Emulator
1. Ensure the Node.js server is running (`npm start` on port `3000`).
2. Debug builds point automatically to `http://10.0.2.2:3000` (which reaches your PC's `localhost:3000` from the Android Emulator).
3. Build & install on an emulator or USB phone:
   ```powershell
   cd android
   $env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
   .\gradlew.bat assembleDebug
   ```
