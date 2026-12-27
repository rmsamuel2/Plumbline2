// node --test tests/      (no packages needed)
"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { E, M, core, workflows, convert, eventNames, ui } = require("./load.js");

/* ---- independent oracles: plain definitions, sharing no code with the engine ---- */
const sig = (w, q) => { const s = w.states.find((x) => x.id === q); return s.accept ? "A" : s.reject ? "R" : "N"; };
const go = (w, q, a) => { const t = w.transitions.find((x) => x.from === q && x.on === a); return t && t.to; };
const letters = (w) => [...new Set(w.transitions.map((t) => t.on))];
function strong(w, at) {
  return w.states.every((p) => w.states.every((q) => at[p.id] !== at[q.id] || letters(w).every((a) => {
    const x = go(w, p.id, a), y = go(w, q.id, a); return x === undefined ? y === undefined : y !== undefined && at[x] === at[y];
  })));
}
function live(w) { const S = new Set([w.initial]); for (let n = 0; n !== S.size;) { n = S.size; w.transitions.forEach((t) => S.has(t.from) && S.add(t.to)); } return S; }
// Exactness by its MEANING: the stage histories of real cases are exactly the histories of
// the stage picture. Both are explored as sets of positions, one visible event at a time.
function exactView(w, at) {
  const vis = new Set(w.transitions.filter((t) => at[t.from] !== at[t.to]).map((t) => t.on)), L = live(w);
  const T = w.transitions.filter((t) => L.has(t.from));
  const inner = (S) => { S = new Set(S); for (let n = 0; n !== S.size;) { n = S.size; T.forEach((t) => S.has(t.from) && !vis.has(t.on) && S.add(t.to)); } return S; };
  const steps = [...new Set(T.filter((t) => vis.has(t.on)).map((t) => JSON.stringify([at[t.from], t.on, at[t.to]])))].map((x) => JSON.parse(x));
  const kinds = (b) => new Set([...L].filter((q) => at[q] === b).map((q) => sig(w, q)).filter((k) => k !== "N"));
  // Per state (not per history), so that each case, not just some case, can go on.
  return [...L].every((q) => { const I = inner([q]);
    return steps.every(([b, a, c]) => b !== at[q] || T.some((t) => I.has(t.from) && t.on === a && at[t.to] === c)) &&
      [...kinds(at[q])].every((k) => [...I].some((x) => sig(w, x) === k)); });
}
let seed = 7; const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
function randomMachine(n, k) {
  const Q = [...Array(n).keys()].map((i) => "q" + i), S = ["a", "b", "c"].slice(0, k), tr = [];
  Q.forEach((q) => S.forEach((a) => { if (rnd(10) < 7) tr.push({ from: q, on: a, to: Q[rnd(n)] }); }));
  return { id: "r", name: "r", alphabet: S, initial: "q0", states: Q.map((id, i) => ({ id, label: id, role: "step", initial: !i, accept: rnd(4) === 0, reject: false })), transitions: tr };
}
const randomBlocks = (w, k) => { const b = [...Array(k)].map(() => []); w.states.forEach((s) => b[rnd(k)].push(s.id)); return b.filter((x) => x.length); };
const place = (blocks) => Object.fromEntries(blocks.flatMap((b, i) => b.map((q) => [q, i])));
// Expected totals by pushing probability forward until it runs out.
function simulate(w, prob, amount) {
  let m = { [w.initial]: 1 }, total = 0, done = 0;
  for (let i = 0; i < 20000 && Object.keys(m).length; i++) { const n = {}; for (const q in m) { total += m[q] * (amount(q) || 0); if (sig(w, q) !== "N") done += m[q]; w.transitions.forEach((t) => { const x = m[q] * (prob(t) || 0); if (t.from === q && x > 1e-15) n[t.to] = (n[t.to] || 0) + x; }); } m = n; }
  return { total, done };
}
const close = (a, b, eps = 0.02) => assert.ok(Math.abs(a - b) <= eps, a + " vs " + b);
const vendor = workflows.vendor_onboarding_flawed;

test("congruence check agrees with the definition on random machines", () => {
  let yes = 0;
  for (let i = 0; i < 4000; i++) {
    const w = randomMachine(2 + rnd(3), 1 + rnd(2)), blocks = randomBlocks(w, 1 + rnd(3)), want = strong(w, place(blocks));
    yes += want;
    assert.equal(E.certify(w, { kind: "partition_has_sp", blocks }, { kind: "none" }).ok, want);
    assert.equal(M.certify(w, { kind: "monoid_congruence" }, { kind: "congruence", blockOf: place(blocks) }).ok, want);
  }
  assert.ok(yes > 100, "too few positive cases: " + yes);
});

test("stage-view check agrees with the definition on random machines", () => {
  let yes = 0;
  for (let i = 0; i < 6000; i++) {
    const w = randomMachine(3 + rnd(3), 1 + rnd(3)), blocks = randomBlocks(w, 2 + rnd(2));
    if (blocks.length < 2 || blocks.length === w.states.length) continue;
    const want = exactView(w, place(blocks)); yes += want;
    assert.equal(E.certify(w, { kind: "stage_view", blocks }, { kind: "none" }).ok, want);
  }
  assert.ok(yes > 100, "too few positive cases: " + yes);
});

test("forged witnesses are refused", () => {
  const w = vendor.wf, all = w.states.map((s) => s.id), dead = "V14", L = [...live(w)];
  const reach = (reachable, state) => E.certify(w, { kind: "unreachable", state }, { kind: "reach_set", reachable }).ok;
  assert.equal(reach(L, dead), true);
  assert.equal(reach(L.filter((q) => q !== "V09"), "V09"), false, "not closed");
  assert.equal(reach([], dead), false, "start missing");
  assert.equal(reach(all, dead), false, "state is in the set");
  assert.equal(E.certify(w, { kind: "partition_has_sp", blocks: [all.slice(1)] }, {}).ok, false, "a state is missing");
  assert.equal(E.certify(w, { kind: "partition_has_sp", blocks: [all, ["V01"]] }, {}).ok, false, "a state is in two blocks");
  assert.equal(E.certify(w, { kind: "no_such_thing" }, {}).ok, false);
  const twice = { ...w, transitions: w.transitions.concat({ from: "V01", on: w.transitions.find((t) => t.from === "V01").on, to: "V13" }) };
  assert.equal(E.certify(twice, { kind: "unreachable", state: dead }, { kind: "reach_set", reachable: L }).ok, false, "not deterministic");
});

test("capped loops: certificate holds exactly when the capped machine has no cycle", () => {
  let some = 0;
  for (let i = 0; i < 1500; i++) {
    const w = randomMachine(2 + rnd(4), 1 + rnd(2));
    for (const f of E.analyze(w).filter((x) => x.act && x.act.kind === "cap")) {
      some++;
      assert.equal(f.provenance, "certified");
      const { machine } = core.capMachine(w, f.act.edges, f.act.cap);
      const inside = new Set(f.act.scc), T = machine.transitions.filter((t) => inside.has(t.from.split("#")[0]) && inside.has(t.to.split("#")[0]));
      let ids = new Set(T.flatMap((t) => [t.from, t.to]));            // strip sinks until nothing is left
      for (let n = -1; n !== ids.size;) { n = ids.size; ids = new Set([...ids].filter((q) => T.some((t) => t.from === q && ids.has(t.to)))); }
      assert.equal(ids.size, 0);
          }
    for (const p of core.findLoops(w).filter((x) => x.act.kind === "cap")) {
      assert.equal(E.certify(w, p.obligation, p.witness).ok, true);
      assert.equal(E.certify(w, { ...p.obligation, edges: p.obligation.edges.slice(1) }, p.witness).ok, false, "one counted event too few");
    }
  }
  assert.ok(some > 200);
});

test("vendor example: no invented savings; the cap is shown with its price", () => {
  const r = E.improvements(vendor.wf, vendor.cost, { time: vendor.time });
  assert.equal(Math.round(r.base.cost), 58470);
  assert.equal(r.items.reduce((a, f) => a + f.cost, 0), 0);
  assert.equal(r.items.reduce((a, f) => a + f.minutes, 0), 0);
  assert.equal(r.items.some((f) => f.tool === "run_in_parallel"), false);
  const cap = r.items.find((f) => f.act.kind === "cap");
  assert.deepEqual(cap.act.edges.map((e) => [e.from, e.on]), [["V09", "correction_received"]]);
  assert.equal(Math.round(cap.tradeoff.costAfter), 20244);
  close(cap.tradeoff.completionAfter, 0.378, 0.001);
  assert.equal(r.items.find((f) => f.act.kind === "loop").provenance, "refuted");
});

test("every price equals a direct simulation of the changed machine", () => {
  for (const [name, x] of Object.entries(workflows)) {
    if (!x.cost) continue;
    const P = (t) => x.cost.branchProb[t.from.split("#")[0] + "::" + t.on], C = (q) => (sig(x.wf, q.split("#")[0]) === "N" ? x.cost.stepCost[q.split("#")[0]] : 0);   // the engine's rule: an ending costs nothing
    const r = E.improvements(x.wf, x.cost, { time: x.time }), before = simulate(x.wf, P, C).total;
    close(r.base.cost, before);
    let w = x.wf;
    for (const f of r.items) {
      if (f.act.kind === "merge") w = core.mergeStates(w, f.act.keep, f.act.drop);
      if (f.act.kind === "delete") w = core.dropStates(w, [f.act.state]);
      if (f.act.kind === "cap") {
        const s = simulate(core.capMachine(x.wf, f.act.edges, f.act.cap).machine, P, C);
        close(f.tradeoff.costAfter, s.total); close(f.tradeoff.completionAfter, s.done, 1e-4);
      }
      if (f.provenance === "refuted") assert.equal(f.cost + f.minutes, 0, name);
    }
    close(r.items.reduce((a, f) => a + f.cost, 0), before - simulate(w, P, C).total, 0.05);
    const T = (q) => (sig(x.wf, q) === "N" ? x.time[q] : 0), minutes = simulate(x.wf, P, T).total;
    if (/vendor|mortgage|refund/.test(name)) assert.ok(minutes > 0, name + " has no times"); close(r.base.minutes, minutes, 0.05);
    close(r.items.reduce((a, f) => a + f.minutes, 0), minutes - simulate(w, P, T).total, 0.05);
  }
});

test("merging true duplicates saves the difference", () => {
  const S = (id, o) => ({ id, label: id, role: "step", ...o });
  const w = { id: "d", name: "d", alphabet: ["x", "y", "z"], initial: "S", states: [S("S", { initial: true }), S("A"), S("B"), S("E", { accept: true })],
    transitions: [{ from: "S", on: "x", to: "A" }, { from: "S", on: "y", to: "B" }, { from: "A", on: "z", to: "E" }, { from: "B", on: "z", to: "E" }] };
  const m = { stepCost: { S: 0, A: 10, B: 50, E: 0 }, branchProb: { "S::x": 0.5, "S::y": 0.5, "A::z": 1, "B::z": 1 } };
  const f = E.improvements(w, m).items.find((x) => x.act.kind === "merge");
  assert.equal(f.act.keep, "A"); assert.equal(f.cost, 20);
});

test("overlap needs declared dependencies", () => {
  const S = (id, o) => ({ id, label: id, role: "step", ...o });
  const w = { id: "o", name: "o", alphabet: ["a", "b", "c"], initial: "S", states: [S("S", { initial: true }), S("X"), S("Y"), S("E", { accept: true })],
    transitions: [{ from: "S", on: "a", to: "X" }, { from: "X", on: "b", to: "Y" }, { from: "Y", on: "c", to: "E" }] };
  const m = { stepCost: {}, branchProb: { "S::a": 1, "X::b": 1, "Y::c": 1 } }, time = { X: 30, Y: 20 };
  const run = (dependsOn) => { const p = E.parseWorkflow({ ...w, meta: { dependsOn } }); assert.ok(p.ok); return E.improvements(p.value, m, { time }).items.filter((f) => f.tool === "run_in_parallel"); };
  assert.equal(run({}).length, 0);
  assert.equal(run({ Y: ["X"] }).length, 0);
  const ok = run({ Y: ["S"] }); assert.equal(ok.length, 1); assert.equal(ok[0].minutes, 20);
  assert.equal(run({ Y: ["S"], X: ["Y"] }).length, 0);
});

test("editor dependencies reach the engine", () => {
  const d = JSON.parse(JSON.stringify(vendor.raw)), s = d.states[2]; s.depends_on = [d.states[0].state_key];
  assert.equal(Object.keys(convert(d).workflow.meta.dependsOn).length, 1);
  assert.equal(E.parseWorkflow(convert(d).workflow).ok, true);
});

/* ---- event names ---- */
const drawing = (arrows) => ({ process: { process_key: "p", name: "p" }, stages: [],
  states: [...new Set(arrows.flatMap(([f, , t]) => [f, t]))].map((k, i) => ({ state_key: k, name: k, state_type: i ? "NORMAL" : "START" })),
  transitions: arrows.map(([f, e, t], i) => ({ transition_key: "T" + i, from_state_key: f, event_name: e, to_state_key: t, guard_condition: "g" + i })) });
const spaced = (v) => v.trim().replace(/\s+/g, "_");

test("a repeated event gets a name used nowhere else, and keeps the drawn one", () => {
  const r = convert(drawing([["A", "x", "B"], ["A", "x", "C"], ["C", "x_2", "B"], ["B", "x", "A"]])).workflow.transitions;
  assert.deepEqual(r.map((t) => [t.on, t.event]), [["x", undefined], ["x_3", "x"], ["x_2", undefined], ["x", undefined]]);
  // Later in the drawing makes no difference; names that differ only in dropped symbols stay apart.
  const s = convert(drawing([["A", "go?", "B"], ["B", "go!", "C"], ["C", "go_", "A"]])).workflow.transitions;
  assert.equal(new Set(s.map((t) => t.on)).size, 3); assert.equal(s[2].on, "go_"); assert.deepEqual(s.map((t) => t.event), ["go?", "go!", undefined]);
});

test("event names on random drawings: deterministic, faithful, nothing merged", () => {
  const N = ["x", "x_2", "x_3", "x 2", "x?", "x!", "", "event2", "T1"];
  for (let i = 0; i < 3000; i++) {
    const d = drawing([...Array(1 + rnd(9))].map(() => ["q" + rnd(3), N[rnd(N.length)], "q" + rnd(3)])), tr = convert(d).workflow.transitions;
    assert.equal(tr.length, d.transitions.length);
    assert.equal(new Set(tr.map((t) => t.from + " " + t.on)).size, tr.length);
    tr.forEach((t, k) => { const a = d.transitions[k], raw = a.event_name || a.transition_key;
      assert.equal(spaced(t.event || t.on), spaced(raw)); assert.deepEqual([t.from, t.to], [a.from_state_key, a.to_state_key]);
      tr.forEach((o, m) => { if (o.on === t.on) assert.equal(spaced(d.transitions[m].event_name || d.transitions[m].transition_key), spaced(raw)); }); });
    const p = E.parseWorkflow(convert(d).workflow); if (p.ok) assert.deepEqual(p.value.transitions.map((t) => t.event), tr.map((t) => t.event));
  }
});

test("the drawn name appears in the validation list; the examples need no renaming", () => {
  const w = E.parseWorkflow(convert(drawing([["A", "x", "B"], ["A", "x", "C"]])).workflow).value;
  assert.ok(E.validate(w).some((i) => i.level === "warn" && i.msg.includes('x_2 is the arrow drawn as "x"')));
  for (const { raw } of Object.values(workflows)) if (raw) eventNames(raw).forEach((n, i) => assert.deepEqual(n, { on: raw.transitions[i].event_name }));
});

test("sync back to the editor keeps every repeated arrow and its guard", () => {
  const cut = (a, b) => ui.slice(ui.indexOf(a), ui.indexOf(b, ui.indexOf(a)));
  const { back, align } = new Function("PAD", "COLW", "ROWH", "GRID", "const clone = (x) => JSON.parse(JSON.stringify(x));" +
    cut("function normalise(w)", "function autoLayout(") + cut("function editorNum(v)", "function importEditorData(") + cut("function editorWorkflowIdMap(", "function editorBuildBuckets(") +
    cut("function studioDocToEditorData(", "function pushStudioToEditor(") + ";return { back: studioDocToEditorData, align: realignEventNames }")(40, 200, 80, 10);
  const src = drawing([["A", "x", "B"], ["A", "x", "C"], ["A", "x", "D"], ["D", "y", "A"]]), u = convert(src);
  const d = { wf: u.workflow, editorData: src, cost: {}, time: {}, owner: {}, stage: {}, branch: { ...u.cost.branchProb, "A::x_2": 0.7 } };
  const seen = (x) => x.transitions.map((t) => [t.event_name, t.to_state_key, t.guard_condition]);
  assert.deepEqual(seen(back(d)), seen(src));
  // Delete the first x: the others move up one name, and a second sync loses nothing.
  d.wf.transitions.shift(); d.editorData = back(d); align(d, d.editorData);
  assert.deepEqual(seen(d.editorData), seen(src).slice(1));
  assert.deepEqual(d.wf.transitions.map((t) => [t.on, t.event]), [["x", undefined], ["x_2", "x"], ["y", undefined]]);
  assert.equal(d.branch["A::x"], 0.7);
  assert.deepEqual(seen(back(d)), seen(src).slice(1));
});

test("stage pictures offered on built-in workflows are exact", () => {
  let n = 0;
  for (const x of Object.values(workflows)) for (const f of E.analyze(x.wf).filter((y) => y.act.kind === "stages" && y.provenance === "certified")) { n++; assert.ok(exactView(x.wf, place(f.act.blocks))); }
  assert.ok(n > 0);
});

test("redesign comparison respects event names and endings", () => {
  const S = (id, o) => ({ id, label: id, role: "step", ...o });
  const mk = (good, bad) => ({ id: "x", name: "x", alphabet: ["approve", "reject", "submit"], initial: "S", states: [S("S", { initial: true }), S("D"), S("G", { accept: true }), S("B", { reject: true })],
    transitions: [{ from: "S", on: "submit", to: "D" }, { from: "D", on: good, to: "G" }, { from: "D", on: bad, to: "B" }] });
  const a = mk("approve", "reject"), swapped = mk("reject", "approve"), v = M.redesign(a, swapped);
  assert.equal(M.redesign(a, a).verdict.ok, true);
  assert.equal(v.verdict.ok, false);
  assert.match(JSON.stringify(v), /submit, (approve|reject)/);
  const split = { ...a, states: a.states.concat(S("D2")), transitions: a.transitions.concat({ from: "D2", on: "approve", to: "G" }) };
  assert.equal(M.redesign(a, split).verdict.ok, true, "an unreachable step changes nothing");
});

test("redesign verdict equals language equality on random machines", () => {
  let same = 0;
  const lang = (w) => { const out = []; for (let n = 0; n <= 6; n++) for (let c = 0; c < 2 ** n; c++) { let q = w.initial; for (let i = 0; i < n && q !== undefined; i++) q = go(w, q, "ab"[(c >> i) & 1]); out.push(q === undefined ? "N" : sig(w, q)); } return out.join(""); };
  for (let i = 0; i < 1200; i++) {
    const a = randomMachine(1 + rnd(3), 2), b = randomMachine(1 + rnd(3), 2), want = lang(a) === lang(b); same += want;   // 6 letters separate machines of up to 4+4 states
    assert.equal(M.redesign(a, b).verdict.ok, want);
  }
  assert.ok(same > 20, "too few equal pairs: " + same);
});

test("monoid loop check finds exactly the machines with a cycle", () => {
  for (let i = 0; i < 1500; i++) {
    const w = randomMachine(2 + rnd(3), 1 + rnd(2)); let S = new Set(w.states.map((s) => s.id));
    for (let n = -1; n !== S.size;) { n = S.size; S = new Set([...S].filter((q) => w.transitions.some((t) => t.from === q && S.has(t.to)))); }
    assert.equal(M.certify(w, { kind: "monoid_acyclic" }, null).ok, S.size === 0);
  }
});
