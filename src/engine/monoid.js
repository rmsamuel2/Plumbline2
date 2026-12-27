/* ============================================================================
 * Plumbline — TRUE monoid-based engine (window.PlumblineMonoid)
 * ----------------------------------------------------------------------------
 * The prior engine works on the transition FUNCTION δ over states (bisimulation,
 * SP partitions, SCC + ranking). This module instead materialises the algebra
 * the workflow really defines — its TRANSITION MONOID — and recasts each of the
 * six tools as a genuine monoid operation whose law the Lemma kernel proves.
 *
 * Transition monoid M(A):
 *   For an input word w, the letters act on the (partial, deterministic) state
 *   set Q as a partial transformation δ_w : Q ⇀ Q. M(A) = { δ_w : w ∈ Σ* } under
 *   composition, with identity δ_ε = id_Q. The map η : Σ* → M(A), w ↦ δ_w, is a
 *   surjective MONOID HOMOMORPHISM (η(uv) = η(u)·η(v)); M is built by closing the
 *   generators { δ_a : a ∈ Σ } ∪ {id} under (diagrammatic) composition.
 *
 * Convention: elements compose left-to-right so η respects concatenation.
 *   (f · g)(q) = g(f(q))     — "apply f, then g".     id · f = f · id = f.
 *
 * The six tools, stated on the monoid (each an obligation the kernel discharges):
 *   1. Transition morphism   η : Σ* ↠ M(A)      the mult table IS composition
 *   2. Zoom out              φ : M(A) ↠ M(A/π)  π is a STRONG congruence: states in one
 *                                                 block make the same moves. Comparing only
 *                                                 the moves both make is not sufficient.
 *   3. Spot duplicates       ψ : M(A) ↠ M_syn   Nerode/syntactic quotient
 *   4. Move the decision     h : M₁ ≅ M₂         isomorphism of SYNTACTIC monoids that sends each
 *                                                 event to itself and keeps the endings
 *   5. Two views             M ↪ M/π₁ × M/π₂     two congruences, trivial meet (subdirect);
 *                                                 NOT by itself a licence to run in parallel
 *   6. Find the loops        a non-empty word acting as a nonzero idempotent = a cycle;
 *                            aperiodicity is reported separately: it means "no counting",
 *                            and holds for many workflows that do loop
 *
 * Nothing here is trusted on faith: checkMonoid() REBUILDS M(A) from the workflow
 * and re-verifies every witness against it — certificate, or counterexample.
 * ==========================================================================*/
window.PlumblineMonoid = (function () {
  "use strict";

  var CAP = 4096;   // guard: max |M(A)| before we decline (state-explosion)

  /* ---- IR helpers (self-contained; same IR the rest of the engine uses) --- */
  function Qof(wf) { return wf.states.map(function (s) { return s.id; }).slice().sort(); }
  function deltaMap(wf) {
    var m = {}; wf.transitions.forEach(function (t) { m[t.from + "" + t.on] = t.to; });
    return m;
  }
  function termSig(wf, id) {
    var s = wf.states.find(function (x) { return x.id === id; });
    return s && s.accept ? "A" : s && s.reject ? "R" : "N";
  }

  /* ---- element = partial transformation of Q, as a canonical string+map --- */
  // rep: array parallel to Q, rep[i] = image index in Q, or -1 (undefined).
  function idRep(Q) { return Q.map(function (_, i) { return i; }); }
  function genRep(wf, a, Q, pos, d) {
    return Q.map(function (q) {
      var to = d[q + "" + a];
      return to === undefined ? -1 : (pos[to] === undefined ? -1 : pos[to]);
    });
  }
  function composeRep(f, g) {                 // (f·g)(q) = g(f(q))
    return f.map(function (fi) { return fi < 0 ? -1 : g[fi]; });
  }
  function keyOf(rep) { return rep.join(","); }

  /* ---- build the transition monoid M(A) ---------------------------------- */
  function transitionMonoid(wf) {
    var Q = Qof(wf), pos = {}; Q.forEach(function (q, i) { pos[q] = i; });
    var d = deltaMap(wf);
    var elems = [], index = {};
    function intern(rep) {
      var k = keyOf(rep);
      if (index[k] !== undefined) return index[k];
      var i = elems.length; elems.push({ rep: rep, key: k }); index[k] = i; return i;
    }
    var idI = intern(idRep(Q));
    var gens = {};
    wf.alphabet.forEach(function (a) { gens[a] = intern(genRep(wf, a, Q, pos, d)); });

    // right-closure from id under the generators reaches every δ_w
    var frontier = elems.slice(), capped = false;
    while (frontier.length && !capped) {
      var next = [];
      for (var f = 0; f < frontier.length; f++) {
        for (var ai = 0; ai < wf.alphabet.length; ai++) {
          var prod = composeRep(frontier[f].rep, elems[gens[wf.alphabet[ai]]].rep);
          var before = elems.length, i = intern(prod);
          if (i === before) { next.push(elems[i]); if (elems.length > CAP) { capped = true; break; } }
        }
        if (capped) break;
      }
      frontier = next;
    }

    // multiplication table (dense; |M|² — fine under the cap)
    var n = elems.length, mul = new Array(n);
    for (var i = 0; i < n; i++) {
      mul[i] = new Array(n);
      for (var j = 0; j < n; j++) mul[i][j] = index[keyOf(composeRep(elems[i].rep, elems[j].rep))];
    }
    return {
      Q: Q, pos: pos, size: n, capped: capped, elems: elems, index: index,
      id: idI, gens: gens, mul: mul,
      apply: function (i, q) { var r = elems[i].rep[pos[q]]; return r < 0 ? undefined : Q[r]; },
      word: function (w) {                 // η(w): fold the letters left-to-right
        var e = idI; for (var k = 0; k < w.length; k++) e = mul[e][gens[w[k]]]; return e;
      },
      isPerm: function (i) { var r = elems[i].rep, seen = {}; // total + injective ⇒ permutation
        for (var x = 0; x < r.length; x++) { if (r[x] < 0 || seen[r[x]]) return false; seen[r[x]] = 1; } return true; }
    };
  }

  /* ---- powers & aperiodicity (Schützenberger: star-free ⇔ group-free) ---- */
  // The finite sequence m, m², m³, … is eventually periodic. m is aperiodic
  // iff that period is 1 (∃n: mⁿ = mⁿ⁺¹). A period > 1 is a nontrivial cyclic
  // subgroup — a genuine "counter" / permutation loop: the counterexample.
  function periodOf(M, m) {
    var seen = {}, cur = m, k = 1;
    while (true) {
      if (seen[cur] !== undefined) return { start: seen[cur], period: k - seen[cur] };
      seen[cur] = k; cur = M.mul[cur][m]; k++;
      if (k > M.size + 2) return { start: 1, period: 1 };  // safety
    }
  }
  function aperiodicity(M) {
    for (var m = 0; m < M.size; m++) {
      if (m === M.id) continue;
      var p = periodOf(M, m);
      if (p.period > 1) return { aperiodic: false, elem: m, period: p.period, enters: p.start };
    }
    return { aperiodic: true };
  }

  /* ---- congruences (M-invariant partitions) ------------------------------ */
  // A partition of Q is a strong congruence iff, for every event, states in one
  // block either all move, into one block, or all cannot move. The smallest congruence containing a pair {s,t}
  // is its closure under δ — the Hartmanis–Stearns principal congruence.
  function ufMake(Q) { var p = {}; Q.forEach(function (q) { p[q] = q; }); return p; }
  function ufFind(p, x) { while (p[x] !== x) { p[x] = p[p[x]]; x = p[x]; } return x; }
  function ufUnion(p, a, b) { var ra = ufFind(p, a), rb = ufFind(p, b); if (ra !== rb) p[ra] = rb; return ra !== rb; }
  function blocksOf(Q, p) { var b = {}; Q.forEach(function (q) { b[q] = ufFind(p, q); }); return b; }

  function principalCongruence(wf, Q, s, t) {         // smallest congruence with s≡t
    var d = deltaMap(wf), p = ufMake(Q); ufUnion(p, s, t);
    var changed = true;
    while (changed) {
      changed = false;
      for (var i = 0; i < Q.length; i++) for (var j = i + 1; j < Q.length; j++) {
        if (ufFind(p, Q[i]) !== ufFind(p, Q[j])) continue;
        for (var a = 0; a < wf.alphabet.length; a++) {
          var x = d[Q[i] + "" + wf.alphabet[a]], y = d[Q[j] + "" + wf.alphabet[a]];
          if (x !== undefined && y !== undefined && ufFind(p, x) !== ufFind(p, y)) {
            if (ufUnion(p, x, y)) changed = true;
          }
        }
      }
    }
    return blocksOf(Q, p);
  }
  function isCongruence(wf, Q, blockOf) {             // every generator respects the partition
    var d = deltaMap(wf);
    for (var i = 0; i < Q.length; i++) for (var j = 0; j < Q.length; j++) {
      if (blockOf[Q[i]] !== blockOf[Q[j]]) continue;
      for (var a = 0; a < wf.alphabet.length; a++) {
        var x = d[Q[i] + "" + wf.alphabet[a]], y = d[Q[j] + "" + wf.alphabet[a]];
        if ((x === undefined) !== (y === undefined))
          return { ok: false, on: wf.alphabet[a], s: Q[i], t: Q[j], why: "only one of them can move" };
        if (x !== undefined && blockOf[x] !== blockOf[y])
          return { ok: false, on: wf.alphabet[a], s: Q[i], t: Q[j], why: "they move to different blocks" };
      }
    }
    return { ok: true };
  }
  function nBlocks(blockOf) { var s = {}; for (var k in blockOf) s[blockOf[k]] = 1; return Object.keys(s).length; }

  /* ---- Nerode / syntactic quotient --------------------------------------- */
  // Coarsest congruence refining the terminal signature = language equivalence
  // on states. Its quotient is the minimal automaton; M of that = syntactic monoid.
  function nerode(wf) {
    var Q = Qof(wf), d = deltaMap(wf);
    var cls = {}; Q.forEach(function (q) { cls[q] = termSig(wf, q); });
    while (true) {
      var sig = {};
      Q.forEach(function (q) {
        var succ = wf.alphabet.map(function (a) {
          var to = d[q + "" + a]; return a + ":" + (to === undefined ? "_" : cls[to]);
        }).join(",");
        sig[q] = cls[q] + "|" + succ;
      });
      // relabel
      var map = {}, nxt = {}, n = 0;
      Q.forEach(function (q) { if (map[sig[q]] === undefined) map[sig[q]] = "c" + (n++); nxt[q] = map[sig[q]]; });
      var same = Q.every(function (q) { return cls[q] === nxt[q] || true; }) &&
        canon(cls) === canon(nxt);
      cls = nxt; if (same) return cls;
    }
    function canon(c) { return Q.map(function (q) { return q + "=" + c[q]; }).join(";"); }
  }
  function quotientAutomaton(wf, blockOf) {
    var reps = {}, states = [];
    Object.keys(blockOf).forEach(function (q) {
      var b = blockOf[q];
      if (!reps[b]) { reps[b] = q; states.push({ id: b, accept: !!(wf.states.find(function (s) { return s.id === q; }) || {}).accept,
        reject: !!(wf.states.find(function (s) { return s.id === q; }) || {}).reject, role: "step" }); }
    });
    var seen = {}, trans = [], d = deltaMap(wf);
    wf.states.forEach(function (s) {
      wf.alphabet.forEach(function (a) {
        var to = d[s.id + "" + a]; if (to === undefined) return;
        var k = blockOf[s.id] + "" + a;
        if (!seen[k]) { seen[k] = 1; trans.push({ from: blockOf[s.id], on: a, to: blockOf[to] }); }
      });
    });
    return { states: states, alphabet: wf.alphabet.slice(), transitions: trans,
      initial: blockOf[wf.initial], meta: wf.meta };
  }
  function syntacticMonoid(wf) {
    var cls = nerode(wf), min = quotientAutomaton(wf, cls);
    return { classOf: cls, minimal: min, monoid: transitionMonoid(min) };
  }

  // Keep only the moves that lie on a path from the start to some ending. Steps
  // that lead nowhere do not change which histories finish.
  function trim(wf) {
    function grow(seed, a, b) {
      var S = {}, st = seed.slice(); seed.forEach(function (q) { S[q] = 1; });
      while (st.length) { var q = st.pop(); wf.transitions.forEach(function (t) { if (t[a] === q && !S[t[b]]) { S[t[b]] = 1; st.push(t[b]); } }); }
      return S;
    }
    var live = grow([wf.initial], "from", "to");
    var ends = grow(wf.states.filter(function (s) { return s.accept || s.reject; }).map(function (s) { return s.id; }), "to", "from");
    function keep(q) { return q === wf.initial || (live[q] && ends[q]); }
    return Object.assign({}, wf, {
      states: wf.states.filter(function (s) { return keep(s.id); }),
      transitions: wf.transitions.filter(function (t) { return keep(t.from) && keep(t.to) && ends[t.to]; })
    });
  }
  // Pairs of states told apart by some event sequence, by marking (independent
  // of the partition refinement in nerode()).
  function distinguishedPairs(wf, Q) {
    var d = deltaMap(wf), mark = {}, changed = true;
    function k(p, q) { return p < q ? p + "\u0002" + q : q + "\u0002" + p; }
    function to(q, a) { return d[q + "\u0001" + a]; }
    while (changed) {
      changed = false;
      for (var i = 0; i < Q.length; i++) for (var j = i + 1; j < Q.length; j++) {
        if (mark[k(Q[i], Q[j])]) continue;
        var apart = termSig(wf, Q[i]) !== termSig(wf, Q[j]);
        for (var a = 0; a < wf.alphabet.length && !apart; a++) {
          var x = to(Q[i], wf.alphabet[a]), y = to(Q[j], wf.alphabet[a]);
          apart = (x === undefined) !== (y === undefined) || (x !== undefined && x !== y && !!mark[k(x, y)]);
        }
        if (apart) { mark[k(Q[i], Q[j])] = 1; changed = true; }
      }
    }
    return function (p, q) { return !!mark[k(p, q)]; };
  }
  // A shortest event sequence that ends differently in two designs, or null.
  function distinguishingWord(a, b) {
    var A = trim(a), B = trim(b), da = deltaMap(A), db = deltaMap(B), seen = {}, queue = [[A.initial, B.initial, []]];
    var sigma = unionAlphabet(a, b);
    while (queue.length) {
      var it = queue.shift(), p = it[0], q = it[1], key = p + "\u0002" + q;
      if (seen[key]) continue; seen[key] = 1;
      var sa = p === undefined ? "N" : termSig(A, p), sb = q === undefined ? "N" : termSig(B, q);
      if (sa !== sb) return { word: it[2], first: sa, second: sb };
      if (p === undefined && q === undefined) continue;
      sigma.forEach(function (e) {
        queue.push([p === undefined ? undefined : da[p + "\u0001" + e], q === undefined ? undefined : db[q + "\u0001" + e], it[2].concat(e)]);
      });
    }
    return null;
  }
  function unionAlphabet(a, b) {
    var s = {}; [a, b].forEach(function (w) { w.alphabet.forEach(function (e) { s[e] = 1; }); w.transitions.forEach(function (t) { s[t.on] = 1; }); });
    return Object.keys(s).sort();
  }
  // The syntactic monoid over a given alphabet, with the elements that lead the
  // start to a good (A) and to a bad (R) ending.
  function syntacticOver(wf, sigma) {
    var t = Object.assign({}, trim(wf), { alphabet: sigma }), min = quotientAutomaton(t, nerode(t)), M = transitionMonoid(min);
    var ends = []; for (var m = 0; m < M.size; m++) { var q = M.apply(m, min.initial); ends.push(q === undefined ? "N" : termSig(min, q)); }
    return { M: M, ends: ends };
  }

  /* ---- letter-faithful isomorphism (for redesign) ------------------------ */
  // The isomorphism must send each event to the same event, so there is nothing to
  // search for: walk both monoids together from the identity. An isomorphism that
  // renames events would call a design with approve and reject exchanged "equal".
  function letterIso(X, Y, sigma) {
    if (X.M.size !== Y.M.size) return null;
    var h = new Array(X.M.size), queue = [X.M.id]; h[X.M.id] = Y.M.id;
    while (queue.length) {
      var e = queue.shift();
      for (var i = 0; i < sigma.length; i++) {
        var p = X.M.mul[e][X.M.gens[sigma[i]]], q = Y.M.mul[h[e]][Y.M.gens[sigma[i]]];
        if (h[p] === undefined) { h[p] = q; queue.push(p); }
        else if (h[p] !== q) return null;
      }
    }
    for (var m = 0; m < h.length; m++) if (X.ends[m] !== Y.ends[h[m]]) return null;
    return h;
  }

  /* ======================================================================
   * The Lemma kernel for monoid obligations. Rebuilds M(A) from wf and
   * re-verifies the supplied witness — certificate or counterexample.
   * ====================================================================*/
  function cert(ob) { return { ok: true, certificate: { obligation: ob, checkedBy: "lemma-monoid@1.1.0" } }; }
  function refute(ob, detail, trace) { return { ok: false, counterexample: { obligation: ob, detail: detail, trace: trace || [] } }; }

  function checkMonoid(wf, ob, w) {
    var M = transitionMonoid(wf);
    if (M.capped) return refute(ob, "transition monoid exceeded " + CAP + " elements; bounded and skipped");
    switch (ob.kind) {

      case "transition_morphism": {          // the multiplication table IS composition ⇒ η is a homomorphism
        for (var i = 0; i < M.size; i++) for (var j = 0; j < M.size; j++) {
          var comp = composeRep(M.elems[i].rep, M.elems[j].rep);
          if (M.index[keyOf(comp)] !== M.mul[i][j]) return refute(ob, "product " + i + "·" + j + " is not function composition");
        }
        var dm = deltaMap(wf);             // and right multiplication by an event IS one step of the machine
        for (var e1 = 0; e1 < M.size; e1++) for (var l1 = 0; l1 < wf.alphabet.length; l1++) for (var q1 = 0; q1 < M.Q.length; q1++) {
          var at = M.apply(e1, M.Q[q1]), step = at === undefined ? undefined : dm[at + "\u0001" + wf.alphabet[l1]];
          if (M.apply(M.mul[e1][M.gens[wf.alphabet[l1]]], M.Q[q1]) !== step) return refute(ob, "element " + e1 + " followed by " + wf.alphabet[l1] + " differs from the machine");
        }
        for (var g = 0; g < M.size; g++) if (M.mul[M.id][g] !== g || M.mul[g][M.id] !== g)
          return refute(ob, "identity law fails at " + g);
        return cert({ kind: ob.kind, size: M.size, generators: Object.keys(M.gens).length });
      }

      case "monoid_aperiodic": {             // find the loops
        var ap = aperiodicity(M);
        if (ap.aperiodic) return cert({ kind: ob.kind, aperiodic: true, size: M.size });
        // counterexample: a group element — trace its orbit on a moved state
        var rep = M.elems[ap.elem].rep, moved = -1;
        for (var x = 0; x < rep.length; x++) if (rep[x] >= 0 && rep[x] !== x) { moved = x; break; }
        var orbit = [], cur = moved;
        for (var s = 0; s < ap.period && cur >= 0; s++) { orbit.push(M.Q[cur]); cur = rep[cur]; }
        return refute(ob, "nontrivial subgroup: an element of period " + ap.period +
          " permutes states with no progress measure", orbit);
      }

      case "monoid_acyclic": {               // no non-empty word acts as a nonzero idempotent
        var word = {}, qw = [];
        wf.alphabet.forEach(function (a) { var g = M.gens[a]; if (word[g] === undefined) { word[g] = [a]; qw.push(g); } });
        while (qw.length) {
          var e2 = qw.shift(), rep2 = M.elems[e2].rep;
          if (M.mul[e2][e2] === e2 && rep2.some(function (r) { return r >= 0; })) {
            var back = M.Q[rep2.filter(function (r) { return r >= 0; })[0]];
            return refute(ob, "after " + word[e2].join(", ") + " a case is back at " + back, word[e2]);
          }
          wf.alphabet.forEach(function (a) { var p = M.mul[e2][M.gens[a]]; if (word[p] === undefined) { word[p] = word[e2].concat(a); qw.push(p); } });
        }
        return cert({ kind: ob.kind, acyclic: true, size: M.size });
      }

      case "monoid_congruence": {            // zoom out: π is M-invariant ⇒ quotient homomorphism φ
        if (!w || w.kind !== "congruence") return refute(ob, "expected a congruence witness");
        var chk = isCongruence(wf, M.Q, w.blockOf);
        if (!chk.ok) return refute(ob, "not a congruence: " + chk.s + " and " + chk.t + " share a block, but on '" + chk.on + "' " + chk.why, [chk.on]);
        // full invariance for ALL of M (⇒ φ:M↠M/π is well-defined and a homomorphism)
        for (var m = 0; m < M.size; m++) for (var qi = 0; qi < M.Q.length; qi++) for (var qj = qi + 1; qj < M.Q.length; qj++) {
          if (w.blockOf[M.Q[qi]] !== w.blockOf[M.Q[qj]]) continue;
          var iq = M.apply(m, M.Q[qi]), jq = M.apply(m, M.Q[qj]);
          if ((iq === undefined) !== (jq === undefined) || (iq !== undefined && w.blockOf[iq] !== w.blockOf[jq]))
            return refute(ob, "element " + m + " breaks invariance");
        }
        return cert({ kind: ob.kind, blocks: nBlocks(w.blockOf), quotientHom: true });
      }

      case "syntactic_quotient": {           // spot duplicates: Nerode congruence + ψ:M↠M_syn
        if (!w || w.kind !== "nerode") return refute(ob, "expected a nerode witness");
        var congr = isCongruence(wf, M.Q, w.classOf);
        if (!congr.ok) return refute(ob, "claimed Nerode classes are not a congruence");
        // it must also refine the terminal signature
        for (var qi2 = 0; qi2 < M.Q.length; qi2++) for (var qj2 = qi2 + 1; qj2 < M.Q.length; qj2++)
          if (w.classOf[M.Q[qi2]] === w.classOf[M.Q[qj2]] && termSig(wf, M.Q[qi2]) !== termSig(wf, M.Q[qj2]))
            return refute(ob, "merged states differ in accept/reject: " + M.Q[qi2] + ", " + M.Q[qj2]);
        var apart = distinguishedPairs(wf, M.Q);   // and it must be the coarsest: separate classes really differ
        for (var qi3 = 0; qi3 < M.Q.length; qi3++) for (var qj3 = qi3 + 1; qj3 < M.Q.length; qj3++)
          if (w.classOf[M.Q[qi3]] !== w.classOf[M.Q[qj3]] && !apart(M.Q[qi3], M.Q[qj3]))
            return refute(ob, "not the coarsest: " + M.Q[qi3] + " and " + M.Q[qj3] + " behave alike but are in different classes");
        return cert({ kind: ob.kind, classes: nBlocks(w.classOf), states: M.Q.length });
      }

      case "subdirect_product": {            // run in parallel: two congruences, trivial meet
        if (!w || w.kind !== "subdirect") return refute(ob, "expected a subdirect witness");
        var c1 = isCongruence(wf, M.Q, w.pi1), c2 = isCongruence(wf, M.Q, w.pi2);
        if (!c1.ok) return refute(ob, "π₁ is not a congruence");
        if (!c2.ok) return refute(ob, "π₂ is not a congruence");
        if (nBlocks(w.pi1) < 2 || nBlocks(w.pi1) >= M.Q.length) return refute(ob, "π₁ is trivial");
        if (nBlocks(w.pi2) < 2 || nBlocks(w.pi2) >= M.Q.length) return refute(ob, "π₂ is trivial");
        for (var a = 0; a < M.Q.length; a++) for (var b = a + 1; b < M.Q.length; b++)
          if (w.pi1[M.Q[a]] === w.pi1[M.Q[b]] && w.pi2[M.Q[a]] === w.pi2[M.Q[b]])
            return refute(ob, "meet is not trivial: " + M.Q[a] + " and " + M.Q[b] + " share both blocks");
        return cert({ kind: ob.kind, embeds: "M ↪ M/π₁ × M/π₂", blocks1: nBlocks(w.pi1), blocks2: nBlocks(w.pi2) });
      }

      case "monoid_iso": {                   // move the decision / redesign
        if (!w || w.kind !== "iso") return refute(ob, "expected an iso witness");
        var sigma = unionAlphabet(wf, w.b), X = syntacticOver(wf, sigma), Y = syntacticOver(w.b, sigma), h = w.h;
        if (X.M.capped || Y.M.capped) return refute(ob, "a monoid exceeded the cap");
        if (!h || h.length !== X.M.size) {
          var diff = distinguishingWord(wf, w.b);
          return diff ? refute(ob, "the designs differ after: " + (diff.word.join(", ") || "(nothing)"), diff.word)
                      : refute(ob, "no isomorphism was supplied");
        }
        if (X.M.size !== Y.M.size) return refute(ob, "sizes differ");
        var used = {};
        for (var m3 = 0; m3 < h.length; m3++) { if (h[m3] == null || used[h[m3]]) return refute(ob, "not a bijection"); used[h[m3]] = 1; }
        if (h[X.M.id] !== Y.M.id) return refute(ob, "identity not preserved");
        for (var l2 = 0; l2 < sigma.length; l2++)
          if (h[X.M.gens[sigma[l2]]] !== Y.M.gens[sigma[l2]]) return refute(ob, "event " + sigma[l2] + " is not sent to itself", [sigma[l2]]);
        for (var mm2 = 0; mm2 < h.length; mm2++) for (var nn2 = 0; nn2 < h.length; nn2++)
          if (h[X.M.mul[mm2][nn2]] !== Y.M.mul[h[mm2]][h[nn2]]) return refute(ob, "homomorphism law fails");
        for (var k2 = 0; k2 < h.length; k2++) if (X.ends[k2] !== Y.ends[h[k2]]) return refute(ob, "endings not preserved");
        return cert({ kind: ob.kind, iso: true, letterFaithful: true, size: X.M.size });
      }

      default: return refute(ob, "unknown monoid obligation");
    }
  }

  /* ======================================================================
   * analyse(wf): run the six tools, each certified by checkMonoid.
   * ====================================================================*/
  function verdictFinding(wf, tool, title, detail, ob, w) {
    var v = checkMonoid(wf, ob, w);
    return { tool: tool, title: title, detail: detail, verdict: v,
      provenance: v.ok ? "monoid-certified" : "refuted" };
  }

  function analyse(wf) {
    var out = [], M = transitionMonoid(wf);
    if (M.capped) {
      return [{ tool: "transition_monoid", title: "Monoid too large", provenance: "skipped",
        detail: "The transition monoid exceeds " + CAP + " elements; bounded and skipped.",
        verdict: { ok: false, counterexample: { detail: "state explosion" } } }];
    }
    var Q = M.Q;

    // 1. Transition morphism η : Σ* ↠ M(A)
    out.push(verdictFinding(wf, "transition_monoid",
      "Transition monoid: " + M.size + " elements on " + Q.length + " states",
      "η : Σ* → M(A) is a monoid homomorphism (the multiplication table is exactly function composition).",
      { kind: "transition_morphism" }, null));

    // 2. Zoom out — role partition as an M-congruence (quotient homomorphism)
    var ORDER = ["step", "quality", "hold", "decision", "rework", "terminal"];
    var roleBlock = {}; wf.states.forEach(function (s) { roleBlock[s.id] = "r" + Math.max(0, ORDER.indexOf(s.role)); });
    out.push(verdictFinding(wf, "zoom_out",
      "Group by role into " + nBlocks(roleBlock) + " blocks, keeping every event",
      "π (by role) must be a strong congruence; then φ : M(A) ↠ M(A/π) is a surjective monoid homomorphism.",
      { kind: "monoid_congruence" }, { kind: "congruence", blockOf: roleBlock }));

    // 3. Spot duplicates — the Nerode / syntactic quotient
    var cls = nerode(wf), dup = {};
    Object.keys(cls).forEach(function (q) { (dup[cls[q]] = dup[cls[q]] || []).push(q); });
    var dupGroups = Object.keys(dup).filter(function (c) { return dup[c].length > 1; });
    out.push(verdictFinding(wf, "spot_duplicates",
      dupGroups.length ? "Merge " + dupGroups.map(function (c) { return dup[c].length; }).join("+") + " duplicate statuses"
                       : "No duplicate statuses (already reduced)",
      "ψ : M(A) ↠ M_syn is the syntactic quotient; states in one Nerode class are behaviourally identical.",
      { kind: "syntactic_quotient" }, { kind: "nerode", classOf: cls }));

    // 4. Run in parallel — search two nontrivial congruences with trivial meet
    var congs = [], seenC = {};
    for (var i = 0; i < Q.length; i++) for (var j = i + 1; j < Q.length; j++) {
      var pc = principalCongruence(wf, Q, Q[i], Q[j]), nb = nBlocks(pc);
      if (nb < 2 || nb >= Q.length || !isCongruence(wf, Q, pc).ok) continue;
      var sig = Q.map(function (q) { return pc[q]; }).join(",");
      if (!seenC[sig]) { seenC[sig] = 1; congs.push(pc); }
    }
    var parallel = null;
    for (var p1 = 0; p1 < congs.length && !parallel; p1++)
      for (var p2 = p1 + 1; p2 < congs.length && !parallel; p2++) {
        var trivial = true;
        for (var a = 0; a < Q.length && trivial; a++) for (var b = a + 1; b < Q.length; b++)
          if (congs[p1][Q[a]] === congs[p1][Q[b]] && congs[p2][Q[a]] === congs[p2][Q[b]]) { trivial = false; break; }
        if (trivial) parallel = { pi1: congs[p1], pi2: congs[p2] };
      }
    if (parallel) out.push(verdictFinding(wf, "run_in_parallel",
      "Two views determine the step: M ↪ M/π₁ × M/π₂",
      "Two congruences with trivial meet give a subdirect embedding. This does not by itself allow work to run in parallel.",
      { kind: "subdirect_product" }, { kind: "subdirect", pi1: parallel.pi1, pi2: parallel.pi2 }));
    else out.push({ tool: "run_in_parallel", title: "No decomposition into two views", provenance: "n/a",
      detail: "No two orthogonal congruences with trivial meet; the machine is subdirectly irreducible on this axis.",
      verdict: { ok: false, counterexample: { detail: "no orthogonal congruence pair" } } });

    // 6. Find the loops — a nonzero idempotent from a non-empty word is a cycle
    out.push(verdictFinding(wf, "find_loops", "No case can return to an earlier step",
      "The workflow has a cycle exactly when some non-empty event sequence acts as a nonzero idempotent of M(A).",
      { kind: "monoid_acyclic" }, null));
    out.push(verdictFinding(wf, "counting",
      "Aperiodicity (the workflow does not count)",
      "M(A) is aperiodic iff it contains no nontrivial subgroup (Schützenberger: L is star-free). This says nothing about ordinary rework loops.",
      { kind: "monoid_aperiodic" }, null));

    return out;
  }

  // 5. Move the decision / redesign — monoid isomorphism of two designs
  function redesign(a, b) {
    var sigma = unionAlphabet(a, b), X = syntacticOver(a, sigma), Y = syntacticOver(b, sigma);
    var title, ob = { kind: "monoid_iso" }, w = { kind: "iso", b: b };
    if (X.M.capped || Y.M.capped) title = "Monoid too large to compare";
    else {
      w.h = letterIso(X, Y, sigma);
      title = w.h ? "Redesign preserves behaviour" : "Redesign changes behaviour";
    }
    var v = checkMonoid(a, ob, w);
    return { tool: "check_redesign", title: title,
      detail: "Two designs are behaviourally equal iff their syntactic monoids are isomorphic by a map that sends each event to itself and preserves the endings.",
      verdict: v, provenance: v.ok ? "monoid-certified" : "refuted" };
  }

  return {
    version: "plumbline-monoid@1.1.0",
    transitionMonoid: transitionMonoid,
    syntacticMonoid: syntacticMonoid,
    aperiodicity: function (wf) { return aperiodicity(transitionMonoid(wf)); },
    principalCongruence: principalCongruence,
    isCongruence: isCongruence,
    certify: checkMonoid,
    analyze: analyse,
    redesign: redesign
  };
})();
