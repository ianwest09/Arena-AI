// Translator plugin — uses the Gemini API (requires "network" permission).
definePlugin((api) => ({
  tools: {
    translate: async ({ text, targetLanguage }) => {
      if (!text || !String(text).trim()) throw new Error("Text is required.");
      const lang = String(targetLanguage || "English").trim();
      const result = await api.complete(
        `Translate the following text into ${lang}. Reply with only the translation, no explanation.\n\n${text}`,
        { model: "gemini-2.0-flash" }
      );
      return String(result).trim();
    },
  },
  actions: {
    translate: async ({ text, targetLanguage }, sdk) => {
      const lang = String(targetLanguage || "English").trim();
      const result = await api.complete(
        `Translate the following text into ${lang}. Reply with only the translation.\n\n${text || ""}`,
        { model: "gemini-2.0-flash" }
      );
      return String(result).trim();
    },
  },
}));
