# Final Prompt: "Google Studio — Enhanced" APK with a Tools & Plugins System

Copy everything between the two `---` lines into an Arena.ai Agent Mode session
(arena.ai/agent) and run it.

---

Build me a native Android APK called **"Google Studio — Enhanced"** for my
Redmi Note 10 Pro (Android 11 / MIUI), based on the layout, look, feel, and
functionality of **Google AI Studio** (aistudio.google.com) — but enhanced —
with a built-in extensible **tools & plugins system** that lets the app gain
new tools and plugins without rebuilding the APK.

## Architecture

- Build it as a **native Android shell (Kotlin + Gradle, WebView-based)** that
  bundles a self-contained web app (HTML/CSS/JS) in its assets. The web app
  must faithfully replicate Google AI Studio's Material Design 3 look and
  layout, so all UI work happens in the bundled web layer; the Kotlin shell
  handles WebView setup, navigation lock-in, file uploads, and the build.
- The app talks directly to the **Gemini API**. Add a Settings screen where
  the user pastes their Gemini API key; store it locally (never hard-code it)
  and use the official `@google/genai` JavaScript SDK with streaming
  (`streamGenerateContent`), multimodal input (text + images), and
  function calling for tools.

## Layout, Look & Feel — mirror Google AI Studio, enhanced

Replicate this structure exactly, then enhance it:

1. **Collapsible left navigation rail** with: Chat (Playground), Generate
   Media, Tools & Plugins, Library, Usage, Settings.
2. **Chat / Playground screen**:
   - Model picker at the top, plus a "Compare" mode that runs the prompt on
     two models side-by-side in split columns.
   - Collapsible **Configure panel**: system instructions (with an "Improve
     prompt" assist), temperature, reasoning/thinking effort, max output,
     safety toggles, structured-output toggle.
   - Streaming chat with full **Markdown rendering** (code blocks with
     syntax highlighting + copy button), regenerate, edit, delete, and
     copy/share messages.
   - Multimodal composer: text input plus image upload.
3. **Generate Media screen**: card-based picker for image generation via a
   Gemini image model, with a prompt, size options, and a gallery of
   generated results that can be saved or shared.
4. **Library screen**: saved prompts and chats with tags, full-text search,
   and restore.
5. **Usage screen**: token usage and request counts for the session.
6. **Settings screen**: theme (Light / Dark / follow system), API key
   management, plugin catalog URL, and about.

**Enhancements over Google Studio** (these are required, not optional):
- Custom themes, resizable panels, pinned chats, and a global search across
  all history.
- Export/import of chats and the library as JSON, prompt templates, token
  usage and latency shown per message, and quick-action buttons in the
  composer for enabled tools.

## Tools & Plugins System (the core requirement)

Design and implement a real, working plugin system — not a stub:

- **Plugin manifest schema** (JSON): each plugin declares `id`, `name`,
  `version`, `description`, `icon`, `category`, `type`, `permissions`, and
  an `entry`. Plugin types:
  - `tool` — callable function exposed to the chat model via function
    calling, and also shown as a quick-action button in the composer.
  - `panel` — adds a new section/screen to the navigation rail.
  - `action` — adds a button/menu action (e.g., export, summarize).
- **PluginRegistry** that loads plugins from three sources:
  1. **Bundled**: plugins shipped in the app's `plugins/` assets.
  2. **Imported**: the user picks a plugin package (manifest + JS file) from
     device storage — this installs new tools/plugins **without rebuilding
     the APK**.
  3. **Remote catalog**: a user-configurable catalog URL in Settings that
     lists available plugins; the user must explicitly approve before one is
     installed.
- **Sandboxed execution**: plugins run as JavaScript in the web layer behind
  a permission-gated API. A plugin only gets capabilities it declared
  (e.g., `web_search`, `storage`, `network`); undeclared calls are refused.
- **Plugin Store screen**: shows installed vs. available plugins,
  enable/disable toggles, install-from-file, and install-from-URL, with
  version and permission display.
- Ship **at least 5 bundled example plugins** so the system is demonstrable
  out of the box: e.g., Web Search (via Gemini's Google Search grounding),
  Calculator, Translator, Summarizer, and a JavaScript Code Runner.

## Build & Delivery

1. Create the full project in the workspace folder `google-studio-enhanced/`
   (Kotlin WebView shell + bundled web app + plugins + Gradle wrapper).
2. Build the debug APK (`app-debug.apk`). First inspect the environment:
   - Check for Java (JDK 17+) and the Android SDK. Install a JDK if missing
     (e.g. `apt-get install openjdk-17-jdk`), and the Android SDK if missing
     (download command-line tools from dl.google.com, then
     `sdkmanager "platform-tools" "platforms;android-35" "build-tools;35.0.0"`,
     accepting licenses).
   - **If this sandbox has no network access to dl.google.com, apt
     repositories, or services.gradle.org**, do NOT give up and do NOT just
     hand over code: set up the build on **GitHub Actions**, where the
     Android SDK is pre-installed on runners. You have the GitHub connector —
     create a repo, push the project, add a workflow that runs
     `./gradlew assembleDebug` on `ubuntu-latest` with `actions/setup-java`,
     trigger the workflow, and download the APK artifact back into the
     workspace. Try the direct sandbox build first; use GitHub Actions only
     if the direct route is impossible.
3. Place the final APK at
   `google-studio-enhanced/google-studio-enhanced-debug.apk` (or report its
   exact path) so I can download it from the Workspace panel and install it
   on my phone.
4. Write a `README.md` in the project with: install instructions for Android
   11 / MIUI (enable "Install unknown apps" for the download app, then tap
   the APK), how to add a Gemini API key, how to install a plugin from file
   or from a catalog URL, and the plugin manifest schema so I can write my
   own plugins.

## Notes

- A debug-signed APK is fine — personal use on my own device, not Play
  Store.
- Verify before finishing: the build succeeds, the APK file exists, the UI
  renders correctly on a phone-sized viewport, chat streaming works with an
  API key, at least one bundled plugin loads and runs, and installing a
  plugin from a file works.
- Report at the end: APK file path, file size, build method (direct sandbox
  vs GitHub Actions), the plugin manifest schema you implemented, the bundled
  plugins, and any limitations.

---
