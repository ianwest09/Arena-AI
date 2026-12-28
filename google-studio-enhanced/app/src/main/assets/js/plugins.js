// ============================================================
// plugins.js — extensible tools & plugins system
//
// Sources:
//   1. bundled   — /plugins/<id>/plugin.json + entry JS shipped in the APK
//   2. file      — user imports a plugin JSON package from device storage
//   3. catalog   — remote catalog URL (explicit user approval on install)
//
// Each plugin runs in a sandboxed <iframe sandbox="allow-scripts"> (null origin,
// no DOM/storage access) and talks to the host through a permission-gated
// postMessage API. Undeclared capabilities are refused.
// ============================================================

import { store, uid } from "./storage.js";

const VALID_TYPES = ["tool", "panel", "action"];
const KNOWN_PERMISSIONS = ["web_search", "network", "storage"];

export const PERMISSION_LABELS = {
  web_search: "Web search (Google grounding)",
  network: "Network (Gemini API)",
  storage: "Local storage",
};

export function validateManifest(m) {
  const errs = [];
  if (!m || typeof m !== "object") return ["Manifest is not an object"];
  if (!m.id || typeof m.id !== "string") errs.push("id (string) is required");
  if (!m.name || typeof m.name !== "string") errs.push("name (string) is required");
  if (!m.version || typeof m.version !== "string") errs.push("version (string) is required");
  if (!m.type || !VALID_TYPES.includes(m.type)) errs.push(`type must be one of ${VALID_TYPES.join(", ")}`);
  if (!m.entry || typeof m.entry !== "string") errs.push("entry (string) is required");
  if (m.permissions && !Array.isArray(m.permissions)) errs.push("permissions must be an array");
  if (Array.isArray(m.permissions)) {
    for (const p of m.permissions) {
      if (!KNOWN_PERMISSIONS.includes(p)) errs.push(`unknown permission "${p}"`);
    }
  }
  return errs;
}

// ---------------- Registry ----------------

class PluginRegistry {
  constructor() {
    this.records = new Map(); // id -> {manifest, code, source}
    this.iframes = new Map(); // id -> {iframe, ready}
    this.callSeq = 0;
    this.pending = new Map();
  }

  async init() {
    await this.loadBundled();
    this.loadImported();
    await this.loadCatalog();
  }

  async loadBundled() {
    // Scan /plugins/*/plugin.json
    let dirs = [];
    try {
      const res = await fetch("./plugins/index.json");
      if (res.ok) dirs = (await res.json()).plugins || [];
    } catch (_) { /* fall through to manual list */ }
    if (!dirs.length) {
      dirs = ["web-search", "calculator", "translator", "summarizer", "code-runner"];
    }
    for (const dir of dirs) {
      try {
        const res = await fetch(`./plugins/${dir}/plugin.json`);
        if (!res.ok) continue;
        const manifest = await res.json();
        const errs = validateManifest(manifest);
        if (errs.length) { console.warn("bundled plugin manifest invalid", dir, errs); continue; }
        const codeRes = await fetch(`./plugins/${dir}/${manifest.entry}`);
        const code = await codeRes.text();
        this.records.set(manifest.id, { manifest, code, source: "bundled" });
      } catch (e) {
        console.warn("failed loading bundled plugin", dir, e);
      }
    }
  }

  loadImported() {
    for (const rec of store.plugins.imported || []) {
      try {
        const errs = validateManifest(rec.manifest);
        if (!errs.length) this.records.set(rec.manifest.id, { ...rec, source: "file" });
      } catch (_) { /* skip bad records */ }
    }
  }

  async loadCatalog() {
    const s = store.settings;
    if (!s.catalogEnabled || !s.catalogUrl) return;
    try {
      const res = await fetch(s.catalogUrl, { headers: { Accept: "application/json" } });
      if (!res.ok) return;
      const data = await res.json();
      const list = Array.isArray(data) ? data : data.plugins || [];
      store.plugins.catalog = list.map((entry) => ({
        manifest: {
          id: entry.id,
          name: entry.name,
          version: entry.version,
          description: entry.description,
          icon: entry.icon || "🧩",
          category: entry.category,
          type: entry.type,
          permissions: entry.permissions || [],
          entry: entry.entry,
          tools: entry.tools,
        },
        codeUrl: entry.entry,
        source: "catalog",
      }));
      store.save();
    } catch (e) {
      console.warn("catalog fetch failed", e);
    }
  }

  /** Install a plugin (bundled/file/catalog). `approved` must be true for catalog installs. */
  install(record, { approved = false } = {}) {
    if (record.source === "catalog" && !approved) {
      throw new Error("Catalog installs require explicit user approval.");
    }
    const errs = validateManifest(record.manifest);
    if (errs.length) throw new Error(errs.join("; "));
    const rec = { ...record, id: record.manifest.id };
    this.records.set(rec.id, rec);
    if (record.source === "file") {
      store.plugins.imported = store.plugins.imported || [];
      const idx = store.plugins.imported.findIndex((p) => p.manifest.id === rec.id);
      if (idx >= 0) store.plugins.imported.splice(idx, 1);
      store.plugins.imported.push(rec);
    }
    store.plugins.installed = store.plugins.installed || [];
    if (!store.plugins.installed.includes(rec.id)) store.plugins.installed.push(rec.id);
    store.plugins.enabled[rec.id] = true;
    store.save();
    return rec;
  }

  uninstall(id) {
    this.records.delete(id);
    store.plugins.imported = (store.plugins.imported || []).filter((p) => p.manifest.id !== id);
    store.plugins.installed = (store.plugins.installed || []).filter((p) => p !== id);
    delete store.plugins.enabled[id];
    this.disposeSandbox(id);
    store.save();
  }

  setEnabled(id, on) {
    store.plugins.enabled[id] = !!on;
    store.save();
    if (!on) this.disposeSandbox(id);
  }

  isEnabled(id) {
    return !!store.plugins.enabled[id];
  }

  getAll() {
    return [...this.records.values()]
      .filter((r) => (store.plugins.installed || []).includes(r.id))
      .sort((a, b) => (a.manifest.name || "").localeCompare(b.manifest.name || ""));
  }

  getInstalledBundledOrFile() {
    return this.getAll();
  }

  getAvailable() {
    return (store.plugins.catalog || []).filter(
      (p) => !(store.plugins.installed || []).includes(p.manifest.id)
    );
  }

  /** Tool declarations (SDK format) for enabled tool-type plugins. */
  toolDeclarations() {
    const tools = [];
    for (const rec of this.getAll()) {
      if (!this.isEnabled(rec.id) || rec.manifest.type !== "tool") continue;
      const decls = rec.manifest.tools || {};
      for (const [name, def] of Object.entries(decls)) {
        tools.push({
          functionDeclarations: [
            {
              name: `${rec.manifest.id}.${name}`,
              description: def.description || rec.manifest.description,
              parameters: def.parameters || { type: "object", properties: {} },
            },
          ],
        });
      }
    }
    return tools;
  }

  /** Execute a tool call requested by the model. */
  async executeTool(fullName, args) {
    const [pluginId, toolName] = fullName.split(".");
    const rec = this.records.get(pluginId);
    if (!rec || !(store.plugins.installed || []).includes(pluginId)) {
      throw new Error(`Plugin "${pluginId}" is not installed.`);
    }
    if (!this.isEnabled(pluginId)) throw new Error(`Plugin "${pluginId}" is disabled.`);
    const result = await this.callInSandbox(pluginId, "tool", toolName, args || {});
    return result;
  }

  /** Run a plugin action (quick-action button). */
  async runAction(pluginId, actionName, args) {
    const rec = this.records.get(pluginId);
    if (!rec) throw new Error("Plugin not installed.");
    return this.callInSandbox(pluginId, "action", actionName, args || {});
  }

  // ---------------- Sandboxed execution ----------------

  sandbox(id) {
    if (this.iframes.has(id)) return this.iframes.get(id);
    const rec = this.records.get(id);
    if (!rec) throw new Error("Plugin not installed.");

    const iframe = document.createElement("iframe");
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.style.display = "none";
    document.body.appendChild(iframe);

    const bootstrap = `
      <!doctype html><html><head><meta charset="utf-8"></head><body>
      <script>
        (function () {
          var permissions = ${JSON.stringify(rec.manifest.permissions || [])};
          var pending = {};
          window.__pending = pending;
          window.__plugin = null;

          function callHost(kind, payload) {
            return new Promise(function (resolve, reject) {
              var id = Math.random().toString(36).slice(2);
              pending[id] = { resolve: resolve, reject: reject };
              window.parent.postMessage({ type: "api", id: id, kind: kind, payload: payload }, "*");
            });
          }

          function makeApi() {
            var require = function (perm, label) {
              if (permissions.indexOf(perm) === -1) {
                throw new Error("Permission denied: " + label + " requires '" + perm + "' (not declared in manifest).");
              }
            };
            return {
              complete: async function (prompt, opts) {
                require("network", "gemini completion");
                return callHost("gemini", { prompt: prompt, opts: opts || {} });
              },
              webSearch: async function (query) {
                require("web_search", "web search");
                return callHost("webSearch", { query: query });
              },
              storage: {
                get: async function (key) {
                  require("storage", "storage access");
                  return callHost("storageGet", { key: key });
                },
                set: async function (key, value) {
                  require("storage", "storage access");
                  return callHost("storageSet", { key: key, value: value });
                },
              },
              toast: function (msg) { return callHost("toast", { message: msg }); },
              appVersion: function () { return callHost("appVersion", {}); },
            };
          }

          window.definePlugin = function (factory) {
            try {
              window.__plugin = factory(makeApi());
            } catch (e) {
              window.__pluginError = String(e && e.message || e);
            }
            window.parent.postMessage({ type: "ready", id: ${JSON.stringify(id)}, ok: !window.__pluginError, error: window.__pluginError || undefined }, "*");
          };
          window.onmessage = async function (e) {
            var msg = e.data;
            if (!msg || msg.type !== "call") return;
            try {
              var api = makeApi();
              var result;
              if (msg.kind === "tool") {
                var fn = window.__plugin && window.__plugin.tools && window.__plugin.tools[msg.name];
                if (typeof fn !== "function") throw new Error("No such tool: " + msg.name);
                result = await fn(msg.args, api);
              } else if (msg.kind === "action") {
                var an = window.__plugin && window.__plugin.actions && window.__plugin.actions[msg.name];
                if (typeof an !== "function") throw new Error("No such action: " + msg.name);
                result = await an(msg.args, api);
              } else if (msg.kind === "panel") {
                result = (window.__plugin && window.__plugin.panel) || "";
              }
              window.parent.postMessage({ type: "result", id: msg.id, ok: true, result: result === undefined ? null : result }, "*");
            } catch (err) {
              window.parent.postMessage({ type: "result", id: msg.id, ok: false, error: String(err && err.message || err) }, "*");
            }
          };
        })();
      </script>
      <script>
        ${rec.code}
      </script>
      </body></html>`;

    const entry = { iframe, ready: false, bootstrap };
    this.iframes.set(id, entry);

    iframe.onload = () => {
      // the iframe posts 'ready' itself
    };

    window.addEventListener("message", this._messageHandler = (ev) => {
      if (ev.source !== iframe.contentWindow) return;
      const msg = ev.data;
      if (!msg) return;
      if (msg.type === "ready" && msg.id === id) {
        entry.ready = true;
      } else if (msg.type === "result" && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.ok) p.resolve(msg.result);
        else p.reject(new Error(msg.error));
      } else if (msg.type === "api") {
        // permission-gated host API called by the plugin
        this._handleApiCall(rec, msg).then((result) => {
          iframe.contentWindow.postMessage({ type: "apiResult", id: msg.id, result }, "*");
        }).catch((err) => {
          iframe.contentWindow.postMessage({ type: "apiResult", id: msg.id, error: String(err.message || err) }, "*");
        });
      }
    });

    // allow plugins with async definePlugin-less registration a moment
    entry.timeout = setTimeout(() => { entry.ready = true; }, 1500);
    iframe.srcdoc = bootstrap;
    return entry;
  }

  async _handleApiCall(rec, msg) {
    const declared = rec.manifest.permissions || [];
    const requirePerm = (perm, label) => {
      if (!declared.includes(perm)) {
        throw new Error(`Permission denied: ${label} requires "${perm}" (not declared).`);
      }
    };
    switch (msg.kind) {
      case "gemini": {
        requirePerm("network", "Gemini API access");
        const { streamChat } = await import("./gemini.js");
        let out = "";
        await streamChat({
          model: msg.payload.opts?.model || "gemini-2.5-flash",
          contents: [{ role: "user", parts: [{ text: msg.payload.prompt }] }],
          onText: (t) => { out += t; },
        });
        return out;
      }
      case "webSearch": {
        requirePerm("web_search", "Web search");
        const { groundedAnswer } = await import("./gemini.js");
        let out = "";
        await groundedAnswer({
          query: msg.payload.query,
          onText: (t) => { out += t; },
        });
        return { text: out };
      }
      case "storageGet": {
        requirePerm("storage", "Storage access");
        const all = JSON.parse(localStorage.getItem("arenaai.v1") || "{}");
        return (all.pluginStorage && all.pluginStorage[msg.payload.key]) ?? null;
      }
      case "storageSet": {
        requirePerm("storage", "Storage access");
        const all = JSON.parse(localStorage.getItem("arenaai.v1") || "{}");
        all.pluginStorage = all.pluginStorage || {};
        all.pluginStorage[msg.payload.key] = msg.payload.value;
        localStorage.setItem("arenaai.v1", JSON.stringify(all));
        return true;
      }
      case "toast":
        window.__toast?.(msg.payload.message);
        return true;
      case "appVersion":
        return "1.0.0";
      default:
        throw new Error(`Unknown API call: ${msg.kind}`);
    }
  }

  callInSandbox(id, kind, name, args) {
    return new Promise((resolve, reject) => {
      const entry = this.sandbox(id);
      const callId = `call-${++this.callSeq}`;
      const timer = setTimeout(() => {
        this.pending.delete(callId);
        reject(new Error("Plugin call timed out"));
      }, 30000);
      this.pending.set(callId, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      const doCall = () => {
        entry.iframe.contentWindow.postMessage(
          { type: "call", id: callId, kind, name, args }, "*"
        );
      };
      if (entry.ready) doCall();
      else {
        const wait = setInterval(() => {
          if (entry.ready) { clearInterval(wait); doCall(); }
        }, 60);
        setTimeout(() => clearInterval(wait), 10000);
      }
    });
  }

  disposeSandbox(id) {
    const entry = this.iframes.get(id);
    if (!entry) return;
    try { entry.iframe.remove(); } catch (_) {}
    this.iframes.delete(id);
  }
}

export const registry = new PluginRegistry();

/** Import a plugin from raw JSON text (file or URL fetch). */
export async function importPluginJson(text, { source = "file" } = {}) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("Plugin file is not valid JSON.");
  }
  // package format: {manifest, code} | single manifest with inline entry | catalog list
  if (Array.isArray(data)) throw new Error("That looks like a catalog list, not a single plugin.");
  if (data.manifest && data.code) {
    return registry.install({ manifest: data.manifest, code: data.code, source }, { approved: source !== "file" });
  }
  // single manifest with entry pointing at a JS file/URL
  const errs = validateManifest(data);
  if (errs.length) throw new Error(errs.join("; "));
  const res = await fetch(data.entry);
  const code = await res.text();
  return registry.install({ manifest: data, code, source }, { approved: source !== "file" });
}

export function manifestToPackage(manifest, code) {
  return JSON.stringify({ manifest, code }, null, 2);
}
