// The AI endpoint, with the database and the model replaced by stand-ins.
"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), path = require("path"), crypto = require("crypto");
const SRC = path.join(__dirname, "..", "server", "src");
process.env.SESSION_SECRET = "test"; process.env.LLM_REQUESTS_PER_HOUR = "3";
const stub = (f, exports) => { const id = require.resolve(path.join(SRC, f)); require.cache[id] = { id, filename: id, loaded: true, exports }; };
const calls = [];
stub("db.js", { query: async () => [], tx: async (_c, f) => f(), one: async (sql, [id]) => (/from sessions/.test(sql) && id.startsWith("s") ? { sessionid: id, userid: "user-" + id, usertype: "user" } : null) });
stub("llm.js", { handle: async (...a) => { calls.push(a); return { text: "ok" }; } });
const app = require(path.join(SRC, "index.js"));
const cookie = (id) => "pl_session=" + id + "." + crypto.createHmac("sha256", "test").update(id).digest("base64url");

test("AI endpoint", async (t) => {
  const srv = app.listen(0, "127.0.0.1"); await new Promise((r) => srv.on("listening", r));
  const post = (body, who) => fetch("http://127.0.0.1:" + srv.address().port + "/api/llm", { method: "POST", headers: { "Content-Type": "application/json", ...(who ? { cookie: cookie(who) } : {}) }, body: JSON.stringify(body) });
  const ask = { intent: "summarize_workflow", payload: { workflow: {} }, model: "something-expensive" };
  try {
    await t.test("health is open and calls no model", async () => { assert.equal((await post({ intent: "health" })).status, 200); assert.equal(calls.length, 0); });
    await t.test("signed out is refused", async () => { assert.equal((await post(ask)).status, 401); assert.equal(calls.length, 0); });
    await t.test("too large is refused", async () => { assert.equal((await post({ ...ask, payload: { workflow: "x".repeat(70000) } }, "s2")).status, 413); assert.equal(calls.length, 0); });
    await t.test("signed in works; the caller cannot choose the model", async () => { assert.equal((await post(ask, "s1")).status, 200); assert.deepEqual(calls[0], ["summarize_workflow", { workflow: {} }]); });
    await t.test("limit is per user", async () => {
      await post(ask, "s1"); await post(ask, "s1");
      const r = await post(ask, "s1"); assert.equal(r.status, 429); assert.ok(Number(r.headers.get("retry-after")) > 0);
      assert.equal((await post(ask, "s3")).status, 200);
    });
  } finally { srv.close(); srv.closeAllConnections(); }
});
