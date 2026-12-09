#!/usr/bin/env node
// coupling-table.js — Martin coupling per component, read beside homes-per-resource and a
// duplication reading, with controls (#722). A plan-time tool: no hook runs it, nothing is
// refused on it, and it reads no commit history (the owner's ruling of 2026-11-02: history derives
// no coupling).
//
// WHAT IT PRINTS, per component, at file grain over the edges the guard judges (the shared
// `loadGraph`, so the corpus, the excludes and the type-only policy are the guard's):
//   Ca  distinct files OUTSIDE the component that import a file inside it
//   Ce  distinct files INSIDE the component that import a file outside it
//   I   Ce / (Ca + Ce): 0 a stable provider … 1 a pure consumer; n/a when Ca + Ce = 0
//   edges in / out   cross-component import edges
// and, beside every row, the readings without which no coupling figure is read (design §7.4a):
//   libraries   packages the component is a home of that have two or more homes; a home is a component
//               whose import of it runs (a types-only import is none, #765; from a graph alone, any may be)
//   states      module states it writes that two or more components write   (from --ownership)
//   duplicates  top-level function names it defines that another component also defines
//                                                                            (from --ownership)
//
// WHY THE READINGS SIT BESIDE THE FIGURE. Every import-graph coupling figure FALLS when a function
// is copied instead of imported: the importer's Ce drops, the provider's Ca drops, and the graph
// looks better for the very behaviour an ownership ledger exists to stop. So a coupling figure is
// never printed alone; with --previous, a fall in coupling with no fall in duplication prints as
// SUSPECT, and a fall that cannot be checked because duplication was not measured prints as
// UNREAD — neither as an improvement.
//
// CONTROLS. (1) A random DAG with the same N and E, the files keeping their components: a FLOOR,
// not a bar — it says what acyclicity alone produces. (2) The real graph with component
// membership shuffled (sizes kept): whether the design's partition separates anything the graph
// does not. A component is told apart when its real I lies outside every draw of a control; when
// no component is, the figure has stopped measuring and the table says so. (A spread of I across
// components was tried first and dropped: one-file components sit at 0 or 1 in every draw, so the
// spread was 1.00 for the real graph and the controls alike on stave.)
//
// THE GRAPH MUST BE CRUISED WITH `--metrics` ON THE COMMAND LINE. dependency-cruiser 17.4.3 does
// not honour `options.metrics: true` in its config file: the JSON comes back without
// `instability`. A graph with no instability on an in-corpus module is refused (exit 2), which is
// also how a graph cruised from a different recipe is caught.
//
// Usage:
//   node scripts/coupling-table.js --design <design.json> --graph <depcruise.json>
//        [--ownership <index.json>]   from: ownership-index.js --findings --json <index.json>
//        [--framework <pkg>]...       a package that is a framework, not a library, for this run
//                                     only: the record is the design's rows of kind framework, and
//                                     a flag the design does not record is printed as WIDENED (#758)
//        [--previous <table.json>]    an earlier --json of this tool: print the deltas
//        [--json <out.json>]          the whole table
//
// Exit: 0 table printed · 2 NOT MEASURED (an unreadable input, a design the guard cannot judge
//       against, a graph the guard would call not measured, a graph without instability fields,
//       an ownership index for another design or without --findings, a --previous that cannot
//       be compared, or a crash — never 1)

'use strict';

if (require.main === module) {
  process.on('uncaughtException', e => {
    const said = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    console.log(`coupling-table: NOT MEASURED — the tool crashed, so it gave no table: ${said.split('\n')[0]}`);
    console.error(e instanceof Error ? e.stack : said);
    process.exitCode = 2;
  });
}

const fs = require('fs');
const path = require('path');
const G = require('./structure-guard.js');
const R = require('../hooks/structure-rules.js');
const SV = require('./signature-vectors.js');
const { loadGraph, notMeasured, componentOf, touchersByPackage, homesOf, packageUses, designProblem, designId, analyserOptionProblem, countsTypeOnly } = G;

const TOOL = 'coupling-table.js';
const FLAGS = new Set(['design', 'graph', 'package', 'ownership', 'framework', 'previous', 'json']);
const REPEATABLE = new Set(['framework']);
const DRAWS = 10;
const fix2 = x => x === null ? 'n/a' : x.toFixed(2);

function readJson(file, what) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { throw new Error(`cannot read ${what} ${file}: ${e.message}`); }
}

// Martin's figures for every component, from adjacency over indices and a component per index.
function martin(adj, compOf, names) {
  const rows = new Map(names.map(n => [n, { files: 0, ca: new Set(), ce: new Set(), ein: 0, eout: 0 }]));
  for (let i = 0; i < compOf.length; i++) rows.get(compOf[i]).files++;
  for (let i = 0; i < adj.length; i++) for (const j of adj[i]) {
    const a = compOf[i], b = compOf[j];
    if (a === b) continue;
    rows.get(a).ce.add(i); rows.get(a).eout++;
    rows.get(b).ca.add(i); rows.get(b).ein++;
  }
  return new Map([...rows].map(([n, r]) => {
    const Ca = r.ca.size, Ce = r.ce.size;
    return [n, { files: r.files, Ca, Ce, I: Ca + Ce ? Ce / (Ca + Ce) : null, edgesIn: r.ein, edgesOut: r.eout }];
  }));
}

// A seeded generator, so a control is the same on every run and its figures can be diffed.
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
function shuffle(xs, rnd) {
  const a = xs.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
// Same N, same E, acyclic: a random order, every edge pointing forward in it.
function randomDag(n, e, rnd) {
  const pos = new Array(n);
  shuffle([...Array(n).keys()], rnd).forEach((v, i) => { pos[v] = i; });
  const adj = Array.from({ length: n }, () => new Set());
  const cap = n * (n - 1) / 2;
  let added = 0, tries = 0;
  while (added < Math.min(e, cap) && tries++ < e * 50 + 1000) {
    let a = Math.floor(rnd() * n), b = Math.floor(rnd() * n);
    if (a === b) continue;
    if (pos[a] > pos[b]) [a, b] = [b, a];
    if (adj[a].has(b)) continue;
    adj[a].add(b); added++;
  }
  return { adj: adj.map(s => [...s]), added };
}

// Everything the table says, computed once; printing and --json only read it.
function survey({ design, cruise, graph, ownership, frameworks }) {
  const of = componentOf(design, graph.root);
  const files = [...graph.modules].sort();
  const index = new Map(files.map((f, i) => [f, i]));
  const compOf = files.map(f => of(f) === undefined ? '(unmapped)' : of(f));
  const names = [...new Set([...Object.keys(design.components || {}), ...compOf])].sort();
  const adj = files.map(f => [...graph.adj.get(f)].map(t => index.get(t)));
  const E = graph.edges.length;
  const real = martin(adj, compOf, names);

  // Controls.
  const rnd = rng(722);
  const dagI = new Map(names.map(n => [n, []])), permI = new Map(names.map(n => [n, []]));
  let dagEdges = [];
  for (let k = 0; k < DRAWS; k++) {
    const { adj: radj, added } = randomDag(files.length, E, rnd);
    dagEdges.push(added);
    const t = martin(radj, compOf, names);
    for (const [n, r] of t) if (r.I !== null) dagI.get(n).push(r.I);
    const p = martin(adj, shuffle(compOf, rnd), names);
    for (const [n, r] of p) if (r.I !== null) permI.get(n).push(r.I);
  }
  const range = xs => { const s = xs.filter(x => x !== null).sort((a, b) => a - b); return s.length ? { min: s[0], median: s[Math.floor(s.length / 2)], max: s[s.length - 1], n: s.length } : null; };
  // Per component: does the real I lie outside every draw of the control? A component whose real
  // I a random graph also produces is not told apart by this figure.
  const outside = (n, I) => { const r = range(I.get(n)); const x = real.get(n).I; return x === null || !r ? null : (x < r.min || x > r.max); };
  const verdictOf = I => {
    const judged = names.filter(n => outside(n, I) !== null);
    const out = judged.filter(n => outside(n, I));
    return { outside: out, judged: judged.length, verdict: !judged.length ? 'NOT MEASURED' : out.length ? 'separates' : 'CONVERGES' };
  };
  const control = {
    draws: DRAWS, seed: 722,
    dag: { edges: range(dagEdges), I: Object.fromEntries([...dagI].map(([n, xs]) => [n, range(xs)])), ...verdictOf(dagI) },
    permuted: { I: Object.fromEntries([...permI].map(([n, xs]) => [n, range(xs)])), ...verdictOf(permI) },
  };

  // Homes per library: every package with two or more HOMES, frameworks apart. A home is a
  // component whose import of it runs, as the owner rule counts it (#762, #765); one that takes only
  // types is no home, and is listed apart. From a graph alone no package import says whether it
  // runs, so each "may be a home": the count is then an upper bound, and says so.
  const { byPackage, unmappedWithPackages } = touchersByPackage(graph, design);
  const libs = [...byPackage.keys()].filter(p => !frameworks.has(p)).sort();
  const homes = new Map(libs.map(p => [p, homesOf(byPackage.get(p))]));
  const multiLibs = libs.filter(p => homes.get(p).maybe.length >= 2);
  const libsOf = n => libs.filter(p => homes.get(p).maybe.includes(n));
  const uses = { runs: 0, types: 0, unknown: 0 };
  for (const p of libs) for (const k of Object.keys(uses)) for (const n of byPackage.get(p).uses[k].values()) uses[k] += n;

  // Homes per state and the duplication reading, from the ownership index when given.
  const sharedStates = ownership ? ownership.findings : null;
  const duplicates = ownership ? ownership.duplicates : null;

  // Files imported from two or more OTHER components, and whether each only forwards.
  const raw = new Map((cruise.modules || []).map(m => [m.source, m]));
  const importers = files.map(() => ({ comps: new Set(), files: new Set() }));
  for (let i = 0; i < adj.length; i++) for (const j of adj[i]) if (compOf[i] !== compOf[j]) { importers[j].comps.add(compOf[i]); importers[j].files.add(i); }
  const forwardsOnly = f => {
    const deps = ((raw.get(f) || {}).dependencies) || [];
    return deps.length > 0 && deps.every(d => (d.dependencyTypes || []).includes('export'));
  };
  const multi = files.map((f, j) => ({ file: f.slice(graph.root.length), component: compOf[j], components: [...importers[j].comps].sort(), importers: importers[j].files.size, forwardsOnly: forwardsOnly(f) }))
    .filter(r => r.components.length >= 2)
    .sort((a, b) => b.components.length - a.components.length || b.importers - a.importers || (a.file < b.file ? -1 : 1));

  const withInstability = files.filter(f => raw.has(f) && typeof raw.get(f).instability === 'number').length;
  const components = names.filter(n => real.get(n).files > 0).map(n => {
    const r = real.get(n), touched = libsOf(n);
    return {
      name: n, ...r,
      libraries: { touched: touched.length, multiHomed: touched.filter(p => homes.get(p).maybe.length >= 2) },
      states: sharedStates ? { shared: sharedStates.filter(s => (s.writers || []).includes(n)).map(s => s.state) } : null,
      duplicates: duplicates ? { names: duplicates.filter(d => Object.prototype.hasOwnProperty.call(d.definedIn || {}, n)).map(d => d.name) } : null,
    };
  }).sort((a, b) => b.files - a.files || (a.name < b.name ? -1 : 1));

  return {
    modules: files.length, edges: E, typeOnlyEdges: graph.typeOnly ? graph.typeOnly.size : 0,
    crossEdges: components.reduce((s, c) => s + c.edgesOut, 0),
    withInstability, components, control, multi,
    libraries: { packages: byPackage.size, frameworks: [...frameworks].filter(p => byPackage.has(p)).sort(), counted: libs.length, multiHomed: multiLibs.map(p => ({ package: p, touchers: Object.fromEntries([...byPackage.get(p).comps].sort()),
      homes: homes.get(p).maybe, couldntTell: homes.get(p).couldntTell, typesOnly: homes.get(p).typesOnly })),
      typesOnlyApart: libs.filter(p => homes.get(p).maybe.length < 2 && byPackage.get(p).comps.size >= 2), uses, unmappedWithPackages },
    states: sharedStates, duplicates, topLevelNames: ownership ? ownership.instrument.topLevelNames : null,
    smells: smells({ design, ownership }),
  };
}

// THE SMELLS (#722), from the ownership index's `touches` (what each file touches itself, by the
// signatures' predicate) and `exports`, the design's resource rows and its RULED jobs. Never from
// history. A file that only forwards (a passthrough) is no toucher and no member: the rules do not
// live there. Each is read as the issue defines it:
//   feature envy      a component touching a resource whose row names ANOTHER owner: per component,
//                     the rows it touches, writes / reads of state and uses of a library counted apart
//   shotgun surgery   a ruled job whose member files (SV.jobMembers, the placer's own membership) lie
//                     in components beyond its home
//   divergent change  a file that is a member of two or more ruled jobs (read per FILE: the index
//                     says which resources a file touches, not which export touches them)
//   god file          value exports referenced from another file (types apart), and ruled jobs, per
//                     file — the largest
//                     listed as a TRIGGER for a split by job and a per-pair re-count, never a target
//   surface per job   value exports referenced from another COMPONENT (types apart), per ruled job homed in the
//                     component (§7.4a rule 6: a barrel satisfies a raw surface share)
// CONTROL: the files' components shuffled (sizes kept, the same seeded draws as the coupling
// control). Envy and shotgun totals are told apart only when the real one lies BELOW every draw.
function smells({ design, ownership }) {
  const lf = ownership && ownership.ledgerFacts;
  if (!lf || !Array.isArray(lf.touches)) return { measured: false, why: ownership ? 'the ownership index has no ledgerFacts.touches (built by an ownership-index.js older than #722, or without --json) — rebuild it' : 'no --ownership' };
  const jobs = SV.jobsOf(design);
  const resources = jobs.resources;
  const files = lf.touches.filter(t => !t.passthrough);
  // feature → the owned row it stands for (rows with no owner own nothing; a door row has no feature).
  const ownerOf = new Map();
  for (const [id, row] of Object.entries(resources)) {
    if (!row || typeof row !== 'object' || !row.owner) continue;
    for (const f of SV.featuresOf(id, row)) ownerOf.set(f, { id, owner: row.owner, kind: row.kind, ruled: R.isRuled(row) });
  }
  const kindOf = f => f.startsWith('writes:') ? 'writes' : f.startsWith('reads:') ? 'reads' : 'library';
  const envyOf = compOf => {
    const by = new Map();
    files.forEach((t, i) => {
      const c = compOf[i];
      for (const f of t.direct) {
        const o = ownerOf.get(f); if (!o || o.owner === c) continue;
        if (!by.has(c)) by.set(c, { rows: new Map(), files: new Set() });
        const e = by.get(c); e.files.add(t.file);
        const k = `${o.id}|${kindOf(f)}`;
        if (!e.rows.has(k)) e.rows.set(k, { row: o.id, owner: o.owner, as: kindOf(f), ruled: o.ruled, files: new Set() });
        e.rows.get(k).files.add(t.file);
      }
    });
    return by;
  };
  const sigOf = compOf => new Map(files.map((t, i) => [t.file, { file: t.file, component: compOf[i], direct: new Set(t.direct) }]));
  const shotgunOf = compOf => jobs.ruled.map(j => {
    const { members, missingDoors } = SV.jobMembers(sigOf(compOf), j, resources);
    const beyond = {};
    for (const m of members) if (m.component !== j.home) (beyond[m.component] = beyond[m.component] || []).push(m.file);
    return { job: j.id, home: j.home, members: members.map(m => m.file).sort(), beyond, missingDoors, ...(members.length ? {} : { why: SV.memberlessWhy(j, resources) }) };
  });
  const realComp = files.map(t => t.component);
  const envy = envyOf(realComp);
  const shotgun = shotgunOf(realComp);
  const envyTotal = by => [...by.values()].reduce((s, e) => s + e.rows.size, 0);
  const shotgunTotal = sg => sg.reduce((s, j) => s + Object.keys(j.beyond).length, 0);

  const rnd = rng(722);
  const draws = { envy: [], shotgun: [] };
  for (let k = 0; k < DRAWS; k++) { const p = shuffle(realComp, rnd); draws.envy.push(envyTotal(envyOf(p))); draws.shotgun.push(shotgunTotal(shotgunOf(p))); }
  const range = xs => { const s = xs.slice().sort((a, b) => a - b); return { min: s[0], median: s[Math.floor(s.length / 2)], max: s[s.length - 1], n: s.length }; };
  const told = (x, r) => r.n ? (x < r.min ? 'told apart (below every draw)' : 'NOT told apart (a shuffled partition does as well)') : 'NOT MEASURED';

  const jobsOfFile = new Map();
  for (const j of shotgun) for (const f of j.members) { if (!jobsOfFile.has(f)) jobsOfFile.set(f, []); jobsOfFile.get(f).push(j.job); }
  // Value exports and type exports counted apart: a file of forty interfaces is a vocabulary, not a
  // god file. An index older than the typeOnly field leaves every export's kind unknown, and says so.
  const kindKnown = (lf.exports || []).every(e => typeof e.typeOnly === 'boolean');
  const exportsByFile = new Map(), typesByFile = new Map(), surface = new Map(), surfaceTypes = new Map();
  const inc = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  for (const e of lf.exports || []) {
    if (e.passthroughFile) continue;
    const isType = e.typeOnly === true;
    inc(isType ? typesByFile : exportsByFile, e.file);
    if (Object.keys(e.callers || {}).some(c => c !== e.component)) inc(isType ? surfaceTypes : surface, e.component);
  }
  const jobsHomed = new Map();
  for (const j of jobs.ruled) jobsHomed.set(j.home, (jobsHomed.get(j.home) || 0) + 1);
  const comps = [...new Set([...files.map(t => t.component), ...surface.keys()])].filter(c => c && c !== '(unmapped)').sort();
  const godRows = [...new Set([...exportsByFile.keys(), ...jobsOfFile.keys()])]
    .map(f => ({ file: f, exports: exportsByFile.get(f) || 0, types: typesByFile.get(f) || 0, jobs: (jobsOfFile.get(f) || []).slice().sort() }))
    .sort((a, b) => b.exports - a.exports || b.jobs.length - a.jobs.length || (a.file < b.file ? -1 : 1));

  return {
    measured: true,
    files: lf.touches.length, passthrough: lf.touches.length - files.length,
    ruledJobs: jobs.ruled.length, unruledJobs: jobs.unruled,
    envy: comps.filter(c => envy.has(c)).map(c => {
      const e = envy.get(c), rows = [...e.rows.values()];
      const count = as => rows.filter(r => r.as === as).length;
      return { component: c, rows: rows.length, files: e.files.size, writes: count('writes'), reads: count('reads'), library: count('library'), ruledRows: rows.filter(r => r.ruled).length,
        detail: rows.map(r => ({ row: r.row, owner: r.owner, as: r.as, ruled: r.ruled, files: [...r.files].sort() })).sort((a, b) => a.row < b.row ? -1 : a.row > b.row ? 1 : a.as < b.as ? -1 : 1) };
    }),
    envyTotal: envyTotal(envy),
    shotgun, shotgunTotal: shotgunTotal(shotgun),
    divergent: [...jobsOfFile].filter(([, js]) => js.length >= 2).map(([file, js]) => ({ file, jobs: js.slice().sort() })).sort((a, b) => b.jobs.length - a.jobs.length || (a.file < b.file ? -1 : 1)),
    god: godRows.slice(0, 10),
    exportKinds: kindKnown ? 'known' : 'UNKNOWN (an index older than the typeOnly field: types are counted as values)',
    surface: comps.map(c => ({ component: c, doors: surface.get(c) || 0, types: surfaceTypes.get(c) || 0, jobs: jobsHomed.get(c) || 0, perJob: jobsHomed.get(c) ? (surface.get(c) || 0) / jobsHomed.get(c) : null })),
    control: { draws: DRAWS, seed: 722, envy: { ...range(draws.envy), verdict: told(envyTotal(envy), range(draws.envy)) }, shotgun: { ...range(draws.shotgun), verdict: told(shotgunTotal(shotgun), range(draws.shotgun)) } },
  };
}

// The deltas against an earlier table, per component. A fall in coupling (Ce or edges out) is
// read only beside duplication: no fall in duplication → SUSPECT; duplication unmeasured on
// either side → UNREAD. A rise or no change in coupling is printed as it is.
function compare(now, before) {
  const prev = new Map((before.components || []).map(c => [c.name, c]));
  const dupOf = c => c && c.duplicates ? c.duplicates.names.length : null;
  const rows = [];
  for (const c of now.components) {
    const p = prev.get(c.name);
    if (!p) { rows.push({ name: c.name, verdict: 'NEW COMPONENT (no earlier row)' }); continue; }
    const dCe = c.Ce - p.Ce, dOut = c.edgesOut - p.edgesOut;
    const dNow = dupOf(c), dPrev = dupOf(p);
    const fell = dCe < 0 || dOut < 0;
    let verdict;
    if (!fell) verdict = dCe > 0 || dOut > 0 ? 'coupling rose' : 'coupling unchanged';
    else if (dNow === null || dPrev === null) verdict = 'UNREAD — coupling fell, but duplication was not measured on both sides, so the fall cannot be read';
    else if (dNow < dPrev) verdict = 'coupling fell and duplication fell';
    else verdict = `SUSPECT — coupling fell with no fall in duplication (${dPrev} → ${dNow} shared names); a copy instead of an import lowers coupling, so read the change before counting this as better`;
    rows.push({ name: c.name, dCa: c.Ca - p.Ca, dCe, dI: c.I !== null && p.I !== null ? c.I - p.I : null, dOut, dup: [dPrev, dNow], verdict });
  }
  for (const n of prev.keys()) if (!now.components.some(c => c.name === n)) rows.push({ name: n, verdict: 'GONE (no row now)' });
  // The whole graph, read the same way: a copy can move several components a little each.
  const dupTotal = t => Array.isArray(t.duplicates) ? t.duplicates.length : null;
  const [b, a] = [dupTotal(before), dupTotal(now)];
  const dEdges = now.crossEdges - before.crossEdges;
  const total = { crossEdges: [before.crossEdges, now.crossEdges], dup: [b, a],
    verdict: dEdges >= 0 ? (dEdges > 0 ? 'coupling rose' : 'coupling unchanged')
      : (a === null || b === null) ? 'UNREAD — cross-component edges fell, but duplication was not measured on both sides'
      : a < b ? 'coupling fell and duplication fell'
      : `SUSPECT — cross-component edges fell with no fall in duplication (${b} → ${a} shared names)` };
  return { rows, total };
}

function main(argv) {
  const out = [];
  const print = s => out.push(s);
  const flush = () => { if (out.length) console.log(out.join('\n')); };
  const stop = why => { console.log(`coupling-table: NOT MEASURED — ${why}`); return 2; };

  const args = { framework: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--') || !FLAGS.has(a.slice(2))) return stop(`unknown argument ${JSON.stringify(a)}`);
    const k = a.slice(2), v = argv[++i];
    if (v === undefined) return stop(`--${k} needs a value`);
    if (REPEATABLE.has(k)) args[k].push(v); else args[k] = v;
  }
  if (!args.design || !args.graph) return stop('usage: --design <design.json> --graph <depcruise.json cruised with --metrics> [--package <dir>] [--ownership <index.json>] [--framework <pkg>]... [--previous <table.json>] [--json <out.json>]');

  let design, cruise, ownership = null, previous = null;
  try {
    design = readJson(args.design, 'design');
    cruise = readJson(args.graph, 'graph');
    if (args.ownership) ownership = readJson(args.ownership, 'ownership index');
    if (args.previous) previous = readJson(args.previous, 'previous table');
  } catch (e) { return stop(e.message); }
  const bad = designProblem(design);
  if (bad) return stop(`the design cannot be judged against: ${bad}`);
  const option = analyserOptionProblem(cruise, design);
  if (option) return stop(option);
  const graph = loadGraph(cruise, design);
  const empty = notMeasured(graph);
  if (empty) return stop(empty);
  let usesFrom = null;
  if (args.package) {
    usesFrom = packageUses(graph, design, args.package);
    if (usesFrom.notMeasured) return stop(`--package: ${usesFrom.notMeasured}`);
  }
  const id = designId(design);

  // The recipe check: every in-corpus module carries dependency-cruiser's instability.
  const raw = new Map((cruise.modules || []).map(m => [m.source, m]));
  const missing = [...graph.modules].filter(f => !raw.has(f) || typeof raw.get(f).instability !== 'number');
  if (missing.length) {
    const opt = cruise.summary && cruise.summary.optionsUsed ? cruise.summary.optionsUsed.metrics : undefined;
    return stop(`${missing.length} of ${graph.modules.size} in-corpus modules carry no "instability" field (the graph's optionsUsed.metrics is ${JSON.stringify(opt)}; first: ${missing[0]}). ` +
      'Cruise the graph with --metrics ON THE COMMAND LINE: dependency-cruiser 17.4.3 does not honour options.metrics in the config file, and its JSON then comes back without instability');
  }
  if (ownership) {
    const oid = ownership.instrument && ownership.instrument.designId;
    if (oid !== id) return stop(`the ownership index ${args.ownership} was built under design ${oid}, this design is ${id}: homes and duplicates would be counted under another component map — rebuild it with ownership-index.js --design ${args.design} --findings --json`);
    if (!Array.isArray(ownership.findings) || !Array.isArray(ownership.duplicates))
      return stop(`the ownership index ${args.ownership} has no "duplicates" (built without --findings, or by an ownership-index.js older than #722) — rebuild it with ownership-index.js --findings --json`);
  }
  // Frameworks come from the design; a flag widens this run only, and says so (#758).
  const fws = R.frameworksOf(design, args.framework);
  const wide = fws.filter(f => f.source === 'command line').map(f => f.pkg);
  const frameworks = new Set(fws.map(f => f.pkg));

  const t = survey({ design, cruise, graph, ownership, frameworks });
  t.usesFrom = usesFrom;
  let deltas = null;
  if (previous) {
    const pi = previous.instrument || {};
    if (!Array.isArray(previous.components)) return stop(`--previous ${args.previous} is not a table this tool wrote (no "components")`);
    if (pi.typeOnlyImports !== graph.typeOnlyImports) return stop(`--previous counted type-only imports as "${pi.typeOnlyImports}", this run as "${graph.typeOnlyImports}": the edge sets differ by policy, so no delta between them is a change in the code`);
    if (pi.root !== graph.root) return stop(`--previous read root "${pi.root}", this run "${graph.root}": not the same corpus`);
    const usesNow = usesFrom ? 'package' : 'graph', usesThen = (pi.packageUses && pi.packageUses.from) || 'graph';
    if (usesNow !== usesThen) return stop(`--previous read package uses from the ${usesThen}, this run from the ${usesNow}: library homes are counted differently, so no delta between them is a change in the code`);
    const fwThen = Array.isArray(pi.frameworks) ? [...pi.frameworks].sort().join(', ') : null, fwNow = [...frameworks].sort().join(', ');
    if (fwThen !== null && fwThen !== fwNow) return stop(`--previous set apart the frameworks [${fwThen || 'none'}], this run [${fwNow || 'none'}]: library homes are counted over different packages, so no delta between them is a change in the code — record the frameworks in the design and rerun both`);
    deltas = compare(t, previous);
    if (typeof previous.crossEdges !== 'number') return stop(`--previous ${args.previous} has no "crossEdges": written by an older coupling-table.js — rerun it`);
  }

  const date = new Date().toISOString().slice(0, 10);   // UTC
  let graphTime = '?';
  try { graphTime = fs.statSync(args.graph).mtime.toISOString().slice(0, 16) + 'Z'; } catch { /* already read */ }
  const instrument = {
    tool: TOOL, date, graph: path.resolve(args.graph), graphFileTime: graphTime, design: path.resolve(args.design), designId: id,
    root: graph.root, typeOnlyImports: graph.typeOnlyImports, modules: t.modules, edges: t.edges, typeOnlyEdges: t.typeOnlyEdges,
    ownership: args.ownership ? path.resolve(args.ownership) : null, frameworks: [...frameworks].sort(), frameworkSources: fws, widenedBy: wide,
    // Where each package import's use came from (#765): a graph alone says nothing either way.
    packageUses: usesFrom ? { from: 'package', ref: usesFrom.at ? usesFrom.at.ref : null, sha: usesFrom.at ? usesFrom.at.sha : null, read: usesFrom.read, missing: usesFrom.missing } : { from: 'graph' },
  };

  print('INSTRUMENT');
  print(`  tool      ${TOOL} · run ${date} (UTC) · reads no commit history`);
  print(`  graph     ${instrument.graph} (file written ${graphTime}) · instability on ${t.withInstability} of ${t.modules} in-corpus modules`);
  print(`  design    ${instrument.design} — id ${id}`);
  print(`  corpus    ${t.modules} modules under root '${graph.root}' (the guard's loadGraph: its excludes, its type-only policy) · ${t.edges} internal edges` +
    ` · type-only imports ${countsTypeOnly(design) ? `COUNTED (${t.typeOnlyEdges} edges are types only)` : 'NOT COUNTED (the design does not set "typeOnlyImports": "count")'}`);
  print(`  ownership ${ownership ? `${instrument.ownership} (TypeScript ${ownership.instrument.typescript}; states and duplication read from it)` : 'NOT GIVEN — state homes and duplication are NOT MEASURED; pass --ownership <index.json> from ownership-index.js --findings --json'}`);
  print(`  framework ${fws.length ? fws.map(R.frameworkLabel).join(', ') : 'none in the design'} — excluded from library homes`);
  if (wide.length) print(`  ⚠ WIDENED by --framework: ${wide.join(', ')} — the design does not record ${wide.length === 1 ? 'it' : 'them'} as a framework, so this table cannot be reproduced from the design alone; record ${wide.length === 1 ? 'it' : 'each'} as kind "framework" in the design, or drop the flag`);

  print('');
  print('COUPLING PER COMPONENT — file grain. Ca: distinct files outside that import a file inside · Ce: distinct files inside that import outside · ' +
    'I = Ce/(Ca+Ce), 0 stable … 1 unstable, n/a when Ca+Ce = 0 · in/out: cross-component edges');
  print('  beside each row, the readings no coupling figure is read without: libs = packages it imports that ≥2 components import (of all it imports) · ' +
    'states = module states it writes that ≥2 components write · dup = top-level function names it defines that another component defines');
  for (const c of t.components) {
    const st = c.states ? String(c.states.shared.length) : 'NOT MEASURED';
    const du = c.duplicates ? String(c.duplicates.names.length) : 'NOT MEASURED';
    print(`  ${c.name.padEnd(12)} files ${String(c.files).padStart(4)}  Ca ${String(c.Ca).padStart(3)}  Ce ${String(c.Ce).padStart(3)}  I ${fix2(c.I).padStart(4)}` +
      `  in ${String(c.edgesIn).padStart(3)} out ${String(c.edgesOut).padStart(3)}  │ libs ${c.libraries.multiHomed.length} of ${c.libraries.touched}` +
      `  states ${st}  dup ${du}${c.libraries.multiHomed.length ? `  (${c.libraries.multiHomed.join(', ')})` : ''}`);
  }
  const defined = t.components.filter(c => c.I !== null).length;
  print(`  population: ${t.components.length} components with files · I defined for ${defined}, n/a for ${t.components.length - defined} · ${t.crossEdges} cross-component edges of ${t.edges}`);
  print(ownership ? '  read: coupling, homes and duplication all measured on this run'
    : '  read: PARTIAL — library homes measured; state homes and duplication NOT MEASURED, so a fall in any coupling figure here cannot be read');

  print('');
  print(`CONTROLS — ${DRAWS} draws each, seed 722, the same N (${t.modules}) and E (${t.edges}); a component is told apart when its real I lies outside every draw`);
  const rng3 = r => r ? `${fix2(r.min)}–${fix2(r.max)} (median ${fix2(r.median)})` : 'n/a';
  const said = c => `${c.outside.length} of ${c.judged} components with I outside the range — ${c.verdict}${c.outside.length ? ': ' + c.outside.join(', ') : ''}`;
  print(`  random DAG           edges placed ${t.control.dag.edges.min}–${t.control.dag.edges.max} of ${t.edges}, files keep their components · ${said(t.control.dag)}`);
  print('                       a FLOOR, not a bar: what acyclicity and the component sizes alone produce');
  print(`  membership shuffled  the real graph, files dealt to components at random (sizes kept) · ${said(t.control.permuted)}`);
  if ([t.control.dag.verdict, t.control.permuted.verdict].includes('CONVERGES'))
    print('  ⚠ no component\'s I lies outside a control\'s range: the figure has stopped measuring this partition — do not read the I column');
  print('  per component, I on the controls (DAG | shuffled), * = real I outside that control\'s range:');
  for (const c of t.components) {
    const mark = ctl => ctl.outside.includes(c.name) ? '*' : ' ';
    print(`    ${c.name.padEnd(12)} real ${fix2(c.I).padStart(4)} | DAG ${rng3(t.control.dag.I[c.name])}${mark(t.control.dag)} | shuffled ${rng3(t.control.permuted.I[c.name])}${mark(t.control.permuted)}`);
  }

  print('');
  const lu = t.libraries.uses || { runs: 0, types: 0, unknown: 0 };
  print(`HOMES PER LIBRARY — packages with two or more homes${lu.unknown ? ' (AT MOST: some imports could not be told)' : ''}: ${t.libraries.multiHomed.length} of ${t.libraries.counted} non-framework packages` +
    ` (${t.libraries.packages} packages imported in all; ${t.libraries.frameworks.length} framework${t.libraries.frameworks.length === 1 ? '' : 's'} set apart${t.libraries.frameworks.length ? ': ' + t.libraries.frameworks.join(', ') : ''})`);
  print(`  a home is a component whose import runs; package imports: ${lu.runs + lu.types + lu.unknown} = ${lu.runs} run + ${lu.types} types only (no home) + ${lu.unknown} couldn't tell` +
    (t.usesFrom ? ` — uses read from the project's TypeScript${t.usesFrom.at ? ` at ${t.usesFrom.at.ref} ${t.usesFrom.at.sha.slice(0, 8)}` : ' (on disk)'}, ${t.usesFrom.read} modules; ${t.usesFrom.missing} of the graph's modules not in it`
      : lu.unknown ? " — a graph alone does not say whether a package import runs, so each may be a home: COULDN'T TELL the home count; give --package <dir>" : ''));
  const mark = (r, c) => (r.typesOnly || []).includes(c) ? '(types)' : (r.couldntTell || []).includes(c) ? '(?)' : '';
  for (const r of t.libraries.multiHomed) print(`    ${r.package.padEnd(28)} ${Object.entries(r.touchers).map(([c, n]) => `${c}:${n}${mark(r, c)}`).join(' ')}`);
  const apart = t.libraries.typesOnlyApart || [];
  print(`  imported from two or more components only by counting types-only importers (no second home): ${apart.length}${apart.length ? ` — ${apart.join(', ')}` : ''}`);
  if (t.libraries.unmappedWithPackages) print(`  ${t.libraries.unmappedWithPackages} module(s) importing packages belong to no component and are not counted`);
  if (t.states) {
    print(`HOMES PER STATE — module states written from two or more components: ${t.states.length} (ownership index)`);
    for (const s of t.states) print(`    ${s.state} (${s.owner}) — written by ${s.writers.join(', ')}${s.escapes ? ` · escapes at ${s.escapes}` : ''}`);
  } else print('HOMES PER STATE — NOT MEASURED (no --ownership)');
  if (t.duplicates) {
    print(`DUPLICATION — top-level function names defined in two or more components: ${t.duplicates.length} of ${t.topLevelNames} top-level names` +
      ' (a NAME match: a renamed copy is invisible; unrelated functions sharing a name are counted)');
    for (const d of t.duplicates) print(`    ${d.name.padEnd(24)} ${Object.entries(d.definedIn).map(([c, s]) => `${c}:${s.length}`).join(' ')}`);
  } else print('DUPLICATION — NOT MEASURED (no --ownership)');

  print('');
  print(`FILES IMPORTED FROM TWO OR MORE OTHER COMPONENTS: ${t.multi.length} of ${t.modules} files (importing components · importing files)`);
  print('  "forwards only" = every import record of the file is a re-export: a door that only forwards is a passthrough and is not ownership (the rules do not live there)');
  for (const r of t.multi) print(`    ${r.file.padEnd(48)} [${r.component}]  comps ${r.components.length}  files ${String(r.importers).padStart(3)}  ← ${r.components.join(',')}${r.forwardsOnly ? '  · forwards only' : ''}`);
  print(`  of which forwards only: ${t.multi.filter(r => r.forwardsOnly).length}`);

  print('');
  const sm = t.smells;
  if (!sm.measured) {
    print(`SMELLS — NOT MEASURED: ${sm.why}.`);
    print('  feature envy · shotgun surgery · divergent change · god file · surface per owned job are read from the ownership index (ownership-index.js --json, ledgerFacts.touches)');
  } else {
    print(`SMELLS — from the ownership index's touches (${sm.files} files, ${sm.passthrough} that only forward left out) and the design's ${sm.ruledJobs} ruled jobs` +
      `${sm.unruledJobs.length ? ` (${sm.unruledJobs.length} unruled, not read: ${sm.unruledJobs.join(', ')})` : ''}; never from history`);
    print(`  control: components shuffled over the files, sizes kept, ${sm.control.draws} draws, seed ${sm.control.seed}`);
    print('');
    print(`  FEATURE ENVY — a component touching a resource whose row names another owner: ${sm.envyTotal} (component, row, as) readings in ${sm.envy.length} components`);
    print(`    control: ${sm.control.envy.min}…${sm.control.envy.max} (median ${sm.control.envy.median}) · ${sm.control.envy.verdict}`);
    for (const e of sm.envy) {
      print(`    ${e.component.padEnd(12)} rows ${String(e.rows).padStart(3)} (writes ${e.writes} · reads ${e.reads} · library ${e.library}; ${e.ruledRows} on ruled rows) in ${e.files} files`);
      for (const d of e.detail) print(`      ${d.as.padEnd(7)} ${d.row} (owner ${d.owner}${d.ruled ? ', ruled' : ', proposed'}) ← ${d.files.join(', ')}`);
    }
    if (!sm.envy.length) print('    none: no component touches a resource another owns');
    print('');
    print(`  SHOTGUN SURGERY — ruled jobs whose member files lie beyond their home: ${sm.shotgun.filter(j => Object.keys(j.beyond).length).length} of ${sm.shotgun.length} jobs, ${sm.shotgunTotal} (job, component) pairs`);
    print(`    control: ${sm.control.shotgun.min}…${sm.control.shotgun.max} (median ${sm.control.shotgun.median}) pairs · ${sm.control.shotgun.verdict}`);
    for (const j of sm.shotgun) {
      const b = Object.entries(j.beyond).sort((x, y) => x[0] < y[0] ? -1 : 1);
      print(`    ${j.job.padEnd(28)} home ${j.home.padEnd(10)} members ${String(j.members.length).padStart(3)} · beyond: ${b.length ? b.map(([c, fs]) => `${c} ${fs.length}`).join(', ') : 'none'}` +
        `${j.missingDoors.length ? ` · door file not in the corpus: ${j.missingDoors.join(', ')}` : ''}${j.members.length ? '' : ` · NO MEMBER FILE (${j.why})`}`);
    }
    print('');
    print(`  DIVERGENT CHANGE — files that are members of two or more ruled jobs: ${sm.divergent.length} (per file: the index names the resources a file touches, not which export touches them)`);
    for (const d of sm.divergent) print(`    ${d.file.padEnd(48)} ${d.jobs.length} jobs: ${d.jobs.join(', ')}`);
    print('');
    print('  GOD FILE — the 10 files with the most VALUE exports referenced from another file (types counted apart), with their ruled jobs. A TRIGGER for a split by job followed by a per-pair re-count, never a target');
    if (sm.exportKinds !== 'known') print(`    export kinds: ${sm.exportKinds}`);
    for (const g of sm.god) print(`    ${g.file.padEnd(48)} exports ${String(g.exports).padStart(3)} (+${g.types} types) · jobs ${g.jobs.length}${g.jobs.length >= 2 ? ' · two or more jobs: split by job, then re-count per pair' : ''}`);
    print('');
    print('  SURFACE PER OWNED JOB — value exports referenced from another component ÷ ruled jobs homed here (types counted apart; a barrel satisfies a raw surface share, so the raw share is not printed)');
    for (const s of sm.surface) print(`    ${s.component.padEnd(12)} exports used outside ${String(s.doors).padStart(3)} (+${s.types} types) · jobs ${s.jobs} · ${s.perJob === null ? 'no owned job — not read' : `${s.perJob.toFixed(1)} per job`}`);
  }
  print('  cognitive complexity per function: NOT MEASURED (not built); when built, a reading, never a ratchet (a ratchet rewards fragmenting functions)');

  if (deltas) {
    print('');
    print(`AGAINST --previous ${path.resolve(args.previous)} (design ${previous.instrument.designId}, run ${previous.instrument.date}) → design ${id}`);
    for (const d of deltas.rows) {
      if (d.dCe === undefined) { print(`    ${d.name.padEnd(12)} ${d.verdict}`); continue; }
      const sg = x => (x > 0 ? '+' : '') + x;
      print(`    ${d.name.padEnd(12)} ΔCa ${sg(d.dCa)} ΔCe ${sg(d.dCe)} ΔI ${d.dI === null ? 'n/a' : (d.dI >= 0 ? '+' : '') + d.dI.toFixed(2)} Δout ${sg(d.dOut)} · dup ${d.dup[0] === null ? '?' : d.dup[0]} → ${d.dup[1] === null ? '?' : d.dup[1]} · ${d.verdict}`);
    }
    const sus = deltas.rows.filter(d => /^SUSPECT/.test(d.verdict)).length, unread = deltas.rows.filter(d => /^UNREAD/.test(d.verdict)).length;
    print(`  ${sus} suspect · ${unread} unread · of ${deltas.rows.length} components compared`);
    const q = x => x === null ? '?' : x;
    print(`  whole graph: cross-component edges ${deltas.total.crossEdges[0]} → ${deltas.total.crossEdges[1]} · duplicated names ${q(deltas.total.dup[0])} → ${q(deltas.total.dup[1])} · ${deltas.total.verdict}`);
  }

  print('');
  print('NOTES');
  print('  · Every figure above is read from one import graph. Coupling, the multi-component-import list, the surface and the hub counts share their inputs,');
  print('    so their agreement is ONE observation, not several.');
  print('  · Abstractness and distance from the main sequence are not computed: they need interface-vs-concrete counts from the source.');
  print('  · No figure here is derived from commit history.');

  if (args.json) {
    fs.writeFileSync(args.json, JSON.stringify({ instrument, ...t, deltas }, null, 1) + '\n');
    print(`  table written: ${path.resolve(args.json)}`);
  }
  flush();
  return 0;
}

module.exports = { martin, randomDag, survey, compare, main };
if (require.main === module) process.exitCode = main(process.argv.slice(2));
