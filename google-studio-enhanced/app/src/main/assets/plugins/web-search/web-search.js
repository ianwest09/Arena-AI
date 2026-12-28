// Web Search plugin — grounds answers via the Arena API (best-effort; no built-in grounding source).
// Runs inside the permission-gated sandbox; `api.webSearch` requires the
// "web_search" permission declared in the manifest.
definePlugin((api) => ({
  tools: {
    search: async ({ query }, sdk) => {
      if (!query || !query.trim()) throw new Error("A query is required.");
      const result = await api.webSearch(String(query));
      const sources = (result && result.sources) || [];
      const text = (result && result.text) || "No answer found.";
      const out = [text];
      if (sources.length) {
        out.push("\nSources:");
        for (const s of sources.slice(0, 8)) {
          if (s.webUri) out.push(`- ${s.title || "source"}: ${s.webUri}`);
        }
      }
      return out.join("\n");
    },
  },
  actions: {
    search: async ({ query }, sdk) => {
      const result = await api.webSearch(String(query || ""));
      return (result && result.text) || "No answer found.";
    },
  },
}));
