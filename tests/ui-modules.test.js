// The screen modules: what they use from each other, and the Analysis -> Editor sync.
"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("fs"), path = require("path");
const { workspace: ws } = require("./load.js");
const DIR = path.join(__dirname, "..", "src", "app", "modules");
const FILE = { dom_1: "shared/dom.ts", ws_1: "shared/workspace.ts", auth_1: "shared/auth.ts", ed_1: "editor/editor.ts" };

test("every name used from another module is exported by it", () => {
  const read = (f) => fs.readFileSync(path.join(DIR, f), "utf8");
  const out = Object.fromEntries(Object.entries(FILE).map(([k, f]) => [k, new Set([...read(f).matchAll(/exports(?:\.(\w+)|\["(\w+)"\])\s*=/g)].map((m) => m[1] || m[2]))]));
  const missing = [];
  for (const f of fs.readdirSync(DIR, { recursive: true }).filter((x) => x.endsWith(".ts")))
    for (const [name, k, id] of read(f).matchAll(/\b(dom_1|ws_1|auth_1|ed_1)\.(\w+)/g))
      if (!out[k].has(id)) missing.push(f + ": " + name);
  assert.deepEqual([...new Set(missing)], []);
});

test("a change made while the Editor is hidden reaches it, except another user's workflow", async () => {
  const ed = global.__PL.load("studio/modules/editor.ts"), sent = [];
  const page = { classList: { contains: () => false } }, frame = { contentWindow: { postMessage: (m) => sent.push(m) } };
  global.document.getElementById = (id) => ({ editorPage: page, workflowEditorFrame: frame })[id] || null;
  const pushed = async () => { await new Promise((r) => setTimeout(r, 260)); return sent.filter((m) => m.type === "plumbline-studio-data").map((m) => m.data.transitions.map((t) => t.event_name)); };
  ed.init({});
  const st = (k, t) => ({ process_key: "p", state_key: k, stage_key: "s", name: k, state_type: t });
  const tr = (e, to) => ({ process_key: "p", transition_key: e, event_name: e, from_state_key: "A", to_state_key: to });
  ed.importEditorData({ process: { process_key: "p", name: "p" }, stages: [{ stage_key: "s", name: "s" }], states: [st("A", "START"), st("B", "FINAL"), st("C", "FINAL")], transitions: [tr("x", "B"), tr("y", "C")] }, { silent: true });
  ws.commit();
  assert.deepEqual(await pushed(), [], "nothing changed, nothing sent");
  ws.D().wf.transitions.pop(); ws.commit();
  assert.deepEqual(await pushed(), [["x"]]);
  ws.D().adminWorkflowAccess = { mode: "edit" }; ws.D().wf.transitions[0].on = "z"; ws.commit();
  assert.equal((await pushed()).length, 1);
});
