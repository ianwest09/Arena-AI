// ============================================================
// gemini.js — Gemini API client (@google/genai, bundled in assets)
// Streaming, multimodal, function calling, grounding, token stats.
// ============================================================

import { GoogleGenAI } from "../lib/genai.mjs";
import { store } from "./storage.js";

export const MODELS = [
  "gemini-2.5-pro",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.0-flash",
  "gemini-2.0-flash-lite",
];

export const MEDIA_MODELS = ["gemini-2.5-flash-image", "gemini-2.0-flash-image"];

let _client = null;
let _clientKey = "";

function client() {
  const key = store.settings.apiKey;
  if (!key) throw new Error("No API key set. Open Settings → Gemini API and paste your key.");
  if (_client && _clientKey === key) return _client;
  _client = new GoogleGenAI({ apiKey: key });
  _clientKey = key;
  return _client;
}

function buildConfig(cfg = {}) {
  const s = store.settings;
  const config = {
    temperature: cfg.temperature ?? s.temperature,
    maxOutputTokens: cfg.maxTokens ?? s.maxTokens,
    topP: cfg.topP ?? s.topP,
  };
  if (cfg.responseSchema) {
    config.responseMimeType = "application/json";
    config.responseSchema = cfg.responseSchema;
  }
  // Thinking budget only on 2.5 models
  if (cfg.model && cfg.model.includes("2.5")) {
    const budget = cfg.thinkingEffort === "low" ? 1024 : cfg.thinkingEffort === "high" ? 16384 : 4096;
    config.thinkingConfig = { thinkingBudget: budget, includeThoughts: false };
  }
  if (cfg.tools && cfg.tools.length) config.tools = cfg.tools;
  if (cfg.safety) config.safetySettings = cfg.safety;
  return config;
}

function buildSafety() {
  const f = store.settings.safety || {};
  const out = [];
  for (const [cat, on] of Object.entries(f)) {
    if (on) out.push({ category: cat, threshold: "BLOCK_MEDIUM_AND_ABOVE" });
  }
  return out;
}

/**
 * Stream a chat completion.
 * @param {object} opts
 *   model, contents (array of {role, parts}), tools (SDK tool declarations),
 *   toolExecutor(fnCall) -> Promise<result>,
 *   onText(delta), onUsage(usage), onDone(text, meta), onError(err)
 */
export async function streamChat({
  model = "gemini-2.5-flash",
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
    const ai = client();
    let lastUsage = null;

    for (let round = 0; round < maxRounds; round++) {
      const config = buildConfig({ model, tools, safety: buildSafety() });
      const stream = ai.models.streamGenerateContent({ contents, config });

      let text = "";
      let functionCalls = [];

      for await (const resp of stream) {
        const parts = resp.parts || [];
        for (const part of parts) {
          if (part.text) {
            text += part.text;
            onText(part.text);
          }
          if (part.functionCall) functionCalls.push(part.functionCall);
          if (part.inlineData && part.inlineData.data) {
            // model returned generated media inline
            onDone(text, {
              images: [{ data: part.inlineData.data, mimeType: part.inlineData.mimeType }],
              usage: resp.usageMetadata,
              functionCalls,
            });
            return;
          }
        }
        if (resp.usageMetadata) {
          lastUsage = resp.usageMetadata;
          onUsage(resp.usageMetadata);
        }
      }

      if (!functionCalls.length) {
        onDone(text, { usage: lastUsage, functionCalls: [] });
        return;
      }

      // Execute the requested function calls, then append the tool responses
      // and let the model continue the conversation with the results.
      const responseParts = [];
      for (const fc of functionCalls) {
        let result;
        try {
          result = toolExecutor ? await toolExecutor(fc) : `Function "${fc.name}" is not available.`;
        } catch (e) {
          result = `Error: ${e.message}`;
        }
        responseParts.push({
          functionResponse: { name: fc.name, response: { result: String(result) } },
        });
      }

      contents.push({
        role: "assistant",
        parts: [
          ...(text ? [{ text }] : []),
          ...functionCalls.map((fc) => ({ functionCall: fc })),
        ],
      });
      contents.push({ role: "user", parts: responseParts });
      // next round continues with the tool responses
    }

    onDone("", { usage: lastUsage, functionCalls: [], stopped: "max tool rounds reached" });
  } catch (e) {
    onError(e);
    throw e;
  }
}

/**
 * Simple grounded web-search style completion used by the web_search permission API.
 */
export async function groundedAnswer({ query, onText, onDone, onError }) {
  try {
    const ai = client();
    const stream = ai.models.streamGenerateContent({
      model: "gemini-2.5-flash",
      contents: [{ role: "user", parts: [{ text: query }] }],
      config: { tools: [{ googleSearch: {} }] },
    });
    let text = "";
    for await (const resp of stream) {
      for (const part of resp.parts || []) {
        if (part.text) { text += part.text; onText?.(part.text); }
      }
      if (resp.groundingMetadata?.groundingChunks) {
        onDone?.(text, { sources: resp.groundingMetadata.groundingChunks });
        return;
      }
    }
    onDone?.(text, { sources: [] });
  } catch (e) {
    onError?.(e);
  }
}

/** Generate an image via Gemini image-capable model. */
export async function generateImage({ model, prompt, aspectRatio = "1:1", onDone, onError }) {
  try {
    const ai = client();
    const resp = await ai.models.generateContent({
      model,
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      config: {
        responseModalities: ["TEXT", "IMAGE"],
        imageConfig: { aspectRatio },
      },
    });
    const parts = resp.parts || [];
    for (const part of parts) {
      if (part.inlineData && part.inlineData.data) {
        onDone({ data: part.inlineData.data, mimeType: part.inlineData.mimeType || "image/png" });
        return;
      }
      if (part.text && !part.inlineData) {
        // some models return text-only; surface it
        onDone({ data: null, text: part.text, mimeType: null });
        return;
      }
    }
    onDone({ data: null, text: "No image returned.", mimeType: null });
  } catch (e) {
    onError?.(e);
  }
}

/** Validate the API key with a tiny completion. */
export async function testKey() {
  const ai = client();
  await ai.models.generateContent({
    model: "gemini-2.0-flash-lite",
    contents: [{ role: "user", parts: [{ text: "ping" }] }],
    config: { maxOutputTokens: 8 },
  });
  return true;
}
