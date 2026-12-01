// Room persistence. On Netlify, rooms are saved to Netlify Blobs so a table survives the
// server restarting or scaling to zero. Anywhere Blobs isn't available (local runs, tests),
// rooms simply live in memory.
export async function createStore({ log = console } = {}) {
  const memory = {
    kind: "memory",
    async load() {
      return null;
    },
    async save() {},
    async remove() {},
  };
  if (process.env.COUP_STORE === "memory") return memory;
  try {
    const { getStore } = await import("@netlify/blobs");
    const blobs = getStore({ name: "coup-rooms", consistency: "strong" });
    await blobs.get("__ping__"); // fails fast if Blobs isn't configured here
    let healthy = true;
    const guard = async (label, fn, fallback) => {
      if (!healthy) return fallback;
      try {
        return await fn();
      } catch (e) {
        healthy = false; // stop retrying; keep the game running from memory
        log.warn(`Netlify Blobs ${label} failed, continuing in memory:`, e?.message);
        return fallback;
      }
    };
    return {
      kind: "blobs",
      load: (code) => guard("load", () => blobs.get(code, { type: "json" }), null),
      save: (code, data) => guard("save", () => blobs.setJSON(code, data)),
      remove: (code) => guard("delete", () => blobs.delete(code)),
    };
  } catch (e) {
    log.warn("Netlify Blobs unavailable, rooms are kept in memory:", e?.message);
    return memory;
  }
}
