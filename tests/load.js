// Loads the browser sources into Node, unmodified, with every built-in workflow.
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const SRC = path.join(__dirname, "..", "src");
const read = (f) => fs.readFileSync(path.join(SRC, f), "utf8").replace(/\r/g, "");
global.window = global;
global.document = { getElementById: () => null };
["engine/runtime.js", "engine/modules.gen.js", "engine/facade.js", "engine/monoid.js", "app/ui-modules.gen.js"]
  .forEach((f) => vm.runInThisContext(read(f), { filename: f }));

const ui = read("app/ui-modules.gen.js");
const { editorDataToUnified: convert, editorEventNames: eventNames } = vm.runInThisContext("(function(){const PAD=40,COLW=200,ROWH=80,GRID=10;" +
  ui.slice(ui.indexOf("function editorNum(v)"), ui.indexOf("function importEditorData(")) + ";return { editorDataToUnified, editorEventNames }})()");
const ed = read("editor/workflow-editor.html"), i = ed.indexOf("const sampleData = {"), j = ed.indexOf("\n    };", ed.indexOf("const examples = {")) + 7;
const examples = vm.runInThisContext("(function(){function normalizeTaskCostItem(c){return c};" + ed.slice(i, j) + ";return examples})()");
const E = global.PlumblineEngine, withAlphabet = (w) => ({ ...w, alphabet: [...new Set(w.transitions.map((t) => t.on))].sort() });
const workflows = {};
for (const [k, w] of Object.entries(E.fixtures())) workflows[k] = { wf: withAlphabet(w) };
for (const [k, w] of Object.entries(global.__PL.load("studio/presets.ts").PRESETS)) workflows[k] = { wf: withAlphabet(w) };
for (const [k, d] of Object.entries(examples)) { const u = convert(d); workflows[k] = { wf: u.workflow, cost: u.cost, time: u.time.stepMinutes, stage: u.meta.stage, raw: d }; }
module.exports = { E, M: global.PlumblineMonoid, core: global.__PL.load("packages/core/src/index.ts"), workflows, convert, eventNames, ui };
