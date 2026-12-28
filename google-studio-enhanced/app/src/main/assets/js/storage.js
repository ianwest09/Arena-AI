// ============================================================
// storage.js — local persistence (settings, chats, library, usage)
// All data lives on-device in localStorage; nothing is sent anywhere.
// ============================================================

const KEY = "arenaai.v1";

const DEFAULTS = {
  settings: {
    theme: "dark",           // system | dark | light
    accent: "blue",
    railWidth: 256,
    systemInstructions: "",
    temperature: 1.0,
    thinkingEffort: "medium",
    maxTokens: 8192,
    topP: 0.95,
    arenaBaseUrl: "https://api.arena.ai/v1",
    mediaModel: "",
    safety: {
      HARM_CATEGORY_HARASSMENT: true,
      HARM_CATEGORY_HATE_SPEECH: true,
      HARM_CATEGORY_SEXUALLY_EXPLICIT: true,
      HARM_CATEGORY_DANGEROUS_CONTENT: true,
    },
    structuredOutput: false,
    responseSchema: "",
    catalogUrl: "",
    catalogEnabled: true,
    defaultCatalog:
      "https://qdmktidktzrcgfbesmnq.supabase.co/functions/plugin-catalog",
  },
  chats: [],          // [{id, title, pinned, createdAt, updatedAt, messages:[{role,content,images,stats,tools}]}]
  library: [],        // [{id, kind:'chat'|'media', title, tags, createdAt, data}]
  templates: [
    { id: "t1", name: "Summarize", prompt: "Summarize the following in 3 bullet points:\n\n" },
    { id: "t2", name: "Explain like I'm 5", prompt: "Explain the following concept like I'm 5 years old:\n\n" },
    { id: "t3", name: "Code + tests", prompt: "Write clean code for the following task, with tests and a short explanation:\n\n" },
    { id: "t4", name: "Translate", prompt: "Translate the following to {language}:\n\n" },
  ],
  usage: {},          // { totalPrompt, totalCandidates, totalRequests, byModel: {} }
  plugins: { enabled: {}, installed: [] }, // enabled flags + registry records
};

export const store = {
  data: null,

  load() {
    try {
      const raw = localStorage.getItem(KEY);
      this.data = raw ? JSON.parse(raw) : structuredClone(DEFAULTS);
    } catch (e) {
      this.data = structuredClone(DEFAULTS);
    }
    // merge defaults for forward compatibility
    this.data.settings = { ...structuredClone(DEFAULTS.settings), ...(this.data.settings || {}) };
    this.data.safety = undefined;
    return this.data;
  },

  save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.data));
    } catch (e) {
      console.warn("save failed", e);
    }
  },

  get settings() { return this.data.settings; },
  get chats() { return this.data.chats; },
  get library() { return this.data.library; },
  get templates() { return this.data.templates; },
  get usage() { return this.data.usage; },
  get plugins() { return this.data.plugins; },
};

export const uid = (prefix = "id") =>
  prefix + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);

export const fmtTime = (ts) =>
  new Date(ts).toLocaleString(undefined, {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  });
