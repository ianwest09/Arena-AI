# Prompt: Build an Arena.ai APK in Arena Agent Mode

Copy everything between the two `---` lines into an Arena.ai Agent Mode session
(arena.ai/agent) and run it.

---

Build me a native Android APK that runs https://arena.ai (the Arena AI web app)
inside an in-app WebView, so I can use Arena directly from my Redmi Note 10 Pro
(Android 11 / MIUI) without opening a browser.

Do NOT build a new web app or reimplement Arena. Arena already exists at
https://arena.ai — I want a thin, reliable native Android wrapper that loads it.

## Requirements

1. Create a complete, buildable Android project (Kotlin + Gradle) in the
   workspace folder `arena-apk/`:
   - A WebView-based MainActivity that loads `https://arena.ai` with
     JavaScript enabled and DOM storage enabled (localStorage/sessionStorage
     MUST work, since Arena relies on them for auth state and client-side
     routing), plus cacheMode LOAD_DEFAULT for offline fallback.
   - A WebViewClient that keeps ALL navigation inside the app — links and
     redirects must never bounce out to the browser.
   - A WebChromeClient wired up so file uploads / camera prompts from Arena
     work instead of silently failing.
   - A loading progress bar, proper back-button behavior (Back walks the web
     history first and only exits the app when there is nowhere left to go),
     and an error/offline screen with a retry button instead of a blank page.
   - AndroidManifest.xml with the INTERNET permission, a launcher icon
     (adaptive icon), minSdk 26, targetSdk 35.
   - Include the Gradle wrapper so the project builds with
     `./gradlew assembleDebug`.

2. Build the debug APK (`app-debug.apk`). First inspect the environment:
   - Check for Java (JDK 17+), Gradle, and the Android SDK. If Java is missing,
     install a JDK (e.g. `apt-get install openjdk-17-jdk`).
   - If the Android SDK is missing, download Android command-line tools
     (https://dl.google.com/android/repository/commandlinetools-linux-<latest>_latest.zip),
     install `platform-tools`, `platforms;android-35` and
     `build-tools;35.0.0` via sdkmanager, and accept licenses.
   - If this sandbox has NO network access to dl.google.com, apt repositories,
     or services.gradle.org, DO NOT give up and DO NOT just hand me code:
     instead set up the build on GitHub Actions, where the Android SDK is
     pre-installed on runners. You have the GitHub connector: create a repo,
     push this project, add a workflow that runs
     `./gradlew assembleDebug` on `ubuntu-latest` using `actions/setup-java`
     (setup-java can provision the Android SDK), trigger the workflow run, and
     download the APK artifact back into the workspace.
   - Try the direct sandbox build first; only use the GitHub Actions route if
     direct build is impossible.

3. Place the final APK in the workspace at
   `arena-apk/arena-app-debug.apk` (or report its exact path if that is not
   possible) so I can download it from the Workspace panel and install it on
   my phone.

4. Write a short `README.md` inside `arena-apk/` with install instructions for
   Android 11 / MIUI (enable "Install unknown apps" for the app used to
   download the APK, then tap the APK file to install), and a note that the
   debug-signed APK is fine for personal use.

## Notes

- A debug-signed APK is fine — I am installing it on my own device, not
  publishing to the Play Store.
- If arena.ai behaves incorrectly in the WebView (blank screen, redirect
  loops, or blocking the WebView user agent), override the user agent with a
  standard Chrome UA string and adjust WebView settings; test and verify the
  page actually renders before finishing.
- Verify the build succeeds and the APK file actually exists at the end.
  Report: the exact file path, the APK file size, how the build was done
  (direct sandbox vs GitHub Actions), and any limitations (WebView behavior
  vs full browser, login/cookie persistence inside the app's data, etc.).

---
