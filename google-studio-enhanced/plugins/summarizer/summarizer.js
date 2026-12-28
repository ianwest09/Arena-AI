// Summarizer plugin — uses the Arena API (requires "network" permission).
definePlugin((api) => ({
  tools: {
    summarize: async ({ text, style }) => {
      if (!text || !String(text).trim()) throw new Error("Text is required.");
      const hint = style ? ` in ${style}` : "";
      const result = await api.complete(
        `Summarize the following text concisely${hint}.\n\n${text}`,
        { model: "arena-auto" }
      );
      return String(result).trim();
    },
  },
  actions: {
    summarize: async ({ text }) => {
      const result = await api.complete(
        `Summarize the following text in 3 bullet points.\n\n${text || ""}`,
        { model: "arena-auto" }
      );
      return String(result).trim();
    },
  },
}));
