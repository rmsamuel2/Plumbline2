// Loads the browser sources into Node, unmodified, with every built-in workflow.
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const SRC = path.join(__dirname, "..", "src");
const read = (f) => fs.readFileSync(path.join(SRC, f), "utf8").replace(/\r/g, "");
global.window = global;
global.document = { getElementById: () => null, addEventListener() {} }; global.addEventListener ??= () => {};
["engine/runtime.js", "engine/modules.gen.js", "engine/facade.js", "engine/monoid.js", "app/ui-modules.gen.js",
  "app/modules/shared/dom.ts", "app/modules/shared/workspace.ts", "app/modules/shared/auth.ts", "app/modules/editor/editor.ts", "app/modules/analysis/analysis.ts"]
  .forEach((f) => vm.runInThisContext(read(f), { filename: f }));

const workspace = global.__PL.load("studio/shared/workspace.ts");
const { editorDataToUnified: convert, editorEventNames: eventNames } = workspace;
const ed = read("editor/workflow-editor.html"), i = ed.indexOf("const sampleData = {"), j = ed.indexOf("\n    };", ed.indexOf("const examples = {")) + 7;
const examples = vm.runInThisContext("(function(){function normalizeTaskCostItem(c){return c};" + ed.slice(i, j) + ";return examples})()");
const E = global.PlumblineEngine, withAlphabet = (w) => ({ ...w, alphabet: [...new Set(w.transitions.map((t) => t.on))].sort() });
const workflows = {};
for (const [k, w] of Object.entries(E.fixtures())) workflows[k] = { wf: withAlphabet(w) };
for (const [k, w] of Object.entries(global.__PL.load("studio/presets.ts").PRESETS)) workflows[k] = { wf: withAlphabet(w) };
for (const [k, d] of Object.entries(examples)) { const u = convert(d); workflows[k] = { wf: u.workflow, cost: u.cost, time: u.time.stepMinutes, stage: u.meta.stage, raw: d }; }
module.exports = { E, M: global.PlumblineMonoid, core: global.__PL.load("packages/core/src/index.ts"), workflows, convert, eventNames, workspace };
