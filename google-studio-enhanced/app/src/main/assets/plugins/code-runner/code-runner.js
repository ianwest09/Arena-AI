// JS Code Runner plugin — executes JS inside the sandboxed iframe.
// No permissions: runs entirely inside the plugin sandbox.
definePlugin((api) => {
  async function run(code) {
    const src = String(code || "");
    if (!src.trim()) throw new Error("No code provided.");
    const logs = [];
    const sandboxConsole = {
      log: (...a) => logs.push(a.map((x) => stringify(x)).join(" ")),
      warn: (...a) => logs.push("⚠ " + a.map((x) => stringify(x)).join(" ")),
      error: (...a) => logs.push("✗ " + a.map((x) => stringify(x)).join(" ")),
    };
    function stringify(x) {
      try {
        return typeof x === "object" ? JSON.stringify(x) : String(x);
      } catch {
        return String(x);
      }
    }
    let returned = null;
    let hasReturn = false;
    // async-aware: wrap so `await` works and return values are captured
    const wrapped = "(async () => {\n" + src + "\n})()";
    const fn = new Function("console", "return (" + wrapped + ");");
    try {
      const maybePromise = fn(sandboxConsole);
      if (maybePromise && typeof maybePromise.then === "function") {
        returned = await maybePromise;
      } else {
        returned = maybePromise;
      }
      hasReturn = true;
    } catch (e) {
      logs.push("✗ " + (e && e.message ? e.message : String(e)));
    }
    const out = [];
    if (logs.length) out.push("Output:\n" + logs.join("\n"));
    if (hasReturn && returned !== undefined) {
      out.push("Returned: " + stringify(returned));
    }
    if (!out.length) out.push("(no output)");
    return out.join("\n\n");
  }

  return {
    tools: {
      run: async ({ code }) => run(code),
    },
    actions: {
      run: async ({ code }) => run(code),
    },
  };
});
