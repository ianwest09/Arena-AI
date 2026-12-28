// ============================================================
// arena.js — Arena API client (OpenAI-compatible gateway)
// Base URL: https://api.arena.ai/v1 (configurable in Settings)
//
// All requests are routed through the native Kotlin bridge
// (AndroidBridge.arenaRequestAsync / arenaStream) so the WebView's
// browser CORS policy never blocks the call. A fetch() fallback
// is kept for environments without the bridge.
//
// Requests are async (background thread in Kotlin) and streams are
// keyed by id, so concurrent streams (Compare mode) don't collide.
//
// Streaming, multimodal, function calling, token stats.
// The app layer still passes Gemini-style `contents`, converted here.
// ============================================================

import { store } from "./storage.js";

export const DEFAULT_BASE_URL = "https://api.arena.ai/v1";
export const MODELS = ["arena-auto"];
export const MEDIA_MODELS = ["arena-auto"];

function baseUrl() {
  const b = (store.settings.arenaBaseUrl || DEFAULT_BASE_URL).trim().replace(/\/+$/, "");
  return b || DEFAULT_BASE_URL;
}

function authHeader() {
  const key = store.settings.apiKey;
  if (!key) {
    throw new Error("No Arena API key set. Open Settings → Arena API and paste your key.");
  }
  return "Bearer " + key;
}

function hasBridge() {
  return typeof window !== "undefined" &&
    window.AndroidBridge &&
    typeof window.AndroidBridge.arenaRequestAsync === "function" &&
    typeof window.AndroidBridge.arenaStream === "function";
}

// Dispatchers the native bridge calls back into. They route to the
// per-request / per-stream callback registries (set up by the callers).
if (typeof window !== "undefined") {
  if (typeof window.__arenaRequestCb !== "function") {
    window.__arenaRequestCb = (requestId, raw) => {
      const cbs = window.__arenaRequestCbs || {};
      const cb = cbs[requestId];
      if (cb) cb(requestId, raw);
    };
  }
  if (typeof window.__arenaStreamCb !== "function") {
    window.__arenaStreamCb = (streamId, payload) => {
      const cbs = window.__arenaStreamCbs || {};
      const cb = cbs[streamId];
      if (cb) cb(streamId, payload);
    };
  }
}

/** Actionable hint for common HTTP failures. */
function httpHint(status) {
  if (status === 401 || status === 403) {
    return " — check your Arena API key (platform.arena.ai → API Keys) and that it can access this model";
  }
  if (status === 402) {
    return " — your Arena workspace balance is empty; top up at platform.arena.ai";
  }
  if (status === 404) {
    return " — the model or endpoint was not found; tap Fetch models and pick an available model";
  }
  if (status === 429) {
    return " — rate limited (all keys share one limit); wait a moment and retry";
  }
  return "";
}

function extractApiMessage(bodyText, fallback) {
  try {
    const parsed = JSON.parse(bodyText || "{}");
    return parsed.error?.message || parsed.message || parsed.error || fallback;
  } catch (_) {
    return fallback;
  }
}

// ---------- non-streaming requests ----------

/** Native async request returning a promise of the parsed {status, body} JSON. */
function bridgeRequest(url, method, body) {
  return new Promise((resolve, reject) => {
    const requestId = "req-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8);
    const cbs = (window.__arenaRequestCbs = window.__arenaRequestCbs || {});
    const timer = setTimeout(() => {
      if (cbs[requestId]) {
        delete cbs[requestId];
        reject(new Error("Arena API request timed out"));
      }
    }, 90000);
    cbs[requestId] = (rid, raw) => {
      if (rid !== requestId) return;
      clearTimeout(timer);
      delete cbs[requestId];
      try {
        if (!Object.keys(cbs).length) delete window.__arenaRequestCbs;
      } catch (_) { window.__arenaRequestCbs = null; }
      try {
        resolve(JSON.parse(raw));
      } catch (_) {
        reject(new Error("Bad response from bridge"));
      }
    };
    try {
      window.AndroidBridge.arenaRequestAsync(url, method, body || "", authHeader(), requestId);
    } catch (e) {
      clearTimeout(timer);
      delete cbs[requestId];
      reject(e);
    }
  });
}

/** Perform a request and return parsed JSON. Throws on network/HTTP errors. */
async function apiRequestJson(path, method = "GET", bodyObj = null) {
  const url = baseUrl() + path;
  const body = bodyObj ? JSON.stringify(bodyObj) : "";

  if (hasBridge()) {
    let res;
    try {
      res = await bridgeRequest(url, method, body);
    } catch (e) {
      throw new Error("Arena API request failed: " + (e.message || e));
    }
    if (res.status === 0) {
      throw new Error("Cannot reach the Arena API at " + baseUrl() + " — " + (res.body || "network error"));
    }
    if (res.status < 200 || res.status >= 300) {
      throw new Error("HTTP " + res.status + httpHint(res.status) + ": " + extractApiMessage(res.body, res.body || ""));
    }
    try {
      return JSON.parse(res.body || "{}");
    } catch (e) {
      throw new Error("Invalid JSON from Arena API: " + e.message);
    }
  }

  // Fallback: direct fetch (works only if the gateway allows CORS).
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { Authorization: authHeader(), "Content-Type": "application/json" },
      body: body || undefined,
    });
  } catch (e) {
    throw new Error(
      "Cannot reach the Arena API at " + baseUrl() + " from the web layer (CORS/network). " +
      "The native bridge is required — rebuild the APK. (" + (e.message || e) + ")"
    );
  }
  if (!res.ok) {
    let msg = "HTTP " + res.status + httpHint(res.status);
    try {
      msg += ": " + extractApiMessage(await res.text(), "");
    } catch (_) {}
    throw new Error(msg);
  }
  return res.json();
}

/** List models available to the configured key. */
export async function getModels() {
  const data = await apiRequestJson("/models", "GET");
  const ids = (data.data || data.models || [])
    .map((m) => (typeof m === "string" ? m : m.id))
    .filter(Boolean);
  return ids.length ? ids : MODELS;
}

/** Validate the API key with a models listing. */
export async function testKey() {
  await getModels();
  return true;
}

// ---------- streaming ----------

/**
 * Stream an SSE response. `onEvent(payload)` receives each raw `data:` payload
 * (already unwrapped from the `data:` prefix). Resolves when the stream ends.
 */
function streamSSE(path, bodyObj, onEvent) {
  const url = baseUrl() + path;
  const body = JSON.stringify(bodyObj);

  if (hasBridge()) {
    const streamId = "stream-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8);
    return new Promise((resolve, reject) => {
      let settled = false;
      let timer = null;
      const cbs = (window.__arenaStreamCbs = window.__arenaStreamCbs || {});
      const finish = (fn, arg) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        delete cbs[streamId];
        try {
          if (!Object.keys(cbs).length) delete window.__arenaStreamCbs;
        } catch (_) { window.__arenaStreamCbs = null; }
        fn(arg);
      };
      cbs[streamId] = (sid, payload) => {
        if (sid !== streamId) return;
        try {
          const obj = JSON.parse(payload);
          if (obj.done) { finish(resolve); return; }
          if (obj.error) { finish(reject, new Error(obj.error)); return; }
          onEvent(payload);
        } catch (_) {
          onEvent(payload);
        }
      };
      try {
        window.AndroidBridge.arenaStream(url, body, authHeader(), streamId);
      } catch (e) {
        finish(reject, e);
      }
      timer = setTimeout(() => finish(reject, new Error("Stream timed out after 180s")), 180000);
    });
  }

  // Fallback: direct fetch streaming (works only if the gateway allows CORS).
  return (async () => {
    let res;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { Authorization: authHeader(), "Content-Type": "application/json" },
        body,
      });
    } catch (e) {
      throw new Error(
        "Cannot reach the Arena API at " + baseUrl() + " from the web layer (CORS/network). " +
        "The native bridge is required — rebuild the APK. (" + (e.message || e) + ")"
      );
    }
    if (!res.ok) {
      let msg = "HTTP " + res.status + httpHint(res.status);
      try {
        msg += ": " + extractApiMessage(await res.text(), "");
      } catch (_) {}
      throw new Error(msg);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const events = buf.split("\n\n");
      buf = events.pop();
      for (const evt of events) {
        for (const line of evt.split("\n")) {
          const t = line.trim();
          if (!t.startsWith("data:")) continue;
          const payload = t.slice(5).trim();
          if (payload === "[DONE]") continue;
          onEvent(payload);
        }
      }
    }
  })();
}

// ---------- format conversion ----------

function safeParse(s) {
  try {
    return JSON.parse(s || "{}");
  } catch (_) {
    return {};
  }
}

/** Convert Gemini-style contents → OpenAI chat messages. */
function toOpenAIMessages(contents) {
  const messages = [];
  let pendingToolIds = [];

  for (const c of contents) {
    const parts = c.parts || [];

    if (c.role === "user") {
      // Tool responses emitted by the model round (paired by order).
      const frs = parts.filter((p) => p.functionResponse);
      if (frs.length && pendingToolIds.length) {
        frs.forEach((p, i) => {
          messages.push({
            role: "tool",
            tool_call_id: pendingToolIds[i] || "call_" + i,
            content: JSON.stringify(
              p.functionResponse.response?.result ?? p.functionResponse.response ?? ""
            ),
          });
        });
        pendingToolIds = [];
        continue;
      }
      // System instructions arrive wrapped in a user message.
      if (parts.length && typeof parts[0].text === "string" && parts[0].text.startsWith("<system_instructions>")) {
        const sys = parts[0].text
          .replace(/^<system_instructions>\s*/, "")
          .replace(/\s*<\/system_instructions>$/, "");
        if (sys.trim()) messages.push({ role: "system", content: sys });
        continue;
      }
      const content = [];
      for (const p of parts) {
        if (p.text) content.push({ type: "text", text: p.text });
        else if (p.inlineData) {
          content.push({
            type: "image_url",
            image_url: {
              url: "data:" + (p.inlineData.mimeType || "image/png") + ";base64," + p.inlineData.data,
            },
          });
        }
      }
      messages.push({ role: "user", content: content.length ? content : "" });
    } else {
      // assistant
      let text = "";
      const tcs = [];
      for (const p of parts) {
        if (p.text) text += p.text;
        if (p.functionCall) {
          tcs.push({
            id: "call_" + tcs.length,
            type: "function",
            function: { name: p.functionCall.name, arguments: JSON.stringify(p.functionCall.args || {}) },
          });
        }
      }
      const msg = { role: "assistant", content: text || null };
      if (tcs.length) {
        msg.tool_calls = tcs;
        pendingToolIds = tcs.map((t) => t.id);
      }
      messages.push(msg);
    }
  }
  return messages;
}

/** Convert plugin tool declarations (SDK format) → OpenAI tools. */
function toOpenAITools(tools) {
  const out = [];
  for (const group of tools) {
    for (const decl of group.functionDeclarations || []) {
      out.push({
        type: "function",
        function: {
          name: decl.name,
          description: decl.description || "",
          parameters: decl.parameters || { type: "object", properties: {} },
        },
      });
    }
  }
  return out;
}

function mapUsage(u) {
  return {
    promptTokenCount: u.prompt_tokens ?? 0,
    candidatesTokenCount: u.completion_tokens ?? 0,
    totalTokenCount: u.total_tokens ?? 0,
  };
}

/** Accumulate SSE payloads into text, tool calls and usage. */
function accumulate(payload, state) {
  let obj;
  try {
    obj = JSON.parse(payload);
  } catch (_) {
    return;
  }
  const delta = obj.choices?.[0]?.delta;
  if (delta?.content) {
    state.text += delta.content;
    state.onText(delta.content);
  }
  if (delta?.tool_calls) {
    for (const d of delta.tool_calls) {
      const i = d.index ?? 0;
      state.toolAcc[i] = state.toolAcc[i] || { id: "", name: "", args: "" };
      if (d.id) state.toolAcc[i].id = d.id;
      if (d.function?.name) state.toolAcc[i].name = d.function.name;
      if (d.function?.arguments) state.toolAcc[i].args += d.function.arguments;
    }
  }
  if (obj.usage) state.usage = obj.usage;
}

/**
 * Stream a chat completion through the Arena API.
 * @param {object} opts
 *   model, contents (Gemini-style), tools (SDK tool declarations),
 *   toolExecutor(fnCall) -> Promise<result>,
 *   onText(delta), onUsage(usage), onDone(text, meta), onError(err)
 */
export async function streamChat({
  model = "arena-auto",
  contents,
  tools = null,
  toolExecutor = null,
  onText = () => {},
  onUsage = () => {},
  onDone = () => {},
  onError = (e) => { console.error(e); },
  maxRounds = 6,
}) {
  try {
    let messages = toOpenAIMessages(contents);
    const openaiTools = tools && tools.length ? toOpenAITools(tools) : undefined;
    let lastUsage = null;

    for (let round = 0; round < maxRounds; round++) {
      const s = store.settings;
      const body = {
        model,
        messages,
        stream: true,
        temperature: s.temperature,
        max_tokens: s.maxTokens,
        top_p: s.topP,
        stream_options: { include_usage: true },
      };
      if (openaiTools) body.tools = openaiTools;
      if (s.structuredOutput && s.responseSchema) {
        try {
          JSON.parse(s.responseSchema);
          body.response_format = { type: "json_object" };
        } catch (_) { /* invalid schema — ignore */ }
      }

      const state = { text: "", onText, toolAcc: {}, usage: null };
      await streamSSE("/chat/completions", body, (payload) => accumulate(payload, state));

      if (state.usage) {
        lastUsage = mapUsage(state.usage);
        onUsage(lastUsage);
      }

      const toolCalls = Object.keys(state.toolAcc).map((i) => state.toolAcc[i]).filter((t) => t.name);
      if (!toolCalls.length) {
        onDone(state.text, { usage: lastUsage, functionCalls: [] });
        return;
      }

      // Execute requested tool calls, then let the model continue with results.
      messages.push({
        role: "assistant",
        content: state.text || null,
        tool_calls: toolCalls.map((t) => ({
          id: t.id,
          type: "function",
          function: { name: t.name, arguments: t.args },
        })),
      });
      for (const t of toolCalls) {
        let result;
        try {
          result = toolExecutor ? await toolExecutor({ name: t.name, args: safeParse(t.args) }) : `Function "${t.name}" is not available.`;
        } catch (e) {
          result = `Error: ${e.message}`;
        }
        messages.push({ role: "tool", tool_call_id: t.id, content: String(result) });
      }
    }

    onDone("", { usage: lastUsage, functionCalls: [], stopped: "max tool rounds reached" });
  } catch (e) {
    onError(e);
    throw e;
  }
}

/**
 * Plain completion used by the web-search permission API.
 * Arena has no built-in grounding tool, so this is a regular completion.
 */
export async function groundedAnswer({ query, onText, onDone, onError }) {
  try {
    const data = await apiRequestJson("/chat/completions", "POST", {
      model: store.settings.lastModel || "arena-auto",
      messages: [{ role: "user", content: query }],
      max_tokens: 1024,
    });
    const text = data.choices?.[0]?.message?.content || "";
    onText?.(text);
    onDone?.(text, { sources: [] });
  } catch (e) {
    onError?.(e);
  }
}

/** Generate an image via an Arena model through chat completions. */
export async function generateImage({ model, prompt, aspectRatio = "1:1", onDone, onError }) {
  try {
    const sizeNote = aspectRatio && aspectRatio !== "1:1" ? ` (aspect ratio ${aspectRatio})` : "";
    const data = await apiRequestJson("/chat/completions", "POST", {
      model: model || store.settings.mediaModel || "arena-auto",
      messages: [{ role: "user", content: prompt + sizeNote }],
      max_tokens: 4096,
    });
    const content = data.choices?.[0]?.message?.content;

    if (Array.isArray(content)) {
      for (const block of content) {
        if (block.type === "image_url" && block.image_url?.url) {
          const url = block.image_url.url;
          const m = /^data:([^;]+);/.exec(url);
          onDone({ data: url.split(",")[1], mimeType: m ? m[1] : "image/png" });
          return;
        }
      }
      if (content.some((b) => b.type === "text" && b.text?.trim())) {
        const txt = content.map((b) => b.text || "").join("").trim();
        onDone({ data: null, text: txt, mimeType: null });
        return;
      }
    } else if (typeof content === "string" && content.trim()) {
      onDone({ data: null, text: content, mimeType: null });
      return;
    }
    onDone({
      data: null,
      text: "No image returned. Try a different model, or check that the model supports image output.",
      mimeType: null,
    });
  } catch (e) {
    onError?.(e);
  }
}
