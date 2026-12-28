// Calculator plugin — evaluates math expressions inside the sandbox.
// No permissions: pure local computation.
definePlugin((api) => {
  const ALLOWED = /^[\d\s+\-*/%^().,a-z]*$/i;

  function evaluate(expression) {
    const expr = String(expression || "").replace(/\^/g, "**");
    if (!ALLOWED.test(expr)) throw new Error("Expression contains disallowed characters.");
    const fn = new Function(
      "sqrt, sin, cos, tan, log, exp, abs, round, floor, ceil, min, max, PI, E",
      `"use strict"; return (${expr});`
    );
    const result = fn(
      Math.sqrt, Math.sin, Math.cos, Math.tan, Math.log, Math.exp,
      Math.abs, Math.round, Math.floor, Math.ceil, Math.min, Math.max,
      Math.PI, Math.E
    );
    if (typeof result !== "number" || !isFinite(result)) {
      throw new Error("Expression did not produce a finite number.");
    }
    return String(Math.round(result * 1e10) / 1e10);
  }

  return {
    tools: {
      calculate: async ({ expression }) => {
        return evaluate(expression);
      },
    },
    actions: {
      calculate: async ({ expression }) => {
        return evaluate(expression);
      },
    },
  };
});
