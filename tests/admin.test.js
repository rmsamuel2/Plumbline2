// Changing an account's type, with the database replaced by a stand-in.
"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), path = require("path"), crypto = require("crypto"), fs = require("fs");
const SRC = path.join(__dirname, "..", "server", "src");
process.env.SESSION_SECRET = "test";
const stub = (f, exports) => { const id = require.resolve(path.join(SRC, f)); require.cache[id] = { id, filename: id, loaded: true, exports }; };
const types = { boss: "superuser", ann: "user" }, audit = [];
stub("db.js", {
  query: async () => [],
  one: async (sql, [id]) => (/from sessions/.test(sql) && types[id] ? { sessionid: id, userid: id, usertype: types[id] } : null),
  tx: async (_c, f) => f({
    o: async (sql, [id]) => (/count/.test(sql) ? { n: Object.entries(types).filter(([k, t]) => k !== id && t === "superuser").length } : types[id] ? { id, user_type: types[id] } : null),
    q: async (sql, a) => { if (/^update users/.test(sql)) types[a[0]] = a[1]; else audit.push(sql); return []; }
  })
});
stub("llm.js", {});
const app = require(path.join(SRC, "index.js"));
const cookie = (id) => "pl_session=" + id + "." + crypto.createHmac("sha256", "test").update(id).digest("base64url");

test("changing an account's type", async () => {
  const srv = app.listen(0, "127.0.0.1"); await new Promise((r) => srv.on("listening", r));
  const set = async (who, id, userType) => (await fetch("http://127.0.0.1:" + srv.address().port + "/api/admin/users/" + id + "/type",
    { method: "POST", headers: { "Content-Type": "application/json", cookie: cookie(who) }, body: JSON.stringify({ userType }) })).status;
  try {
    assert.equal(await set("ann", "ann", "collaborator"), 403, "only a superuser may");
    assert.equal(await set("boss", "ann", "collaborator"), 200); assert.equal(types.ann, "collaborator"); assert.equal(audit.length, 1);
    assert.equal(await set("ann", "ann", "superuser"), 403, "a collaborator is not a superuser");
    assert.equal(await set("boss", "ann", "owner"), 400);
    assert.equal(await set("boss", "boss", "collaborator"), 400, "not your own superuser access");
  } finally { srv.close(); srv.closeAllConnections(); }
});

test("one route changes the type, and each migration number is used once", () => {
  assert.equal(fs.readFileSync(path.join(SRC, "index.js"), "utf8").split("/api/admin/users/:id/type").length, 2);
  const numbers = fs.readdirSync(path.join(SRC, "..", "migrations")).map((f) => f.slice(0, 3));
  assert.equal(new Set(numbers).size, numbers.length);
});
