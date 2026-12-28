# ArenaAI — Enhanced

A native **Android APK** that recreates the layout, look, feel and functionality of **Google AI Studio** (aistudio.google.com) — *enhanced* — with a built-in, extensible **tools & plugins system** that can gain new tools **without rebuilding the APK**.

Built for a **Redmi Note 10 Pro (MIUI, Android 13)**. Debug-signed, sideload only — not for the Play Store.

---

## Architecture

| Layer | Tech |
|---|---|
| Native shell | Kotlin + Gradle, `WebView` serving assets via `WebViewAssetLoader` (`https://appassets.androidplatform.net`) |
| UI | Self-contained web app (HTML/CSS/JS) bundled in `app/src/main/assets/` — Material Design 3, Google AI Studio layout |
| AI | **Arena API** client (OpenAI-compatible gateway, `https://api.arena.ai/v1`) — streaming chat completions, multimodal input, function calling; models listed dynamically from your key. **All requests route through the native Kotlin bridge** (`AndroidBridge.arenaRequest` / `arenaStream`), so browser CORS never blocks the API |
| Plugins | Sandboxed `<iframe>` execution behind a **permission-gated API**; manifest-driven; loads from bundled, file, or remote catalog |

The app is **powered by the Arena API** (arena.ai). The API key is entered in **Settings → Arena API** and stored only on the device (`localStorage`). It is never hard-coded or embedded in the APK.

## Features

**Google AI Studio replica**
- Collapsible left nav rail: Chat, Generate Media, Tools & Plugins, Library, Usage, Settings
- Chat playground with model picker, collapsible **Configure** panel (system instructions + *Improve prompt*, temperature, thinking effort, max output, top-P, safety toggles, structured output)
- Streaming Markdown chat with syntax-highlighted code blocks (copy button), regenerate / edit / copy / share / delete
- **Compare** mode — two models stream side-by-side
- Multimodal composer (attach images), **Generate Media** (image generation with sizes + gallery save/share), **Library** (tags, full-text search, restore), **Usage** (tokens & requests)

**Enhancements**
- Custom themes (system / dark / light) + 6 accent palettes
- Resizable panels (Configure panel drag-handle, rail width)
- Pinned chats, global search across all chat history
- Export / import chats + library as JSON
- Prompt templates, per-message token usage & latency
- Plugin quick-action buttons in the composer

## Install on a Redmi Note 10 Pro (MIUI)

1. Download `google-studio-enhanced-debug.apk` (see **Build** below).
2. On the phone: **Settings → Apps → Install unknown apps** (or *Additional settings → Privacy protection → Install unknown apps*) and allow your browser/file manager.
3. Open the APK to install. (Debug-signed build: it will not install over a Play-signed app — this is a standalone app, so that's fine.)

## API key setup (Arena API)

1. Sign in at **platform.arena.ai** → **API Keys** page → create a key (copy it once — store it safely).
2. In the app: **Settings → Arena API → paste key → Save**. The key is stored locally only.
3. Tap **Fetch models** to list the models your key can call (the model picker populates automatically).
4. The first chat message verifies the key. Usage is billed to your Arena workspace balance.

## Plugins — manifest schema

Every plugin is described by a JSON manifest:

| Field | Type | Required | Description |
|---|---|---|---|
| `id` | string | yes | Unique id, e.g. `arenaai.calculator` |
| `name` | string | yes | Display name |
| `version` | string | yes | Semantic version, e.g. `1.0.0` |
| `description` | string | yes | One-line description |
| `icon` | string | no | Emoji or icon |
| `category` | string | no | Grouping label |
| `type` | string | yes | `tool` · `panel` · `action` |
| `permissions` | string[] | no | Declared capabilities: `web_search`, `network`, `storage` |
| `entry` | string | yes | Path/URL to the plugin JS module |
| `tools` | object | no | For `tool` plugins: named functions with JSON-schema parameters |
| `actions` | object | no | For `action` plugins: named quick actions |

Example:

```json
{
  "id": "arenaai.calculator",
  "name": "Calculator",
  "version": "1.0.0",
  "description": "Evaluate math expressions locally, instantly, with no API cost.",
  "icon": "🧮",
  "category": "utility",
  "type": "tool",
  "permissions": [],
  "entry": "calculator.js",
  "tools": {
    "calculate": {
      "description": "Evaluate a math expression.",
      "parameters": {
        "type": "object",
        "properties": { "expression": { "type": "string" } },
        "required": ["expression"]
      }
    }
  }
}
```

**Plugin contract** — the entry JS calls `definePlugin(factory)`; `factory(api)` receives the permission-gated API and returns `{ tools, actions, panel }`:

```js
definePlugin((api) => ({
  tools: {
    calculate: async ({ expression }) => { /* ... */ return "42"; },
  },
}));
```

The `api` object is gated by the manifest's `permissions`:
- `api.complete(prompt, opts)` — requires `network` (calls the Arena API)
- `api.webSearch(query)` — requires `web_search` (Google-grounded search)
- `api.storage.get/set(key, value)` — requires `storage`
- `api.toast(msg)`, `api.appVersion()` — no permission

Plugins execute inside a sandboxed iframe (`sandbox="allow-scripts"`, null origin). Calling an undeclared capability is refused with `Permission denied: …`.

### Bundled plugins (5)

| Plugin | Type | Permissions |
|---|---|---|
| 🔍 Web Search | tool + action | `web_search` |
| 🧮 Calculator | tool + action | none |
| 🌍 Translator | tool + action | `network` |
| 📝 Summarizer | tool + action | `network` |
| ⌨️ JS Code Runner | tool + action | none |

### Installing plugins (no rebuild needed)

- **From file** — Tools & Plugins → *Install from file*. Pick a plugin **package** (`.json` containing `{ "manifest": {...}, "code": "definePlugin(...)" }`) from device storage.
- **From catalog URL** — Tools & Plugins → *Plugin Store*, enter a catalog/manifest URL, and **approve each install** (permissions are shown before install). The default catalog is a Supabase edge function returning a plugin list; each entry's `entry` JS is fetched and installed.
- **From GitHub** — any `plugin.json` + entry JS served over `raw.githubusercontent.com` works as a catalog entry (see the `plugins/` folder in this repo).

## Build

The sandbox used for development cannot run the Android SDK, so the APK is built with **GitHub Actions**:

- Push to any branch → `.github/workflows/build-debug.yml` runs `gradle :app:assembleDebug` on `ubuntu-latest` (JDK 17, Android SDK pre-installed, Gradle 8.4) → uploads `google-studio-enhanced-debug.apk` as a workflow artifact.
- Manual: **Actions tab → Build Debug APK → Run workflow**.

Local (requires JDK 17 + Android SDK 34):

```bash
cd google-studio-enhanced
gradle :app:assembleDebug
# APK: app/build/outputs/apk/debug/app-debug.apk
```

## Project layout

```
google-studio-enhanced/
├── .github/workflows/build-debug.yml   # CI build
├── plugins/                            # distributable plugin sources (catalog raw URLs)
├── app/
│   ├── build.gradle.kts
│   └── src/main/
│       ├── AndroidManifest.xml
│       ├── kotlin/.../MainActivity.kt  # WebView shell + native bridge
│       └── assets/
│           ├── index.html              # all screens
│           ├── css/styles.css
│           ├── js/{app,arena,plugins,markdown,storage}.js
│           └── plugins/                # 5 bundled plugins
└── README.md
```

## Limitations

- Debug-signed APK — for personal sideload use only.
- Powered by the **Arena API**: you need an Arena API key (platform.arena.ai) with balance/funds for your chosen models.
- API calls run through the native bridge (bypassing WebView CORS); the direct-fetch fallback only works if the gateway allows browser CORS.
- Media generation depends on a model available to your key that can return image content through chat completions; some models return text only (surfaced in the gallery).
- The web layer runs offline once loaded; the API key, model list, and catalog fetch require network.
- The Arena gateway does not expose Gemini-specific parameters (thinking budget, safety thresholds, grounding sources); the corresponding Configure controls are kept for look/feel and only standard generation parameters (temperature, max tokens, top-P, JSON mode) are sent.
