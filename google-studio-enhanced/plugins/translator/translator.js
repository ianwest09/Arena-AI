// Translator plugin — uses the Arena API (requires "network" permission).
definePlugin((api) => ({
  tools: {
    translate: async ({ text, targetLanguage }) => {
      if (!text || !String(text).trim()) throw new Error("Text is required.");
      const lang = String(targetLanguage || "English").trim();
      const result = await api.complete(
        `Translate the following text into ${lang}. Reply with only the translation, no explanation.\n\n${text}`,
        { model: "arena-auto" }
      );
      return String(result).trim();
    },
  },
  actions: {
    translate: async ({ text, targetLanguage }, sdk) => {
      const lang = String(targetLanguage || "English").trim();
      const result = await api.complete(
        `Translate the following text into ${lang}. Reply with only the translation.\n\n${text || ""}`,
        { model: "arena-auto" }
      );
      return String(result).trim();
    },
  },
}));
