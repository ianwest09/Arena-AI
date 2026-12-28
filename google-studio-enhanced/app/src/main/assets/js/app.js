// ============================================================
// app.js — ArenaAI — Enhanced · UI controller
// Google AI Studio look/feel + enhancements, all in the web layer.
// ============================================================

import { store, uid, fmtTime } from "./storage.js";
import { renderMarkdown } from "./markdown.js";
import { streamChat, generateImage, testKey, getModels, MODELS, MEDIA_MODELS } from "./arena.js";
import { registry, importPluginJson, manifestToPackage, PERMISSION_LABELS } from "./plugins.js";

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

// ---------- global helpers ----------

let toastTimer = null;
window.__toast = (msg) => {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2600);
};
window.__setProgress = (p) => {
  $("#loading-fill").style.width = p + "%";
  if (p >= 100) setTimeout(() => ($("#loading-fill").style.width = "0%"), 400);
};
window.__setNavLoading = (on) => {
  $("#loading-bar").style.opacity = on ? "1" : "0";
};

function toast(msg) { window.__toast(msg); }

function confirmDialog(title, message, okLabel = "OK") {
  return new Promise((resolve) => {
    $("#confirm-title").textContent = title;
    $("#confirm-message").textContent = message;
    const modal = $("#confirm-modal");
    modal.classList.remove("hidden");
    const cleanup = (val) => {
      modal.classList.add("hidden");
      $("#confirm-ok").onclick = null;
      $("#confirm-cancel").onclick = null;
      resolve(val);
    };
    $("#confirm-ok").textContent = okLabel;
    $("#confirm-ok").onclick = () => cleanup(true);
    $("#confirm-cancel").onclick = () => cleanup(false);
  });
}

// ---------- state ----------

const state = {
  currentChatId: null,
  streamingA: false,
  streamingB: false,
  compareActive: false,
  modelB: "arena-auto",
  attachments: [],          // {dataUrl, name} for composer
  compareMessagesB: [],
};

const busy = (side) => (side === "b" ? state.streamingB : state.streamingA);
function updateSendState() {
  $("#send-btn").disabled = state.streamingA || state.streamingB;
}

// ---------- theme & layout ----------

function resolveTheme() {
  const t = store.settings.theme;
  if (t === "system") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return t;
}

function applyAppearance() {
  document.body.dataset.theme = resolveTheme();
  document.body.dataset.accent = store.settings.accent;
  document.documentElement.style.setProperty("--rail-w", store.settings.railWidth + "px");
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", document.body.dataset.theme === "dark" ? "#101113" : "#f6f7f9");
}

// ---------- navigation ----------

function showScreen(name) {
  document.body.dataset.screen = name;
  $$(".screen").forEach((s) => s.classList.add("hidden"));
  $("#screen-" + name).classList.remove("hidden");
  $$(".rail-btn[data-screen]").forEach((b) => b.classList.toggle("active", b.dataset.screen === name));
  if (name === "usage") renderUsage();
  if (name === "plugins") renderPlugins();
  if (name === "library") renderLibrary();
}

// ---------- models ----------

async function fillModelSelects() {
  const a = $("#model-select");
  const b = $("#model-select-b");
  const media = $("#media-model");

  let models = MODELS;
  try {
    models = await getModels();
  } catch (e) {
    console.warn("model list fetch failed, using defaults", e);
  }

  const opts = (list, sel) =>
    list.map((m) => `<option value="${m}" ${m === sel ? "selected" : ""}>${m}</option>`).join("");
  a.innerHTML = opts(models, store.settings.lastModel);
  b.innerHTML = opts(models, state.modelB);
  media.innerHTML = opts(models, store.settings.mediaModel || "arena-auto");
  if (!$("#model-select").value) $("#model-select").value = "arena-auto";
}

// ---------- chat history ----------

function sortedChats() {
  return [...store.chats].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt - a.updatedAt;
  });
}

function openChat(id) {
  state.currentChatId = id;
  renderMessages();
  renderHistory();
}

function ensureChat() {
  if (state.currentChatId && store.chats.find((c) => c.id === state.currentChatId)) return state.currentChatId;
  const chat = { id: uid("chat"), title: "New chat", pinned: false, createdAt: Date.now(), updatedAt: Date.now(), messages: [] };
  store.chats.push(chat);
  state.currentChatId = chat.id;
  store.save();
  renderHistory();
  return chat.id;
}

function currentChat() {
  return store.chats.find((c) => c.id === state.currentChatId);
}

function renderHistory() {
  const panel = $("#history-panel");
  if (!panel) return;
  const chats = sortedChats();
  if (!chats.length) {
    panel.innerHTML = `<div class="muted small" style="padding:14px">No chats yet.</div>`;
    return;
  }
  panel.innerHTML = chats.map((c) => `
    <div class="history-item ${c.id === state.currentChatId ? "active" : ""} ${c.pinned ? "pinned" : ""}" data-id="${c.id}">
      <span class="hist-title">${escapeAttr(c.title || "New chat")}</span>
      <span class="hist-actions">
        <span class="pin-btn ${c.pinned ? "on" : ""}" data-pin="${c.id}" title="Pin">${c.pinned ? "★" : "☆"}</span>
        <span class="pin-btn" data-del="${c.id}" title="Delete">🗑</span>
      </span>
    </div>`).join("");
  panel.querySelectorAll(".history-item").forEach((el) => {
    el.onclick = (e) => {
      if (e.target.dataset.pin || e.target.dataset.del) return;
      openChat(el.dataset.id);
      panel.classList.add("hidden");
    };
  });
  panel.querySelectorAll("[data-pin]").forEach((el) => {
    el.onclick = (e) => {
      e.stopPropagation();
      const chat = store.chats.find((c) => c.id === el.dataset.pin);
      chat.pinned = !chat.pinned;
      store.save();
      renderHistory();
    };
  });
  panel.querySelectorAll("[data-del]").forEach((el) => {
    el.onclick = (e) => {
      e.stopPropagation();
      if (el.dataset.del === state.currentChatId) state.currentChatId = null;
      store.chats = store.chats.filter((c) => c.id !== el.dataset.del);
      store.save();
      renderHistory();
      renderMessages();
    };
  });
}

// ---------- messages rendering ----------

function escapeAttr(s) {
  return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function messageStatsHtml(m) {
  if (!m.stats) return "";
  const s = m.stats;
  return `<span class="msg-stat">${s.promptTokens || 0}+${s.candidatesTokens || 0} tok · ${(s.latencyMs || 0) / 1000}s</span>`;
}

function messageActionsHtml(side = "") {
  return `<div class="msg-actions">
    <button class="icon-btn msg-copy" data-act="copy" title="Copy">⧉</button>
    <button class="icon-btn" data-act="regenerate" title="Regenerate">↻</button>
    <button class="icon-btn" data-act="edit" title="Edit user message">✎</button>
    <button class="icon-btn" data-act="share" title="Share">↗</button>
    <button class="icon-btn" data-act="delete" title="Delete">🗑</button>
  </div>`;
}

function renderMessageHtml(m, side = "") {
  const isUser = m.role === "user";
  const images = (m.images || []).map((img) => `<img src="${img}" alt="attachment" />`).join("");
  const tools = (m.toolCalls || [])
    .map((t) => `<div class="msg-stat" style="color:var(--accent)">🔧 ${escapeAttr(t.name)}(${escapeAttr(JSON.stringify(t.args || {}).slice(0, 60))}) → ${escapeAttr(String(t.result || "").slice(0, 80))}</div>`)
    .join("");
  const body = isUser
    ? `<div class="msg-bubble">${escapeHtml(m.content)}</div>`
    : `<div class="md msg-bubble">${renderMarkdown(m.content || "")}</div>`;
  return `<div class="msg msg-${isUser ? "user" : "assistant"}" data-id="${m.id}" data-side="${side}">
    ${images ? `<div class="msg-images">${images}</div>` : ""}
    ${body}
    ${tools}
    <div class="msg-meta">${messageStatsHtml(m)}${messageActionsHtml(side)}</div>
  </div>`;
}

function renderMessages(side = "") {
  const container = side ? $("#messages-b") : $("#messages");
  const chat = side ? null : currentChat();
  if (!side) {
    if (!chat || !chat.messages.length) {
      $("#empty-state").classList.remove("hidden");
      container.innerHTML = "";
    } else {
      $("#empty-state").classList.add("hidden");
      container.innerHTML = chat.messages.map((m) => renderMessageHtml(m)).join("");
      attachMessageHandlers(container, "");
    }
    attachMessageHandlers(container, "");
  } else {
    container.innerHTML = (state.compareMessagesB || []).map((m) => renderMessageHtml(m, "b")).join("");
    attachMessageHandlers(container, "b");
  }
  scrollToBottom(container);
}

function attachMessageHandlers(container, side) {
  container.querySelectorAll(".code-copy").forEach((btn) => {
    btn.onclick = () => {
      const code = decodeURIComponent(btn.dataset.code || "");
      navigator.clipboard?.writeText(code).then(
        () => { btn.textContent = "✓"; setTimeout(() => (btn.textContent = "Copy"), 1200); },
        () => toast("Copy failed")
      );
    };
  });
  container.querySelectorAll(".msg").forEach((el) => {
    el.querySelectorAll("[data-act]").forEach((btn) => {
      btn.onclick = () => handleMessageAction(el.dataset.id, btn.dataset.act, side);
    });
  });
}

function scrollToBottom(container) {
  requestAnimationFrame(() => { container.scrollTop = container.scrollHeight; });
}

function escapeHtml(s) {
  return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// ---------- contents builder ----------

function buildContents(messages, side) {
  const contents = [];
  for (const m of messages) {
    if (m.role === "user") {
      const parts = [{ text: m.content }];
      for (const img of m.images || []) {
        const mime = img.split(",")[0].replace("data:", "");
        parts.push({ inlineData: { data: img.split(",")[1], mimeType: mime } });
      }
      contents.push({ role: "user", parts });
    } else {
      const parts = [];
      if (m.content) parts.push({ text: m.content });
      for (const t of m.toolCalls || []) {
        parts.push({ functionCall: { name: t.name, args: t.args } });
      }
      if (parts.length) contents.push({ role: "assistant", parts });
      for (const t of m.toolCalls || []) {
        contents.push({
          role: "user",
          parts: [{ functionResponse: { name: t.name, response: { result: String(t.result) } } }],
        });
      }
    }
  }
  return contents;
}

// ---------- sending ----------

function getToolExecutor() {
  return async (fc) => {
    const result = await registry.executeTool(fc.name, fc.args);
    // record the tool call on the in-flight assistant message
    const msg = currentAssistantMsg;
    if (msg) {
      msg.toolCalls = msg.toolCalls || [];
      msg.toolCalls.push({ name: fc.name, args: fc.args, result });
    }
    return result;
  };
}

let currentAssistantMsg = null;

async function sendMessage(text, images = [], side = "") {
  if (state.streaming) return;
  const input = $("#composer-input");
  const sendText = text !== undefined ? text : input.value.trim();
  if (!sendText && !images.length) return;

  if (busy(side)) return;
  state[side === "b" ? "streamingB" : "streamingA"] = true;
  updateSendState();
  $("#composer-input").value = "";

  const chat = side === "b" ? null : ensureChat();
  const c = currentChat();

  const userMsg = {
    id: uid("msg"), role: "user", content: sendText, images,
    createdAt: Date.now(),
  };

  const assistantMsg = { id: uid("msg"), role: "assistant", content: "", stats: null, toolCalls: [], createdAt: Date.now() };

  if (!side) {
    c.messages.push(userMsg);
    c.messages.push(assistantMsg);
    if (!c.title || c.title === "New chat") {
      c.title = sendText.slice(0, 42);
    }
    c.updatedAt = Date.now();
    store.save();
    renderMessages();
    renderHistory();
  } else {
    state.compareMessagesB = state.compareMessagesB || [];
    state.compareMessagesB.push(userMsg);
    state.compareMessagesB.push(assistantMsg);
    renderMessages("b");
  }

  currentAssistantMsg = assistantMsg;
  const started = Date.now();
  const container = side ? $("#messages-b") : $("#messages");

  const model = side === "b" ? state.modelB : $("#model-select").value;
  const sys = store.settings.systemInstructions.trim();
  const contents = [];
  if (sys) contents.push({ role: "user", parts: [{ text: `<system_instructions>\n${sys}\n</system_instructions>` }] });
  contents.push(...buildContents(side === "b" ? state.compareMessagesB.slice(0, -2) : c.messages.slice(0, -2)));

  const tools = registry.toolDeclarations();

  const target = side ? state.compareMessagesB[state.compareMessagesB.length - 1] : c.messages[c.messages.length - 1];

  await streamChat({
    model,
    contents,
    tools: tools.length ? tools : null,
    toolExecutor: getToolExecutor(),
    onText: (delta) => {
      target.content = (target.content || "") + delta;
      target.streaming = true;
      if (!side) {
        const el = container.querySelector(`.msg[data-id="${target.id}"] .msg-bubble`);
        if (el) {
          el.classList.add("streaming");
          el.innerHTML = renderMarkdown(target.content);
        }
        scrollToBottom(container);
      } else {
        const el = container.querySelector(`.msg[data-id="${target.id}"] .msg-bubble`);
        if (el) { el.classList.add("streaming"); el.innerHTML = renderMarkdown(target.content); }
        scrollToBottom(container);
      }
    },
    onUsage: (u) => {
      target.stats = target.stats || {};
      if (u) {
        target.stats.promptTokens = u.promptTokenCount;
        target.stats.candidatesTokens = u.candidatesTokenCount;
        target.stats.totalTokens = u.totalTokenCount;
        addUsage(u, model);
      }
    },
    onDone: (full, meta) => {
      target.content = full || target.content;
      target.streaming = false;
      if (!side) {
        target.stats = target.stats || {};
        target.stats.latencyMs = Date.now() - started;
        store.save();
        renderMessages();
        renderHistory();
      } else {
        target.stats = target.stats || {};
        target.stats.latencyMs = Date.now() - started;
        renderMessages("b");
      }
      state[side === "b" ? "streamingB" : "streamingA"] = false;
      updateSendState();
      currentAssistantMsg = null;
      renderQuickTools();
    },
    onError: (e) => {
      const msg = String(e?.message || e).slice(0, 200);
      target.content = (target.content ? target.content + "\n\n" : "") + `⚠️ **Error:** ${msg}`;
      target.streaming = false;
      renderMessages();
      renderMessages(side ? "b" : "");
      state[side === "b" ? "streamingB" : "streamingA"] = false;
      updateSendState();
      currentAssistantMsg = null;
    },
  });
}

function addUsage(u, model) {
  const ua = store.usage;
  ua.totalPrompt = (ua.totalPrompt || 0) + (u.promptTokenCount || 0);
  ua.totalCandidates = (ua.totalCandidates || 0) + (u.candidatesTokenCount || 0);
  ua.totalRequests = (ua.totalRequests || 0) + 1;
  ua.byModel = ua.byModel || {};
  ua.byModel[model] = ua.byModel[model] || { requests: 0, prompt: 0, candidates: 0 };
  ua.byModel[model].requests += 1;
  ua.byModel[model].prompt += u.promptTokenCount || 0;
  ua.byModel[model].candidates += u.candidatesTokenCount || 0;
  store.save();
}

// ---------- message actions ----------

function handleMessageAction(msgId, act, side) {
  const list = side === "b" ? state.compareMessagesB : (currentChat()?.messages || []);
  const idx = list.findIndex((m) => m.id === msgId);
  if (idx < 0) return;
  const msg = list[idx];

  if (act === "copy") {
    navigator.clipboard?.writeText(msg.content).then(() => toast("Message copied"), () => toast("Copy failed"));
  } else if (act === "share") {
    window.AndroidBridge?.shareText(`${msg.content}`);
  } else if (act === "edit" && msg.role === "user") {
    const newText = prompt("Edit your message:", msg.content);
    if (newText !== null && newText.trim()) {
      msg.content = newText.trim();
      if (!side) { store.save(); renderMessages(); }
      else renderMessages("b");
      regenerateFrom(idx, side);
    }
  } else if (act === "regenerate" && msg.role === "assistant") {
    regenerateFrom(idx, side);
  } else if (act === "delete") {
    list.splice(idx, 1);
    if (!side) { store.save(); renderMessages(); }
    else renderMessages("b");
  }
}

async function regenerateFrom(assistantIdx, side) {
  if (busy(side)) return;
  const list = side === "b" ? state.compareMessagesB : (currentChat()?.messages || []);
  // remove the assistant message and everything after
  list.splice(assistantIdx);
  if (side) {
    renderMessages("b");
  } else {
    store.save();
    renderMessages();
  }
  // resend the last user message
  const lastUser = [...list].reverse().find((m) => m.role === "user");
  if (lastUser) {
    await sendMessage(lastUser.content, lastUser.images || [], side);
  }
}

// ---------- quick tools (plugin actions) ----------

function renderQuickTools() {
  const box = $("#quick-tools");
  box.innerHTML = "";
  for (const rec of registry.getAll()) {
    if (!registry.isEnabled(rec.id)) continue;
    if (rec.manifest.type === "tool" && rec.manifest.tools) {
      for (const name of Object.keys(rec.manifest.tools)) {
        const btn = document.createElement("button");
        btn.className = "quick-tool";
        btn.innerHTML = `${rec.manifest.icon || "🧩"} ${escapeAttr(name)}`;
        btn.onclick = () => runQuickTool(rec.id, name);
        box.appendChild(btn);
      }
    }
    if (rec.manifest.type === "action" && rec.manifest.actions) {
      for (const name of Object.keys(rec.manifest.actions)) {
        const btn = document.createElement("button");
        btn.className = "quick-tool";
        btn.innerHTML = `${rec.manifest.icon || "🧩"} ${escapeAttr(name)}`;
        btn.onclick = () => runQuickTool(rec.id, name, name);
        box.appendChild(btn);
      }
    }
  }
}

async function runQuickTool(pluginId, toolOrAction, actionName) {
  const input = $("#composer-input").value.trim();
  if (!input) { toast("Put some text in the composer first"); return; }
  if (state.streamingA || state.streamingB) return;
  const isAction = actionName !== undefined;
  const kind = isAction ? "action" : "tool";
  const name = isAction ? actionName : toolOrAction;
  toast(`Running ${name}…`);
  try {
    const result = await registry.runAction(pluginId, name, {
      text: input,
      expression: input,
      query: input,
      code: input,
    });
    const chat = ensureChat();
    const c = currentChat();
    c.messages.push({
      id: uid("msg"),
      role: "assistant",
      content: "",
      toolCalls: [{ name: `${pluginId}.${name}`, args: { input: input.slice(0, 60) }, result: result }],
      stats: null,
    });
    c.updatedAt = Date.now();
    store.save();
    renderMessages();
    renderHistory();
  } catch (e) {
    toast("Plugin error: " + (e.message || e));
  }
}

// ---------- composer ----------

function setupComposer() {
  const input = $("#composer-input");
  input.addEventListener("input", () => {
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 160) + "px";
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      doSend();
    }
  });
  $("#send-btn").onclick = doSend;

  $("#attach-image").onclick = () => $("#image-input").click();
  $("#image-input").onchange = (e) => {
    for (const file of e.target.files) {
      const reader = new FileReader();
      reader.onload = () => {
        state.attachments.push({ dataUrl: reader.result, name: file.name });
        renderAttachments();
      };
      reader.readAsDataURL(file);
    }
    e.target.value = "";
  };
}

function renderAttachments() {
  const box = $("#composer-attachments");
  box.innerHTML = state.attachments.map((a, i) => `
    <div class="att-chip" data-i="${i}">
      <img src="${a.dataUrl}" alt="" />
      <span>${escapeAttr(a.name)}</span>
      <span class="pin-btn" data-remove="${i}">✕</span>
    </div>`).join("");
  box.querySelectorAll("[data-remove]").forEach((el) => {
    el.onclick = () => { state.attachments.splice(Number(el.dataset.remove), 1); renderAttachments(); };
  });
}

function doSend() {
  const text = $("#composer-input").value.trim();
  const images = state.attachments.map((a) => a.dataUrl);
  state.attachments = [];
  renderAttachments();
  if (!text && !images.length) return;
  if (state.compareActive) {
    sendMessage(text, images, "");          // left side
    sendMessage(text, images, "b");        // right side (state.streaming guard blocks sequential; compare handled specially)
  } else {
    sendMessage(text, images);
  }
}

// ---------- compare mode ----------

function toggleCompare() {
  state.compareActive = !state.compareActive;
  $("#compare-toggle").classList.toggle("active", state.compareActive);
  $("#chat-col-right").classList.toggle("hidden", !state.compareActive);
  if (!state.compareActive) {
    state.compareMessagesB = [];
    renderMessages("b");
  } else {
    $("#messages-b").innerHTML = "";
  }
}

// ---------- configure panel ----------

function setupConfigure() {
  const panel = $("#configure-panel");
  const toggle = $("#configure-toggle");
  toggle.onclick = () => panel.classList.toggle("collapsed");
  $("#configure-close").onclick = () => panel.classList.add("collapsed");

  $("#sys-instructions").value = store.settings.systemInstructions;
  $("#sys-instructions").addEventListener("change", () => { store.settings.systemInstructions = $("#sys-instructions").value; store.save(); });

  $("#improve-prompt").onclick = async () => {
    const cur = $("#sys-instructions").value.trim();
    toast("Improving prompt…");
    try {
      const { streamChat: sc } = await import("./arena.js");
      let out = "";
      await sc({
        model: "arena-auto",
        contents: [{ role: "user", parts: [{ text: `Rewrite the following system instructions to be clearer, more specific and better structured. Reply with only the improved instructions:\n\n${cur || "(empty — write a strong default system prompt for a helpful AI assistant)"}` }] }],
        onText: (d) => { out += d; },
      });
      $("#sys-instructions").value = out.trim();
      store.settings.systemInstructions = out.trim();
      store.save();
      toast("Prompt improved ✓");
    } catch (e) {
      toast("Improve failed: " + (e.message || e));
    }
  };

  const temp = $("#temperature");
  temp.value = store.settings.temperature;
  $("#temp-val").textContent = store.settings.temperature.toFixed(1);
  temp.oninput = () => {
    store.settings.temperature = Number(temp.value);
    $("#temp-val").textContent = store.settings.temperature.toFixed(1);
    store.save();
  };

  $("#thinking-effort").value = store.settings.thinkingEffort;
  $("#thinking-effort").onchange = () => { store.settings.thinkingEffort = $("#thinking-effort").value; store.save(); };
  $("#max-tokens").value = store.settings.maxTokens;
  $("#max-tokens").onchange = () => { store.settings.maxTokens = Number($("#max-tokens").value) || 8192; store.save(); };
  $("#top-p").value = store.settings.topP;
  $("#top-p").onchange = () => { store.settings.topP = Number($("#top-p").value) || 0.95; store.save(); };

  const cats = ["HARM_CATEGORY_HARASSMENT", "HARM_CATEGORY_HATE_SPEECH", "HARM_CATEGORY_SEXUALLY_EXPLICIT", "HARM_CATEGORY_DANGEROUS_CONTENT"];
  $("#safety-toggles").innerHTML = cats.map((c) => `
    <label class="toggle-item"><input type="checkbox" data-safety="${c}" ${store.settings.safety[c] ? "checked" : ""} /> ${c.replace("HARM_CATEGORY_", "").replace(/_/g, " ")}</label>`).join("");
  $$("#safety-toggles input").forEach((el) => {
    el.onchange = () => { store.settings.safety[el.dataset.safety] = el.checked; store.save(); };
  });

  $("#structured-output").checked = !!store.settings.structuredOutput;
  $("#structured-output").onchange = () => {
    store.settings.structuredOutput = $("#structured-output").checked;
    store.save();
  };
  $("#response-schema").value = store.settings.responseSchema;
  $("#response-schema").onchange = () => { store.settings.responseSchema = $("#response-schema").value; store.save(); };

  // resizable divider
  const resizer = $("#configure-resizer");
  let dragging = false;
  resizer.addEventListener("mousedown", () => { dragging = true; document.body.style.cursor = "col-resize"; });
  window.addEventListener("mousemove", (e) => {
    if (!dragging) return;
    const w = Math.min(520, Math.max(240, window.innerWidth - e.clientX));
    panel.style.width = w + "px";
    panel.style.flexBasis = w + "px";
  });
  window.addEventListener("mouseup", () => {
    if (dragging) {
      dragging = false;
      document.body.style.cursor = "";
      store.settings.configureWidth = panel.style.width;
      store.save();
    }
  });
}

// ---------- generate media ----------

function setupMedia() {
  $("#media-generate").onclick = async () => {
    const prompt = $("#media-prompt").value.trim();
    if (!prompt) return;
    const status = $("#media-status");
    status.textContent = "Generating…";
    $("#media-generate").disabled = true;
    try {
      await generateImage({
        model: $("#media-model").value,
        prompt,
        aspectRatio: $("#media-size").value.includes("1792x1024") ? "16:9" : $("#media-size").value.includes("1024x1792") ? "9:16" : "1:1",
        onDone: (img) => {
          if (img.data) {
            addMediaGalleryItem(img.data, img.mimeType, prompt);
            status.textContent = "Done ✓";
          } else {
            status.textContent = img.text || "No image returned";
            toast(img.text || "No image returned");
          }
        },
        onError: (e) => { status.textContent = "Error: " + (e.message || e); toast("Media generation failed"); },
      });
    } catch (e) {
      status.textContent = "Error: " + (e.message || e);
    } finally {
      $("#media-generate").disabled = false;
    }
  };

  $("#media-theme-toggle").onclick = () => {
    const cur = store.settings.theme === "dark" ? "light" : "dark";
    store.settings.theme = cur;
    store.save();
    applyAppearance();
    toast("Theme: " + cur);
  };
}

function addMediaGalleryItem(dataUrl, mime, prompt) {
  const gallery = $("#media-gallery");
  gallery.querySelector(".empty-mini")?.remove();
  const item = document.createElement("div");
  item.className = "media-item";
  item.innerHTML = `
    <img src="${dataUrl}" alt="generated" />
    <div class="media-actions-bar">
      <button data-act="save">💾 Save</button>
      <button data-act="share">↗ Share</button>
    </div>`;
  item.querySelector("[data-act=save]").onclick = () => {
    const res = window.AndroidBridge?.saveImage(dataUrl, `arenaai-${Date.now()}.${mime.split("/")[1] || "png"}`) || "error:bridge";
    toast(res.startsWith("ok") ? "Saved to Downloads ✓" : res);
  };
  item.querySelector("[data-act=share]").onclick = () => {
    window.AndroidBridge?.shareImage(dataUrl, `arenaai-${Date.now()}.${mime.split("/")[1] || "png"}`);
  };
  gallery.appendChild(item);
  // also to library
  store.library.push({
    id: uid("lib"), kind: "media", title: prompt.slice(0, 50) || "Generated image",
    tags: ["media", "generated"], createdAt: Date.now(), data: { image: dataUrl, prompt },
  });
  store.save();
}

// ---------- plugins UI ----------

function renderPlugins() {
  const grid = $("#plugin-grid");
  const installed = registry.getAll();
  grid.innerHTML = installed.length
    ? installed.map(pluginCardHtml).join("")
    : `<div class="empty-mini">No plugins installed. Browse the store or install a file.</div>`;
  grid.querySelectorAll("[data-plugin]").forEach((card) => {
    const id = card.dataset.plugin;
    card.querySelector("[data-act=toggle]")?.addEventListener("click", () => {
      registry.setEnabled(id, !registry.isEnabled(id));
      renderPlugins();
      renderQuickTools();
      toast("Plugin " + (registry.isEnabled(id) ? "enabled" : "disabled"));
    });
    card.querySelector("[data-act=uninstall]")?.addEventListener("click", async () => {
      const ok = await confirmDialog("Uninstall plugin", `Remove "${id}"? Plugins imported from files can be re-imported later.`, "Uninstall");
      if (ok) { registry.uninstall(id); renderPlugins(); renderQuickTools(); }
    });
    card.querySelector("[data-act=details]")?.addEventListener("click", () => {
      toast(JSON.stringify(registry.records.get(id).manifest, null, 1).slice(0, 400));
    });
    card.querySelector("[data-act=panel]")?.addEventListener("click", () => renderPanelFor(id));
  });
  renderPanels();
}

function pluginCardHtml(rec) {
  const m = rec.manifest;
  const perms = (m.permissions || []).length
    ? m.permissions.map((p) => `<span class="perm-chip">${escapeAttr(p)}</span>`).join("")
    : `<span class="perm-chip none">no permissions</span>`;
  return `<div class="plugin-card ${registry.isEnabled(m.id) ? "" : "disabled"}" data-plugin="${escapeAttr(m.id)}">
    <div class="plugin-card-head">
      <div class="plugin-icon">${m.icon || "🧩"}</div>
      <div>
        <div class="plugin-title">${escapeAttr(m.name)}</div>
        <div class="plugin-sub">${escapeAttr(m.id)} · v${escapeAttr(m.version)} · ${escapeAttr(m.type)}</div>
      </div>
    </div>
    <div class="plugin-desc">${escapeAttr(m.description || "")}</div>
    <div class="plugin-perms">${perms}</div>
    <div class="plugin-card-actions">
      <button class="btn-secondary" data-act="toggle">${registry.isEnabled(m.id) ? "Disable" : "Enable"}</button>
      ${rec.source === "file" ? `<button class="btn-secondary" data-act="uninstall">Uninstall</button>` : ""}
      ${m.type === "panel" ? `<button class="btn-secondary" data-act="panel">Open panel</button>` : ""}
      <button class="icon-btn" data-act="details" title="Manifest">ℹ️</button>
    </div>
    <div class="plugin-source">${rec.source}</div>
  </div>`;
}

async function renderPanelFor(id) {
  const rec = registry.records.get(id);
  if (!rec) return;
  const result = await registry.callInSandbox(id, "panel", "panel", {});
  const host = document.createElement("div");
  host.className = "plugin-panel-card";
  host.innerHTML = `<h3>${escapeHtml(rec.manifest.name)} panel</h3>`;
  const frame = document.createElement("iframe");
  frame.className = "plugin-panel-frame";
  frame.setAttribute("sandbox", "allow-scripts");
  frame.srcdoc = String(result || "<p style='font:14px sans-serif;padding:12px'>This plugin has no panel.</p>");
  host.appendChild(frame);
  $("#plugin-panels").appendChild(host);
}

function renderPanels() {
  // panels auto-render on demand; nothing persistent here
}

function setupPlugins() {
  $$(".tab").forEach((tab) => {
    tab.onclick = () => {
      $$(".tab").forEach((t) => t.classList.toggle("active", t === tab));
      const isStore = tab.dataset.tab === "store";
      $("#plugin-install").style.display = isStore ? "flex" : "none";
    };
  });
  $("#plugin-refresh").onclick = async () => {
    await registry.loadCatalog();
    renderPlugins();
    toast("Catalog refreshed");
  };

  $("#install-from-file").onclick = () => $("#plugin-file-input").click();
  $("#plugin-file-input").onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const rec = await importPluginJson(text, { source: "file" });
      toast(`Installed ${rec.manifest.name} ✓`);
      renderPlugins();
      renderQuickTools();
    } catch (err) {
      toast("Install failed: " + (err.message || err));
    }
    e.target.value = "";
  };

  $("#install-from-url").onclick = async () => {
    const url = $("#catalog-url-input").value.trim();
    if (!url) return;
    try {
      const res = await fetch(url);
      const text = await res.text();
      const data = JSON.parse(text);
      if (Array.isArray(data) || Array.isArray(data.plugins)) {
        // catalog install: show available and confirm each
        const list = Array.isArray(data) ? data : data.plugins;
        for (const entry of list) {
          const ok = await confirmDialog(
            "Install plugin from URL",
            `Install "${entry.name}" v${entry.version}?\nPermissions: ${(entry.permissions || []).join(", ") || "none"}\n\nSource: ${url}`,
            "Install"
          );
          if (!ok) continue;
          const codeRes = await fetch(entry.entry);
          const code = await codeRes.text();
          registry.install({
            manifest: {
              id: entry.id, name: entry.name, version: entry.version,
              description: entry.description, icon: entry.icon || "🧩",
              category: entry.category, type: entry.type,
              permissions: entry.permissions || [], entry: entry.entry,
              tools: entry.tools,
            },
            code, source: "catalog",
          }, { approved: true });
          toast(`Installed ${entry.name} ✓`);
        }
      } else {
        const rec = await importPluginJson(text, { source: "catalog" });
        toast(`Installed ${rec.manifest.name} ✓`);
      }
      renderPlugins();
      renderQuickTools();
    } catch (err) {
      toast("Install failed: " + (err.message || err));
    }
  };
}

// ---------- library ----------

function renderLibrary() {
  const list = $("#library-list");
  const filter = $("#library-filter").value;
  const q = ($("#library-search").value || "").trim().toLowerCase();
  let items = [...store.library];
  if (filter !== "all") items = items.filter((i) => i.kind === filter);
  if (q) {
    items = items.filter((i) => {
      const hay = (i.title + " " + (i.tags || []).join(" ") + " " + JSON.stringify(i.data || {}).slice(0, 2000)).toLowerCase();
      return hay.includes(q);
    });
  }
  // also offer saving current chat to library
  list.innerHTML = items.length ? items.map((i) => `
    <div class="lib-item" data-id="${i.id}">
      <div class="lib-item-icon">${i.kind === "media" ? "🖼️" : "💬"}</div>
      <div class="lib-item-body">
        <div class="lib-item-title">${escapeHtml(i.title)}</div>
        <div class="lib-item-sub">${i.kind} · ${fmtTime(i.createdAt)}</div>
        <div class="lib-tags">${(i.tags || []).map((t) => `<span class="lib-tag">${escapeHtml(t)}</span>`).join("")}</div>
      </div>
      <div class="lib-item-actions">
        ${i.kind === "chat" ? `<button class="btn-secondary" data-act="restore">Restore</button>` : `<button class="btn-secondary" data-act="view">View</button>`}
        <button class="icon-btn" data-act="delete" title="Delete">🗑</button>
      </div>
    </div>`).join("") : `<div class="empty-mini">Nothing here yet. Save chats or generated media to build your library.</div>`;

  list.querySelectorAll("[data-id]").forEach((el) => {
    const item = store.library.find((x) => x.id === el.dataset.id);
    if (!item) return;
    el.querySelector("[data-act=restore]")?.addEventListener("click", () => {
      if (item.kind === "chat") {
        state.currentChatId = null;
        const chat = { ...item.data, id: uid("chat"), pinned: false, createdAt: Date.now(), updatedAt: Date.now() };
        store.chats.push(chat);
        store.save();
        state.currentChatId = chat.id;
        showScreen("chat");
        renderMessages();
        renderHistory();
        toast("Chat restored ✓");
      }
    });
    el.querySelector("[data-act=view]")?.addEventListener("click", () => {
      if (item.kind === "media" && item.data?.image) {
        window.AndroidBridge?.shareImage(item.data.image, `arenaai-lib-${Date.now()}.png`);
      }
    });
    el.querySelector("[data-act=delete]")?.addEventListener("click", async () => {
      const ok = await confirmDialog("Delete", `Remove "${item.title}" from the library?`, "Delete");
      if (ok) {
        store.library = store.library.filter((x) => x.id !== item.id);
        store.save();
        renderLibrary();
      }
    });
  });
}

function setupLibrary() {
  $("#library-search").addEventListener("input", renderLibrary);
  $("#library-filter").onchange = renderLibrary;
  $("#library-export").onclick = () => exportData();
  $("#library-import").onclick = () => $("#library-import-input").click();
  $("#library-import-input").onchange = async (e) => {
    const file = e.target.files[0];
    if (file) await importData(await file.text());
    e.target.value = "";
  };
}

// ---------- usage ----------

function renderUsage() {
  const u = store.usage;
  const total = (u.totalPrompt || 0) + (u.totalCandidates || 0);
  const byModel = Object.entries(u.byModel || {}).sort((a, b) => b[1].requests - a[1].requests);
  $("#usage-body").innerHTML = `
    <div class="usage-grid">
      <div class="usage-stat"><div class="num">${u.totalRequests || 0}</div><div class="lbl">Requests</div></div>
      <div class="usage-stat"><div class="num">${u.totalPrompt || 0}</div><div class="lbl">Prompt tokens</div></div>
      <div class="usage-stat"><div class="num">${u.totalCandidates || 0}</div><div class="lbl">Candidate tokens</div></div>
      <div class="usage-stat"><div class="num">${total}</div><div class="lbl">Total tokens</div></div>
    </div>
    <div class="usage-list">
      ${byModel.length ? byModel.map(([m, d]) => `
        <div class="usage-row"><span>${escapeHtml(m)}</span><span class="mono">${d.requests} req · ${d.prompt} + ${d.candidates} tok</span></div>`).join("")
        : `<div class="usage-row"><span class="muted">No model activity yet.</span></div>`}
    </div>`;
}

// ---------- settings ----------

function setupSettings() {
  $("#setting-theme").value = store.settings.theme;
  $("#setting-theme").onchange = () => { store.settings.theme = $("#setting-theme").value; store.save(); applyAppearance(); };
  $("#setting-accent").value = store.settings.accent;
  $("#setting-accent").onchange = () => { store.settings.accent = $("#setting-accent").value; store.save(); applyAppearance(); };
  $("#rail-width").value = store.settings.railWidth;
  $("#rail-width").oninput = () => {
    store.settings.railWidth = Number($("#rail-width").value);
    store.save();
    applyAppearance();
  };

  $("#api-key-input").value = store.settings.apiKey || "";
  $("#api-key-save").onclick = () => {
    store.settings.apiKey = $("#api-key-input").value.trim();
    store.save();
    toast("API key saved on this device");
    $("#api-key-status").textContent = store.settings.apiKey ? "Key stored locally ✓" : "";
  };
  $("#api-key-status").textContent = store.settings.apiKey ? "Key stored locally ✓" : "No key stored.";

  $("#arena-base-url").value = store.settings.arenaBaseUrl || "";
  $("#arena-base-url").onchange = () => {
    store.settings.arenaBaseUrl = $("#arena-base-url").value.trim() || "https://api.arena.ai/v1";
    store.save();
  };
  $("#arena-fetch-models").onclick = async () => {
    $("#api-key-status").textContent = "Fetching models…";
    try {
      const models = await getModels();
      await fillModelSelects();
      $("#api-key-status").textContent = `Key OK ✓ · ${models.length} model(s) available`;
      toast(`${models.length} model(s) loaded ✓`);
    } catch (e) {
      $("#api-key-status").textContent = "Failed: " + (e.message || e);
    }
  };

  $("#catalog-url-setting").value = store.settings.catalogUrl || store.settings.defaultCatalog || "";
  $("#catalog-url-setting").onchange = () => { store.settings.catalogUrl = $("#catalog-url-setting").value.trim(); store.save(); };
  $("#catalog-enabled").checked = !!store.settings.catalogEnabled;
  $("#catalog-enabled").onchange = () => { store.settings.catalogEnabled = $("#catalog-enabled").checked; store.save(); };
  $("#catalog-test").onclick = async () => {
    const url = $("#catalog-url-setting").value.trim() || store.settings.defaultCatalog;
    $("#catalog-status").textContent = "Testing…";
    try {
      const res = await fetch(url);
      const data = await res.json();
      const n = Array.isArray(data) ? data.length : (data.plugins || []).length;
      $("#catalog-status").textContent = `Reachable ✓ (${n} plugin(s))`;
      toast("Catalog reachable ✓");
    } catch (e) {
      $("#catalog-status").textContent = "Failed: " + (e.message || e);
    }
  };

  $("#export-data").onclick = exportData;
  $("#import-data").onclick = () => $("#import-data-input").click();
  $("#import-data-input").onchange = async (e) => {
    const file = e.target.files[0];
    if (file) await importData(await file.text());
    e.target.value = "";
  };
  $("#clear-data").onclick = async () => {
    const ok = await confirmDialog("Clear all data", "This deletes all chats, library, usage and settings on this device. This cannot be undone.", "Clear everything");
    if (ok) {
      localStorage.clear();
      location.reload();
    }
  };
}

function exportData() {
  const payload = {
    app: "ArenaAI — Enhanced",
    exportedAt: new Date().toISOString(),
    chats: store.chats,
    library: store.library,
    templates: store.templates,
    settings: { ...store.settings, apiKey: undefined },
  };
  const dataUrl = "data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(payload, null, 2));
  const res = window.AndroidBridge?.saveFile(dataUrl, "arenaai-export-" + Date.now() + ".json") || "error:bridge";
  if (res.startsWith("ok")) toast("Export saved to Downloads ✓");
  else toast(res);
}

async function importData(text) {
  try {
    const data = JSON.parse(text);
    if (!data.chats) throw new Error("Not an ArenaAI export file");
    const ok = await confirmDialog("Import data", `Merge ${data.chats.length} chats, ${(data.library || []).length} library items? Existing data is kept.`, "Import");
    if (!ok) return;
    store.chats.push(...(data.chats || []));
    store.library.push(...(data.library || []));
    if (data.templates) store.templates = data.templates;
    if (data.settings) Object.assign(store.settings, data.settings);
    store.save();
    renderHistory();
    renderLibrary();
    renderUsage();
    toast("Data imported ✓");
  } catch (e) {
    toast("Import failed: " + (e.message || e));
  }
}

// ---------- global search ----------

function setupGlobalSearch() {
  const modal = $("#search-modal");
  $("#global-search-btn").onclick = () => {
    modal.classList.remove("hidden");
    $("#global-search-input").value = "";
    $("#search-results").innerHTML = "";
    $("#global-search-input").focus();
  };
  $("#search-close").onclick = () => modal.classList.add("hidden");
  $("#global-search-input").addEventListener("input", (e) => {
    const q = e.target.value.trim().toLowerCase();
    const box = $("#search-results");
    if (!q) { box.innerHTML = ""; return; }
    const results = [];
    for (const chat of store.chats) {
      for (const m of chat.messages) {
        if (m.content && m.content.toLowerCase().includes(q)) {
          const idx = m.content.toLowerCase().indexOf(q);
          const snippet = m.content.slice(Math.max(0, idx - 60), idx + 90);
          results.push({ chatId: chat.id, chatTitle: chat.title, msgId: m.id, snippet });
          if (results.length >= 30) break;
        }
      }
      if (results.length >= 30) break;
    }
    box.innerHTML = results.length ? results.map((r) => `
      <div class="search-result" data-chat="${r.chatId}" data-msg="${r.msgId}">
        <div class="sr-title">${escapeHtml(r.chatTitle)}</div>
        <div class="sr-snippet">${escapeHtml(r.snippet).replace(new RegExp(escapeHtml(q), "gi"), (m) => `<mark>${m}</mark>`)}</div>
      </div>`).join("") : `<div class="muted small">No results.</div>`;
    box.querySelectorAll(".search-result").forEach((el) => {
      el.onclick = () => {
        state.currentChatId = el.dataset.chat;
        showScreen("chat");
        renderMessages();
        renderHistory();
        const target = document.querySelector(`.msg[data-id="${el.dataset.msg}"]`);
        if (target) {
          target.scrollIntoView({ block: "center" });
          target.style.transition = "background .4s";
          const bg = getComputedStyle(target).backgroundColor;
          target.style.background = "var(--accent-soft)";
          setTimeout(() => (target.style.background = bg), 1200);
        }
        modal.classList.add("hidden");
      };
    });
  });
}

// ---------- history panel (built dynamically) ----------

function buildHistoryPanel() {
  const header = $("#history-btn").parentElement;
  const panel = document.createElement("div");
  panel.id = "history-panel";
  panel.className = "history-panel hidden";
  header.appendChild(panel);
  $("#history-btn").onclick = (e) => {
    e.stopPropagation();
    renderHistory();
    panel.classList.toggle("hidden");
  };
  document.addEventListener("click", (ev) => {
    if (!panel.contains(ev.target) && ev.target.id !== "history-btn") panel.classList.add("hidden");
  });
}

// ---------- rail ----------

function setupRail() {
  $("#rail-toggle").onclick = () => $("#rail").classList.toggle("collapsed");
  $$(".rail-btn[data-screen]").forEach((b) => b.onclick = () => showScreen(b.dataset.screen));
}

// ---------- init ----------

async function init() {
  store.load();
  applyAppearance();
  await fillModelSelects();
  buildHistoryPanel();
  setupRail();
  setupComposer();
  setupConfigure();
  setupMedia();
  setupPlugins();
  setupLibrary();
  setupSettings();
  setupGlobalSearch();

  $("#compare-toggle").onclick = toggleCompare;
  $("#model-select").onchange = () => { store.settings.lastModel = $("#model-select").value; store.save(); };
  $("#model-select-b").onchange = () => { state.modelB = $("#model-select-b").value; };

  renderHistory();
  renderMessages();
  renderQuickTools();

  // hint cards
  $$(".hint-card").forEach((btn) => {
    btn.onclick = () => {
      $("#composer-input").value = btn.dataset.prompt;
      $("#composer-input").focus();
    };
  });

  // plugins
  try {
    await registry.init();
    renderPlugins();
    renderQuickTools();
    toast(`${registry.getAll().length} plugin(s) loaded`);
  } catch (e) {
    console.warn("plugin init failed", e);
  }

  // system color scheme listener
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (store.settings.theme === "system") applyAppearance();
  });

  // Mark the web layer as fully initialized (used by the diagnostic overlay).
  window.__appReady = true;
}

init();
