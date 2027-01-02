#!/usr/bin/env node
// Test: the structure guard refuses a NEW eroding edge, stands aside for a grandfathered
// one, and refuses to call an empty measurement clean (issue #442).
//
// WHAT IS BEING PINNED. `scripts/structure-guard.js` reads dependency-cruiser's JSON and an
// authored design, and answers two questions per edge — is it an edge between components the
// design does not declare (a divergence, #554), is it on a cycle (the implied rule was removed,
// #542) — then subtracts a stored baseline so only new violations are refused.
//
// WHY THE GRAPHS ARE BUILT HERE AND NOT CRUISED. anvi ships no dependencies, and the rules
// are functions of a graph, not of source text. But a builder can drift from the shape the
// analyser actually emits, and then every case passes against a format nothing produces.
// So one fixture below is REAL dependency-cruiser 17.4.3 output (TypeScript 5.9.3, a
// two-file project), and the builder's dependency record is checked key-for-key against it.
//
// EACH RULE HAS A GRAPH OF ITS OWN. A fixture that violated two rules at once could not say
// which one fired, and deleting either rule would leave it red for the other reason. Every
// case asserting that something was NOT flagged also asserts that the thing was examined.

'use strict';
require('./meter-sandbox');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

let pass = 0, fail = 0;
const ok = (cond, msg) => cond ? (pass++, console.log(`  ✓ ${msg}`)) : (fail++, console.log(`  ✗ ${msg}`));

const ROOT = path.join(__dirname, '..');
const GUARD = path.join(ROOT, 'scripts', 'structure-guard.js');
const G = require(GUARD);
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'anvi-structure-'));

// Real output, trimmed only of the summary block this guard does not read.
const REAL = {
  modules: [
    { source: 'src/a.ts', dependencies: [{
        module: './b', moduleSystem: 'es6', dynamic: false, exoticallyRequired: false,
        dependencyTypes: ['local', 'import'], resolved: 'src/b.ts', coreModule: false,
        followable: true, couldNotResolve: false, matchesDoNotFollow: false, circular: false, valid: true }],
      dependents: [], orphan: false, valid: true },
    { source: 'src/b.ts', dependencies: [], dependents: ['src/a.ts'], orphan: false, valid: true },
  ],
};

// { 'src/x.ts': ['src/y.ts', ...] } -> the analyser's shape. `circular` lists edge keys the
// analyser would have flagged; `unresolved` adds relative imports that failed to resolve;
// `exports` lists edge keys written as re-exports (`export … from`) rather than imports.
function cruise(spec, { circular = [], unresolved = {}, exports = [], types = {}, options } = {}) {
  const dependents = {};
  for (const [s, ds] of Object.entries(spec)) for (const d of ds) (dependents[d] = dependents[d] || []).push(s);
  const rec = (s, d, bad) => ({
    module: bad ? './missing' : './' + path.basename(d, '.ts'), moduleSystem: 'es6', dynamic: false,
    exoticallyRequired: false,
    dependencyTypes: bad ? ['local', 'import', 'unknown'] : types[`${s} -> ${d}`] ||
      (exports.includes(`${s} -> ${d}`) ? ['local', 'export'] : ['local', 'import']),
    resolved: bad ? './missing' : d, coreModule: false, followable: !bad, couldNotResolve: !!bad,
    matchesDoNotFollow: false, circular: circular.includes(`${s} -> ${d}`), valid: true,
  });
  return {
    modules: Object.entries(spec).map(([s, ds]) => ({
      source: s,
      dependencies: [...ds.map(d => rec(s, d, false)), ...Array.from({ length: unresolved[s] || 0 }, () => rec(s, 'x', true))],
      dependents: dependents[s] || [], orphan: false, valid: true,
    })),
    ...(options ? { summary: { optionsUsed: options } } : {}),
  };
}
// A component graph: { name: { dirs, files } } and the allowed [from, to] edges between them.
const design = (components, allowed = [], extra = {}) => ({ root: 'src', components, allowed, ...extra });
// The two-component design most cases use: mid may import low, low may not import mid.
const LOWMID = () => design({ low: { dirs: ['low'] }, mid: { dirs: ['mid'] } }, [['mid', 'low']]);
const keys = r => r.found.map(f => f.key);

console.log('\nTHE SHAPE — the builder matches what the analyser actually emits:');
{
  const g = G.loadGraph(REAL, design({ all: { dirs: [], files: ['a.ts', 'b.ts'] } }));
  ok(g.modules.size === 2 && g.edges.length === 1,
     `real dependency-cruiser output loads as 2 modules and 1 edge (got ${g.modules.size} / ${g.edges.length})`);
  const built = cruise({ 'src/a.ts': ['src/b.ts'], 'src/b.ts': [] }).modules[0].dependencies[0];
  const want = Object.keys(REAL.modules[0].dependencies[0]).sort().join(',');
  ok(Object.keys(built).sort().join(',') === want, 'the builder emits exactly the dependency fields the real output carries');
}

console.log('\nNOT MEASURED — an empty reading is refused, never reported clean:');
{
  const d = design({ x: { dirs: ['x'] } });
  ok(/0 modules/.test(G.notMeasured(G.loadGraph({ modules: [] }, d)) || ''),
     'a graph with no modules under the root is not measured (the TypeScript-7 clean zero)');
  ok(/0 internal edges/.test(G.notMeasured(G.loadGraph(cruise({ 'src/x/a.ts': [], 'src/x/b.ts': [] }), d)) || ''),
     'several modules and no edges between them is not measured');
  ok(/relative imports did not resolve/.test(G.notMeasured(G.loadGraph(
       cruise({ 'src/x/a.ts': ['src/x/b.ts'], 'src/x/b.ts': [] }, { unresolved: { 'src/x/a.ts': 1, 'src/x/b.ts': 1 } }), d)) || ''),
     'a graph whose relative imports mostly failed to resolve is not measured');
  ok(G.notMeasured(G.loadGraph(cruise({ 'src/x/a.ts': ['src/x/b.ts'], 'src/x/b.ts': [] }), d)) === null,
     'and a small, fully resolved graph IS measured — the refusal is not unconditional');
  const g = G.loadGraph(cruise({ 'src/x/a.ts': ['src/x/b.ts'], 'src/x/b.test.ts': ['src/x/a.ts'], 'src/x/b.ts': [] }),
                        design({ x: { dirs: ['x'] } }, [], { excludes: ['.test.'] }));
  ok(g.modules.size === 2 && !g.modules.has('src/x/b.test.ts'), 'an excluded file is not part of the corpus');
}

console.log('\nDIVERGENCE — an edge between two components must be one the design declares (#554):');
{
  // mid may import low; top may import mid. low/special.ts is claimed by mid by file entry, and
  // low/up by top by its longer directory.
  const d = design({
    low: { dirs: ['low'] },
    mid: { dirs: ['mid'], files: ['low/special.ts'] },
    top: { dirs: ['top', 'low/up'] },
  }, [['mid', 'low'], ['top', 'mid']]);
  const g = G.loadGraph(cruise({
    'src/low/a.ts': ['src/mid/m.ts', 'src/low/special.ts'],   // undeclared low→mid · undeclared by file entry
    'src/mid/m.ts': ['src/mid/n.ts', 'src/low/up/x.ts'],      // within a component · undeclared by longest dir
    'src/mid/n.ts': [],
    'src/top/t.ts': ['src/mid/n.ts', 'src/low/b.ts'],         // declared top→mid · top→low NOT declared
    'src/low/b.ts': [],
    'src/low/special.ts': [],
    'src/low/up/x.ts': [],
  }), d);
  const r = G.divergences(g, d);
  const k = keys(r);
  ok(k.includes('src/low/a.ts -> src/mid/m.ts'), 'an edge between two components that the design does not declare is a divergence');
  ok(k.includes('src/low/a.ts -> src/low/special.ts'), 'a file entry beats its directory — a file claimed by another component is judged as that component');
  ok(k.includes('src/mid/m.ts -> src/low/up/x.ts'), 'the longest matching directory wins — a subdirectory claimed by another component is judged as it');
  ok(r.examined === 5 && !k.includes('src/top/t.ts -> src/mid/n.ts'),
     `a declared edge is a convergence, not a divergence (of ${r.examined} cross-component edges examined)`);
  ok(!k.includes('src/mid/m.ts -> src/mid/n.ts') && r.examined === 5, 'an import within one component is never examined');
  // THE CASE A LAYER ORDER GOT WRONG: top sits above low, so layers allowed it. The graph does not
  // declare it, so it is a question — this is what makes siblings and skips visible.
  ok(k.includes('src/top/t.ts -> src/low/b.ts'), 'a transitive-looking skip (top→low when only top→mid→low is declared) is a divergence');
  ok(k.length === 4, `exactly the four undeclared edges are divergences (got ${k.length})`);
  const f = r.found.find(x => x.key === 'src/low/a.ts -> src/mid/m.ts');
  ok(f && f.pair === 'low -> mid' && /low imports mid, which the design does not declare/.test(f.detail),
     'each divergence names its component pair, in the words the refusal prints');
  ok(r.absences.join() === 'mid -> low', `the declared mid→low that no edge here uses is the one absence (got ${r.absences.join()})`);

  const u = G.divergences(G.loadGraph(cruise({ 'src/low/a.ts': ['src/elsewhere/z.ts'], 'src/elsewhere/z.ts': [] }), d), d);
  ok(u.unmapped.join() === 'src/elsewhere/z.ts' && u.examined === 0 && u.found.length === 0,
     'a module in no component is LISTED as unmapped, and its edges are not examined');

  // ABSENCE: declared, used by nothing. Reported, never refused.
  const a = G.divergences(G.loadGraph(cruise({ 'src/mid/m.ts': ['src/low/b.ts'], 'src/low/b.ts': [], 'src/top/t.ts': [] }), d), d);
  ok(a.absences.join() === 'top -> mid' && a.found.length === 0, `a declared edge no import uses is an absence (got ${a.absences.join()})`);

  // BY PAIR: the design's evidence, largest first.
  const p = G.byPair([{ pair: 'a -> b' }, { pair: 'c -> d' }, { pair: 'c -> d' }, { pair: 'c -> d' }]);
  ok(p.map(x => `${x.pair}=${x.count}`).join() === 'c -> d=3,a -> b=1', 'divergences are grouped by component pair, largest first');
  ok(G.allowedFrom(d, 'top').join() === 'mid' && G.allowedFrom(d, 'low').join() === '', 'what a component may import is read off the declared edges');
}

console.log('\nTHE DESIGN ITSELF — one that cannot be judged against is NOT MEASURED, and says why:');
{
  const ok_ = design({ a: { dirs: ['a'] }, b: { dirs: ['b'] } }, [['a', 'b']]);
  ok(G.designProblem(ok_) === null, 'a well-formed acyclic component graph can be judged against');
  ok(G.designProblem(design({ a: { dirs: ['a'] } })) === null, 'and so can one with no edges at all — an empty "allowed" is a real design');
  const cases = [
    ['the retired layer format', { root: 'src', layers: [{ n: 0, dirs: ['x'] }] }, /retired layer format/],
    ['no components', { root: 'src', components: {}, allowed: [] }, /no components/],
    ['no "allowed" list', { root: 'src', components: { a: { dirs: ['a'] } } }, /no "allowed" list/],
    ['an edge naming a missing component', design({ a: { dirs: ['a'] } }, [['a', 'ghost']]), /"ghost", which is not a component/],
    ['a self-edge', design({ a: { dirs: ['a'] } }, [['a', 'a']]), /depending on itself/],
    ['an edge that is not a pair', design({ a: { dirs: ['a'] } }, ['a -> a']), /must be \[from, to\]/],
    ['a dir claimed by two components', design({ a: { dirs: ['x'] }, b: { dirs: ['x/'] } }), /dir x is mapped to both "a" and "b"/],
    ['a file claimed by two components', design({ a: { dirs: [], files: ['f.ts'] }, b: { dirs: [], files: ['f.ts'] } }), /file f\.ts is mapped to both/],
    ['a declared cycle', design({ a: { dirs: ['a'] }, b: { dirs: ['b'] }, c: { dirs: ['c'] } }, [['a', 'b'], ['b', 'c'], ['c', 'a']]),
      /form a cycle \(a -> b, b -> c, c -> a\).*invert.*extract.*merge/],
  ];
  for (const [what, d, re] of cases) ok(re.test(G.designProblem(d) || ''), `refused: ${what} (${G.designProblem(d)})`);
  // A root is joined to package-relative paths as a plain prefix, so "." dropped every edge under a
  // reason that blamed the parser (#844). Refused by name; the roots every reader already handles pass.
  for (const root of ['.', './', './src', '../src', '/abs/src', 'src/../lib', 7])
    ok(/"root" is .*leave "root" out/.test(G.designProblem({ ...ok_, root }) || ''), `refused: root ${JSON.stringify(root)}`);
  for (const root of ['src', 'src/', 'packages/editor/src', '', undefined])
    ok(G.designProblem({ ...ok_, root }) === null, `accepted: root ${JSON.stringify(root)}`);
}

console.log('\nNO ROOT — the analyser\'s corpus leaves out what the package graph leaves out (#844):');
{
  // Under root "src" a package module or an unresolved name never starts with "src/"; with no root
  // both counted as modules, and the agreement check disagreed on them alone.
  const raw = cruise({ 'a.ts': ['b.ts'], 'b.ts': [] });
  raw.modules[0].dependencies.push(
    { module: 'hono', resolved: 'node_modules/hono/dist/index.js', coreModule: false, couldNotResolve: false,
      dependencyTypes: ['npm'], followable: false, exoticallyRequired: false, dynamic: false, circular: false, valid: true },
    { module: 'hono/bun', resolved: 'hono/bun', coreModule: false, couldNotResolve: true,
      dependencyTypes: ['unknown'], followable: false, exoticallyRequired: false, dynamic: false, circular: false, valid: true });
  raw.modules.push({ source: 'node_modules/hono/dist/index.js', dependencies: [], dependents: ['a.ts'], orphan: false, valid: true },
                   { source: 'hono/bun', couldNotResolve: true, dependencies: [], dependents: ['a.ts'], orphan: false, valid: true });
  const rootless = { components: { all: { dirs: [], files: ['a.ts', 'b.ts'] } }, allowed: [] };
  const g = G.loadGraph(raw, rootless);
  ok(g.modules.size === 2 && g.modules.has('a.ts') && g.modules.has('b.ts'),
     `a rootless design's corpus is its own files only (got ${[...g.modules].join(', ')})`);
  ok(g.edges.length === 1, `its one internal edge stays (got ${g.edges.length})`);
  ok([...(g.externals.get('a.ts') || [])].sort().join(',') === 'hono',
     `and the packages it imports are still recorded, as packages (got ${[...(g.externals.get('a.ts') || [])].join(',')})`);
}

console.log('\nNO IMPLIED RULE — a direct import of something also reachable another way is not refused (#542):');
{
  // The diamond the removed rule refused: a uses c directly, and also reaches it through b. b does
  // not hand c's exports to a, so a's import is real use — and must pass.
  const d = design({ a: { files: ['x/a.ts'] }, b: { files: ['x/b.ts'] }, c: { files: ['x/c.ts'] } }, [['a', 'b'], ['a', 'c'], ['b', 'c']]);
  const g = G.loadGraph(cruise({ 'src/x/a.ts': ['src/x/b.ts', 'src/x/c.ts'], 'src/x/b.ts': ['src/x/c.ts'], 'src/x/c.ts': [] }), d);
  const j = G.judge(g, d);
  // The owner rule joined in #710, entrance in #695, door and reads in #696; a design with no ledger
  // and no entrance gives them nothing to find.
  const ALL = 'divergence,cycle,owner,entrance,door,reads';
  ok(Object.keys(j).join() === ALL && G.RULES.join() === ALL, `the rules are divergence, cycle, owner, entrance, door and reads (${Object.keys(j).join()})`);
  ok(['entrance', 'door', 'reads'].every(r => j[r].found.length === 0 && j[r].examined === 0 && !j[r].notMeasured),
     'a design with no entrance and no door or fields rows: those rules examine nothing, find nothing, and are not "not measured"');
  ok(j.owner.found.length === 0 && j.owner.examined === 0, 'a design with no ledger: the owner rule examines nothing and finds nothing');
  ok(j.divergence.examined === 3 && j.divergence.found.length === 0 && j.cycle.found.length === 0,
     `the diamond is examined and nothing is found (${j.divergence.examined} edges examined)`);
  ok(G.impliedEdges === undefined && G.witness === undefined && G.layerViolations === undefined && G.layerOf === undefined,
     'and the removed rules\' functions are gone, not merely unused');
  // A re-export still faces the design — re-export detection stays for the graph agreement check.
  const d2 = design({ x: { dirs: ['x'] }, y: { dirs: ['y'] } }, [['y', 'x']]);
  const up = G.divergences(G.loadGraph(cruise({ 'src/x/index.ts': ['src/y/z.ts'], 'src/y/z.ts': [] }, { exports: ['src/x/index.ts -> src/y/z.ts'] }), d2), d2);
  ok(keys(up).includes('src/x/index.ts -> src/y/z.ts'), 'a re-export still faces the design — a barrel re-exporting across an undeclared edge diverges');
}

console.log('\nCYCLE — computed from the edges that run, never read from the analyser\'s flag (#605):');
{
  const d = design({ x: { dirs: ['x'] } });
  const g = G.loadGraph(cruise({ 'src/x/p.ts': ['src/x/q.ts'], 'src/x/q.ts': ['src/x/p.ts'], 'src/x/s.ts': ['src/x/p.ts'] },
                               { circular: ['src/x/p.ts -> src/x/q.ts', 'src/x/q.ts -> src/x/p.ts'] }), d);
  const r = G.cycleEdges(g);
  ok(keys(r).includes('src/x/p.ts -> src/x/q.ts') && keys(r).includes('src/x/q.ts -> src/x/p.ts'), 'both edges of a flagged cycle are reported');
  ok(r.examined === 3 && !keys(r).includes('src/x/s.ts -> src/x/p.ts'),
     `an edge into a cycle is not itself on it (of ${r.examined} examined)`);

  // A graph built without an analyser has no flag to read, and the analyser's flag counts a cycle
  // through types, which nothing runs — so cycles are COMPUTED, whatever the input says, and the
  // computation must agree with the flag it replaces on the same shape.
  const bare = G.loadGraph(cruise({ 'src/x/p.ts': ['src/x/q.ts'], 'src/x/q.ts': ['src/x/r.ts'], 'src/x/r.ts': ['src/x/p.ts'],
                                    'src/x/s.ts': ['src/x/p.ts'], 'src/x/t.ts': [] }), d);
  const computed = [...bare.circular].sort();
  ok(computed.join() === ['src/x/p.ts -> src/x/q.ts', 'src/x/q.ts -> src/x/r.ts', 'src/x/r.ts -> src/x/p.ts'].join(),
     `with no flag in the input, every edge of a three-module cycle is computed as on it (got ${computed.length})`);
  const flagOnly = G.loadGraph(cruise({ 'src/x/p.ts': ['src/x/q.ts'], 'src/x/q.ts': [] }, { circular: ['src/x/p.ts -> src/x/q.ts'] }), d);
  ok(flagOnly.circular.size === 0, 'a cycle flag on an edge that closes no cycle is not read as one');
  ok(bare.edges.length === 4 && !computed.includes('src/x/s.ts -> src/x/p.ts'),
     `and an edge into that cycle is not (of ${bare.edges.length} edges)`);
  ok([...G.onCycle(g.adj)].sort().join() === keys(r).sort().join(),
     'on the flagged graph above, the computed cycle edges are exactly the analyser\'s');
}

console.log('\nTYPE-ONLY IMPORTS — judged as divergences, left out of cycles, only when the design counts them (#605):');
{
  const TYPE = ['local', 'type-only', 'import', 'pre-compilation-only'];
  const COUNT = { typeOnlyImports: 'count' };
  const d = design({ low: { dirs: ['low'] }, mid: { dirs: ['mid'] } }, [['mid', 'low']]);
  const dc = design({ low: { dirs: ['low'] }, mid: { dirs: ['mid'] } }, [['mid', 'low']], COUNT);
  // low -> mid is undeclared and names only types; mid -> low runs. Together they close a cycle
  // only through the type import.
  const spec = { 'src/low/a.ts': ['src/mid/m.ts'], 'src/mid/m.ts': ['src/low/a.ts'] };
  const marked = cruise(spec, { types: { 'src/low/a.ts -> src/mid/m.ts': TYPE } });

  const ignored = G.loadGraph(marked, d);
  ok(ignored.edges.length === 1 && G.judge(ignored, d).divergence.found.length === 0 && ignored.typeOnlyImports === 'ignore',
     `without the key, a type-only import is not in the graph and is not refused (got ${ignored.edges.length} edges)`);
  for (const t of [['local', 'type-only', 'import'], ['local', 'type-import']]) {
    const g = G.loadGraph(cruise(spec, { types: { 'src/low/a.ts -> src/mid/m.ts': t } }), d);
    ok(g.edges.length === 1, `without the key, a record marked ${t.slice(1).join('+')} is dropped too — it never survives compilation`);
  }
  const counted = G.loadGraph(marked, dc);
  const div = G.judge(counted, dc).divergence.found;
  ok(counted.edges.length === 2 && counted.typeOnly.size === 1 && counted.typeOnly.has('src/low/a.ts -> src/mid/m.ts'),
     `with "typeOnlyImports": "count", it is an edge, marked type-only (got ${counted.edges.length} edges, ${counted.typeOnly.size} type-only)`);
  ok(div.length === 1 && div[0].typeOnly && /low imports mid \(types only\), which the design does not declare/.test(div[0].detail),
     `and it is a divergence, said to name only types (got ${JSON.stringify(div.map(f => f.detail))})`);
  ok(counted.circular.size === 0, `a cycle closed only through a type import is no cycle (got ${counted.circular.size})`);
  const both = G.loadGraph(cruise(spec), dc);
  ok(both.circular.size === 2 && both.typeOnly.size === 0, 'the same two edges, both running, are a cycle — the control');
  // One import that runs beside one that does not: the edge runs.
  const mixed = cruise({ 'src/low/a.ts': ['src/mid/m.ts', 'src/mid/m.ts'], 'src/mid/m.ts': [] });
  mixed.modules[0].dependencies[0].dependencyTypes = TYPE;
  ok(G.loadGraph(mixed, dc).typeOnly.size === 0, 'an edge with one import that runs and one that only names types is not type-only');

  // The key is part of the design's id only when on, so a design written before it keeps its id.
  ok(G.designId(d) === G.designId({ ...d, typeOnlyImports: 'ignore' }) && G.designId(d) !== G.designId(dc),
     '"ignore" keeps the design id, "count" changes it — a baseline must be re-taken to count types');
  ok(/"typeOnlyImports" is "yes"/.test(G.designProblem({ ...d, typeOnlyImports: 'yes' }) || ''), 'any other value is a design problem');

  // The analyser's option, from the graph it wrote.
  const run = (args) => spawnSync(process.execPath, [GUARD, ...args], { encoding: 'utf8' });
  const w = (name, obj) => { const f = path.join(DIR, name); fs.writeFileSync(f, JSON.stringify(obj)); return f; };
  const dFile = w('t-design.json', d), dcFile = w('t-design-count.json', dc);
  const asTrue = w('t-dc-true.json', cruise(spec, { options: { tsPreCompilationDeps: true } }));
  const asOff = w('t-dc-off.json', cruise({ 'src/low/a.ts': [], 'src/mid/m.ts': ['src/low/a.ts'] }, { options: {} }));
  const asSpec = w('t-dc-spec.json', cruise(spec, { types: { 'src/low/a.ts -> src/mid/m.ts': TYPE }, options: { tsPreCompilationDeps: 'specify' } }));
  const t = run(['--design', dFile, '--graph', asTrue]);
  ok(t.status === 2 && /tsPreCompilationDeps: true, which keeps type-only imports without marking them/.test(t.stdout),
     `a graph made with tsPreCompilationDeps: true is NOT MEASURED under any design (got ${t.status})`);
  const o = run(['--design', dcFile, '--graph', asOff]);
  ok(o.status === 2 && /the design counts type-only imports, but the analyser graph was made without tsPreCompilationDeps: "specify"/.test(o.stdout),
     `a counting design with a graph that holds no type-only imports is NOT MEASURED (got ${o.status})`);
  const p = run(['--design', dFile, '--proposed', dcFile, '--graph', asOff]);
  ok(p.status === 2 && /under the proposed design: the design counts type-only imports/.test(p.stdout),
     `and so is a proposed counting design judged on that graph (got ${p.status})`);
  const ok1 = run(['--design', dcFile, '--graph', asSpec]);
  ok(ok1.status === 1 && /type-only imports: counted — 1 of 2 edges name only types/.test(ok1.stdout) && /cycle     : 0 of 2/.test(ok1.stdout),
     `a "specify" graph under a counting design is judged, and says how many edges name only types (got ${ok1.status})`);
  const ok0 = run(['--design', dFile, '--graph', asSpec]);
  ok(ok0.status === 0 && /type-only imports: not counted — the design does not set "typeOnlyImports": "count"/.test(ok0.stdout),
     `the same graph under a design that does not count them drops them, and says so (got ${ok0.status})`);
}

console.log('\nTHE RATCHET — only what the baseline does not already hold is refused:');
{
  const d = LOWMID();
  const OLD = 'src/low/a.ts -> src/mid/m.ts', NEW = 'src/low/b.ts -> src/mid/m.ts', GONE = 'src/low/c.ts -> src/mid/m.ts';
  const g = G.loadGraph(cruise({ 'src/low/a.ts': ['src/mid/m.ts'], 'src/low/b.ts': ['src/mid/m.ts'], 'src/low/c.ts': [], 'src/mid/m.ts': [] }), d);
  const results = { divergence: G.divergences(g, d), cycle: G.cycleEdges(g), owner: G.owners(g, d) };
  const led = G.ratchet(results, { rules: { divergence: [OLD, GONE] } });
  ok(keys(results.divergence).includes(OLD) && led.divergence.grandfathered === 1 && !led.divergence.fresh.some(f => f.key === OLD),
     'a violation the baseline holds is grandfathered — and it IS a violation, so the silence is the ratchet\'s');
  ok(led.divergence.fresh.map(f => f.key).join() === NEW, 'the same shape of edge, absent from the baseline, is refused');
  ok(led.divergence.fixed.join() === GONE, 'a baseline entry that no longer occurs is reported as fixed');
  const none = G.ratchet(results, null);
  ok(none.divergence.fresh.length === 2, 'with no baseline at all, every violation is new');

  const grow = G.planBaseline(results, { rules: { divergence: [OLD] } });
  ok(grow.refused && (grow.grown.divergence || []).join() === NEW, 'a baseline write that adds an entry is refused, naming the entry');
  ok(!G.planBaseline(results, { rules: { divergence: [OLD] } }, { allowGrowth: true }).refused, 'unless growth is explicitly allowed');
  const shrink = G.planBaseline(results, { rules: { divergence: [OLD, NEW, GONE] } });
  ok(!shrink.refused && shrink.baseline.rules.divergence.length === 2, 'a baseline write that only removes entries is allowed');
  const swap = G.planBaseline(results, { rules: { divergence: [OLD, GONE] } });
  ok(swap.refused, 'a write that swaps one fixed entry for one new one is still growth — keys are compared, not totals');
}

console.log('\nTHE COMMAND — exit status and what it prints:');
{
  const write = (name, obj) => { const f = path.join(DIR, name); fs.writeFileSync(f, JSON.stringify(obj)); return f; };
  const run = (...args) => spawnSync(process.execPath, [GUARD, ...args], { encoding: 'utf8' });
  const d = write('design.json', LOWMID());
  const OLD = 'src/low/a.ts -> src/mid/m.ts';
  const clean = write('clean.json', cruise({ 'src/low/a.ts': ['src/mid/m.ts'], 'src/mid/m.ts': [] }));
  const dirty = write('dirty.json', cruise({ 'src/low/a.ts': ['src/mid/m.ts'], 'src/low/b.ts': ['src/mid/m.ts'], 'src/mid/m.ts': [] }));
  const base = write('base.json', { rules: { divergence: [OLD] } });

  const c = run('--design', d, '--graph', clean, '--baseline', base);
  ok(c.status === 0, `nothing new exits 0 (got ${c.status})`);
  ok(/examined 2 modules · 1 edges/.test(c.stdout), 'and prints what it examined beside what it found');
  const x = run('--design', d, '--graph', dirty, '--baseline', base);
  ok(x.status === 1 && x.stdout.includes('src/low/b.ts -> src/mid/m.ts'), `a new violation exits 1 and names the edge (got ${x.status})`);
  const e = run('--design', d, '--graph', write('empty.json', { modules: [] }));
  ok(e.status === 2 && /NOT MEASURED/.test(e.stdout), `an empty graph exits 2, NOT MEASURED (got ${e.status})`);
  const legacy = run('--design', d, '--graph', clean, '--baseline', write('legacy.json', { grandfathered: [OLD] }));
  ok(legacy.status === 2 && /no "rules" section/.test(legacy.stdout),
     `a baseline in another shape is refused rather than read as empty (got ${legacy.status})`);
  // An unrecognised flag must not be dropped: a stale command line would otherwise run with an
  // argument that does nothing and still exit 0, which reads as "measured, nothing new" (#511).
  const typo = run('--design', d, '--graph', clean, '--baselien', base);
  ok(typo.status === 2 && /--baselien/.test(typo.stdout),
     `a misspelled flag is NOT MEASURED and is named, never run with the flag dropped (got ${typo.status})`);
  // A PLAIN WORD IS NOT IGNORED (#556). This is the notice's command copied to the end of its
  // line, split the way zsh splits it: the full stop glued to the quoted path, then the prose.
  const glued = path.join(DIR, 'glued.json');
  const copied = run('--design', d, '--graph', clean, '--baseline', base, '--write-baseline', glued + '.', 'Edits', 'there', 'are', 'not');
  ok(copied.status === 2 && /"Edits" "there" "are" "not": not flags/.test(copied.stdout) &&
     !fs.existsSync(glued + '.') && !/baseline written/.test(copied.stdout),
     `a command copied with the sentence after it is NOT MEASURED, names the stray words, and writes nothing (got ${copied.status})`);
  const lone = run('--design', d, '--graph', clean, 'stray');
  ok(lone.status === 2 && /"stray": not flags/.test(lone.stdout), `one stray word after the flags is NOT MEASURED too (got ${lone.status})`);
  const empty = run('--design', d, '--graph', clean, '--baseline');
  ok(empty.status === 2 && /--baseline: has no value/.test(empty.stdout), `a flag left with no value is NOT MEASURED, not run without it (got ${empty.status})`);
  const swallow = run('--design', d, '--baseline', '--graph', clean);
  ok(swallow.status === 2 && /--baseline: has no value/.test(swallow.stdout),
     `a flag whose value is the next flag does not swallow it (got ${swallow.status})`);
  const typoLast = run('--design', d, '--graph', clean, '--baselien', base, 'x');
  ok(typoLast.status === 2 && /--baselien/.test(typoLast.stdout) && /"x": not flags/.test(typoLast.stdout) && !/"\/.*base/.test(typoLast.stdout),
     'an unknown flag\'s value is not also reported as a stray word, but a word after it is');
  const removed = run('--design', d, '--graph', clean, '--before', clean);
  ok(removed.status === 2 && /--before/.test(removed.stdout) && /#509/.test(removed.stdout),
     `a flag this command USED to have says the report was removed, not that it was misspelled (got ${removed.status})`);
  // The case that reddens if the check refuses everything: each known flag still parses. Derived
  // from the command's own FLAGS set, so a flag added later without a case here is caught.
  const FLAGS = [...fs.readFileSync(GUARD, 'utf8').match(/const FLAGS = new Set\(\[([^\]]*)\]\)/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  const known = run('--design', d, '--graph', clean, '--baseline', base, '--write-baseline', path.join(DIR, 'known.json'), '--allow-growth', '--due-days', '30');
  // --ref is the ninth: it needs a git checkout, so its parsing is witnessed in "A BASELINE IS
  // WRITTEN FROM THE DEFAULT BRANCH" below, where it measures a ref the working tree is not on.
  // --allow-check-edit is the tenth: it judges nothing and takes only --package, so it is
  // witnessed where its marker is read, in test/structure-shadow.test.js ("A GO").
  // --proposed is the eleventh: it only reports and refuses --write-baseline beside it, so it is
  // witnessed in "A PROPOSED DESIGN" below. --due-days (the twelfth) rides on the write above, and
  // what it writes is witnessed in test/structure-baseline-owed.test.js. --json (the thirteenth) is
  // refused beside --write-baseline, so what it writes is witnessed in test/report-json.test.js.
  ok(FLAGS.length === 13 && known.status === 0 && !/NOT MEASURED/.test(known.stdout),
     `the ${FLAGS.length} known flags all still parse — the check refuses the unknown, not everything (got ${known.status})`);

  const out = path.join(DIR, 'written.json');
  fs.writeFileSync(out, JSON.stringify({ rules: { divergence: [OLD] } }));
  const g1 = run('--design', d, '--graph', dirty, '--write-baseline', out);
  ok(g1.status === 1 && JSON.parse(fs.readFileSync(out, 'utf8')).rules.divergence.length === 1,
     `a baseline that would grow is not written, and the file is left as it was (got ${g1.status})`);
  const g2 = run('--design', d, '--graph', dirty, '--write-baseline', out, '--allow-growth');
  ok(g2.status === 0 && JSON.parse(fs.readFileSync(out, 'utf8')).rules.divergence.length === 2, `with --allow-growth it is written (got ${g2.status})`);

  const elsewhere = path.join(DIR, 'new-path.json');
  const b1 = run('--design', d, '--graph', dirty, '--baseline', base, '--write-baseline', elsewhere);
  ok(b1.status === 1 && !fs.existsSync(elsewhere),
     `a baseline written to a NEW path is judged against the --baseline in force, and refused (got ${b1.status})`);
  const first = path.join(DIR, 'first.json');
  const f1 = run('--design', d, '--graph', dirty, '--write-baseline', first);
  ok(f1.status === 0 && fs.existsSync(first) && /first baseline — nothing to compare against/.test(f1.stdout),
     `a genuinely first baseline is written, and says so in words (got ${f1.status})`);

  // Every baseline written before #542 carries an "implied" section. Named, never misread.
  const old = write('pre-542.json', { rules: { divergence: [OLD], implied: ['src/low/a.ts -> src/low/z.ts', 'src/q.ts -> src/r.ts'], cycle: [] } });
  const o1 = run('--design', d, '--graph', clean, '--baseline', old);
  ok(o1.status === 0 && /"implied" section \(2 keys\) is ignored — the implied rule was removed \(#542\)/.test(o1.stdout),
     `a baseline still carrying an implied section is judged on the rules that remain, and the section is named as ignored (got ${o1.status})`);
  ok(!/implied\s+:/.test(o1.stdout), 'and no implied line is printed among the rules');
  const rw = path.join(DIR, 'pre-542-rewritten.json');
  fs.copyFileSync(old, rw);
  const o2 = run('--design', d, '--graph', clean, '--baseline', rw, '--write-baseline', rw);
  const after = JSON.parse(fs.readFileSync(rw, 'utf8'));
  ok(o2.status === 0 && !('implied' in after.rules) && after.rules.divergence.join() === OLD && /dropped the previous baseline's "implied" section \(2 keys\)/.test(o2.stdout),
     `regenerating drops the section and says so — a reviewed file never changes shape in silence (got ${o2.status})`);
}

console.log('\nTHE MODEL\'S SIDE — divergences by pair, absences and unmapped modules are printed (#554):');
{
  const write = (name, obj) => { const f = path.join(DIR, name); fs.writeFileSync(f, JSON.stringify(obj)); return f; };
  const run = (...args) => spawnSync(process.execPath, [GUARD, ...args], { encoding: 'utf8' });
  const d = write('model-design.json', design({ low: { dirs: ['low'] }, mid: { dirs: ['mid'] }, top: { dirs: ['top'] } },
    [['mid', 'low'], ['top', 'low']]));
  const g = write('model-graph.json', cruise({
    'src/low/a.ts': ['src/mid/m.ts'], 'src/low/b.ts': ['src/mid/m.ts'], 'src/low/c.ts': ['src/mid/m.ts'],   // 3 at low -> mid
    'src/mid/m.ts': [], 'src/top/t.ts': ['src/mid/m.ts'],                                                  // 1 at top -> mid
    'src/other/o.ts': ['src/low/a.ts'],                                                                    // unmapped
  }));
  const base = write('model-base.json', { rules: { divergence: ['src/low/a.ts -> src/mid/m.ts'], cycle: [] } });
  const r = run('--design', d, '--graph', g, '--baseline', base);
  const lines = r.stdout.split('\n');
  const at = re => lines.findIndex(l => re.test(l));
  ok(r.status === 1 && at(/DIVERGENCES BY COMPONENT PAIR/) >= 0, `divergences are grouped by component pair (got ${r.status})`);
  const lm = lines[at(/^\s+3\s+low -> mid/)] || '';
  ok(/\(2 NEW\)/.test(lm) && /3 or more at one pair: evidence the design may be wrong here/.test(lm),
     `a pair with 3 or more says it is evidence against the design, counting its NEW ones (${lm.trim()})`);
  const tm = lines[at(/^\s+1\s+top -> mid/)] || '';
  ok(/\(1 NEW\)/.test(tm) && !/3 or more/.test(tm), 'a pair with fewer carries no such flag — the flag is not unconditional');
  ok(at(/^\s+ABSENCES — 2 declared edges no import uses/) >= 0 && at(/^\s+mid -> low$/) >= 0 && at(/^\s+top -> low$/) >= 0,
     'declared edges no import uses are listed as absences');
  ok(at(/OUTSIDE EVERY COMPONENT — 1 module/) >= 0 && at(/^\s+src\/other\/o\.ts$/) >= 0 && /1 modules outside every component/.test(r.stdout),
     'a module in no component is counted and listed by name');
  const clean = run('--design', d, '--graph', write('model-clean.json', cruise({ 'src/mid/m.ts': ['src/low/a.ts'], 'src/low/a.ts': [] })));
  ok(clean.status === 0 && !/DIVERGENCES BY COMPONENT PAIR|OUTSIDE EVERY COMPONENT/.test(clean.stdout) && /ABSENCES — 1 declared edge/.test(clean.stdout),
     `with nothing diverging or unmapped, those sections are absent and the one unused edge is still an absence (got ${clean.status})`);
  const lay = run('--design', write('model-layers.json', { root: 'src', layers: [{ n: 0, dirs: ['low'] }] }), '--graph', g);
  ok(lay.status === 2 && /NOT MEASURED — the design is in the retired layer format \(#554\)/.test(lay.stdout),
     `a design in the retired layer format is NOT MEASURED, and says what replaced it (got ${lay.status})`);
  const cyc = run('--design', write('model-cyclic.json', design({ low: { dirs: ['low'] }, mid: { dirs: ['mid'] } }, [['mid', 'low'], ['low', 'mid']])), '--graph', g);
  ok(cyc.status === 2 && /form a cycle/.test(cyc.stdout), `a design whose declared edges form a cycle is NOT MEASURED (got ${cyc.status})`);
  const old = run('--design', d, '--graph', g, '--baseline', write('model-layer-base.json', { rules: { layer: ['x -> y'], cycle: [] } }));
  ok(/the baseline's "layer" section \(1 keys\) is ignored — the layer order was replaced by the component graph \(#554\)/.test(old.stdout),
     'a baseline still carrying a layer section is named as ignored, never misread');
}

console.log('\nFIXED SINCE THE BASELINE — said loudly, with the command; the baseline is never rewritten by the check (#451):');
{
  // A space and an apostrophe in the directory: the printed command is run through a shell below,
  // so a quoting slip would show up as a command that fails, not as a string that merely differs.
  const FX = path.join(DIR, "it's fixed");
  fs.mkdirSync(FX, { recursive: true });
  const write = (name, obj) => { const f = path.join(FX, name); fs.writeFileSync(f, JSON.stringify(obj)); return f; };
  const run = (...args) => spawnSync(process.execPath, [GUARD, ...args], { encoding: 'utf8' });
  const commandIn = out => (out.split('\n').find(l => /^\s+node .*--write-baseline /.test(l)) || '').trim();
  const shell = cmd => spawnSync('/bin/sh', ['-c', cmd], { encoding: 'utf8' });
  const d = write('design.json', LOWMID());
  const OLD = 'src/low/a.ts -> src/mid/m.ts';
  const base = write('base.json', { rules: { divergence: [OLD] } });
  // The violation is gone; a downward edge keeps the graph measurable.
  const repaired = write('repaired.json', cruise({ 'src/low/a.ts': [], 'src/mid/m.ts': ['src/low/a.ts'] }));
  const readded = write('readded.json', cruise({ 'src/low/a.ts': ['src/mid/m.ts'], 'src/mid/m.ts': [] }));

  const r = run('--design', d, '--graph', repaired, '--baseline', base);
  ok(r.status === 0 && /divergence\s*: 0 of 1 examined — 0 grandfathered, 0 NEW, 1 fixed since the baseline/.test(r.stdout),
     `a repaired violation is counted as fixed, and a repair does not change the exit (got ${r.status})`);
  ok(/FIXED since the baseline/.test(r.stdout) && r.stdout.includes(`divergence ${OLD}`), 'the report names each fixed violation by rule and key');
  ok(/grandfathered again, in silence/.test(r.stdout), 'and says what happens if one comes back while the baseline still holds it');
  const cmd = commandIn(r.stdout);
  ok(cmd.includes(`--graph '${repaired.replace(/'/g, "'\\''")}'`) && cmd.includes(`--design '${d.replace(/'/g, "'\\''")}'`) &&
     cmd.includes(`--baseline '${base.replace(/'/g, "'\\''")}' --write-baseline '${base.replace(/'/g, "'\\''")}'`),
     'it prints the exact command that regenerates the baseline in force, from the same graph and design');
  ok(cmd !== '' && !/--allow-growth/.test(cmd), 'without --allow-growth — locking a repair in must never also accept growth');
  ok(JSON.parse(fs.readFileSync(base, 'utf8')).rules.divergence.join() === OLD, 'the report itself leaves the baseline untouched');

  // The ruling's accepted trade-off, asserted so that changing it is a decision and not a drift:
  // before anyone regenerates, the violation coming back is grandfathered and exits 0.
  const back = run('--design', d, '--graph', readded, '--baseline', base);
  ok(back.status === 0 && /1 grandfathered, 0 NEW, 0 fixed/.test(back.stdout) && !/FIXED since the baseline/.test(back.stdout),
     `re-added before the baseline was regenerated, it is grandfathered again and nothing says fixed (got ${back.status})`);

  // Followed literally, through a shell, the printed command locks the repair in.
  const locked = shell(cmd);
  ok(locked.status === 0 && JSON.parse(fs.readFileSync(base, 'utf8')).rules.divergence.length === 0,
     `the printed command, run as printed, rewrites the baseline without the fixed key (got ${locked.status}: ${locked.stdout.trim().split('\n').pop()})`);
  const after = run('--design', d, '--graph', readded, '--baseline', base);
  ok(after.status === 1 && after.stdout.includes(OLD), `once locked in, the same violation coming back is NEW and refused (got ${after.status})`);

  // A repair and a new violation at once: the write would grow, so the report says so up front.
  const both = write('both.json', cruise({ 'src/low/a.ts': [], 'src/low/b.ts': ['src/mid/m.ts'], 'src/mid/m.ts': ['src/low/a.ts'] }));
  const base2 = write('base2.json', { rules: { divergence: [OLD] } });
  const mixed = run('--design', d, '--graph', both, '--baseline', base2);
  ok(mixed.status === 1 && /FIXED since the baseline/.test(mixed.stdout) && /refused while the NEW violations above stand/.test(mixed.stdout),
     `with a NEW violation beside the repair, it says the write is refused until the NEW one is resolved (got ${mixed.status})`);
  const tried = shell(commandIn(mixed.stdout));
  ok(tried.status === 1 && JSON.parse(fs.readFileSync(base2, 'utf8')).rules.divergence.join() === OLD,
     `and that is true: the printed command refuses and leaves the baseline as it was (got ${tried.status})`);

  const nobase = run('--design', d, '--graph', repaired);
  ok(nobase.status === 0 && !/FIXED since the baseline/.test(nobase.stdout) && /no baseline given/.test(nobase.stdout),
     `with no baseline nothing can be fixed, and nothing says so (got ${nobase.status})`);
}

console.log('\nTHE DESIGN ID — a baseline names the design it was measured under, and a mismatched pair is not judged (#535):');
{
  // Commentary sits beside substance in a real design (`_`-keys, a component's `why`, a
  // `measured` block). The id must hash only what changes a verdict: an id that moved on a
  // comment edit would invalidate every baseline for nothing, and get the guard switched off.
  const BASE = { _: 'why this design', root: 'src', excludes: ['.test.', '__tests__'], measured: { modules: 3 },
    components: { low: { dirs: ['low', 'util'], files: ['x/k.ts'], why: 'foundations' }, mid: { dirs: ['mid'], why: 'features' } },
    allowed: [['mid', 'low']] };
  const id = G.designId(BASE);
  ok(/^[0-9a-f]{12}$/.test(id), `the id is 12 hex characters (${id})`);
  const clone = () => JSON.parse(JSON.stringify(BASE));
  const same = {
    'keys reordered': Object.fromEntries(Object.entries(clone()).reverse()),
    'a comment edited': { ...clone(), _: 'reworded entirely', _components: 'new note' },
    'a component\'s why edited': (() => { const x = clone(); x.components.mid.why = 'other'; return x; })(),
    'the measured block changed': { ...clone(), measured: { modules: 999, written: 'now' } },
    'components listed in another order': (() => { const x = clone(); x.components = { mid: x.components.mid, low: x.components.low }; return x; })(),
    'dirs and excludes reordered': (() => { const x = clone(); x.components.low.dirs.reverse(); x.excludes.reverse(); return x; })(),
    'a trailing slash on root and a dir': (() => { const x = clone(); x.root = 'src/'; x.components.mid.dirs = ['mid/']; return x; })(),
    'an allowed edge listed twice': (() => { const x = clone(); x.allowed.push(['mid', 'low']); return x; })(),
  };
  for (const [what, d] of Object.entries(same)) ok(G.designId(d) === id, `stable: ${what}`);
  const moved = {
    'a file moved between components': (() => { const x = clone(); x.components.low.files = []; x.components.mid.files = ['x/k.ts']; return x; })(),
    'an exclude added': { ...clone(), excludes: ['.test.', '__tests__', '.spec.'] },
    'the root changed': { ...clone(), root: 'lib' },
    'an allowed edge added': (() => { const x = clone(); x.components.top = { dirs: ['top'] }; x.allowed.push(['top', 'mid']); return x; })(),
    'an allowed edge reversed': (() => { const x = clone(); x.allowed = [['low', 'mid']]; return x; })(),
    'an allowed edge removed': (() => { const x = clone(); x.allowed = []; return x; })(),
    'a dir added to a component': (() => { const x = clone(); x.components.mid.dirs.push('api'); return x; })(),
    // Changes no verdict, kept on purpose: divergences are reported by component pair (#536).
    'a component renamed': (() => { const x = clone(); x.components.features = x.components.mid; delete x.components.mid; x.allowed = [['features', 'low']]; return x; })(),
  };
  for (const [what, d] of Object.entries(moved)) ok(G.designId(d) !== id, `sensitive: ${what}`);

  const IDD = path.join(DIR, 'design-id');
  fs.mkdirSync(IDD, { recursive: true });
  const write = (name, obj) => { const f = path.join(IDD, name); fs.writeFileSync(f, JSON.stringify(obj, null, 2)); return f; };
  const run = (...args) => spawnSync(process.execPath, [GUARD, ...args], { encoding: 'utf8' });
  const COMPONENTS = { low: { dirs: ['low'] }, mid: { dirs: ['mid'] } };
  const d = write('design.json', design(COMPONENTS, [['mid', 'low']], { _: 'first wording' }));
  const OLD = 'src/low/a.ts -> src/mid/m.ts';
  const graph = write('graph.json', cruise({ 'src/low/a.ts': ['src/mid/m.ts'], 'src/mid/m.ts': [] }));
  const base = path.join(IDD, 'base.json');

  const w = run('--design', d, '--graph', graph, '--write-baseline', base, '--allow-growth');
  const stamped = JSON.parse(fs.readFileSync(base, 'utf8'));
  ok(w.status === 0 && stamped.designId === G.designId(JSON.parse(fs.readFileSync(d, 'utf8'))),
     `a written baseline carries the design's id (got ${w.status}, ${stamped.designId})`);
  const judged = run('--design', d, '--graph', graph, '--baseline', base);
  ok(judged.status === 0 && /1 grandfathered/.test(judged.stdout) && judged.stdout.includes(`design ${stamped.designId}`),
     `the same design judges as before, and prints the id it judged under (got ${judged.status})`);

  fs.writeFileSync(d, JSON.stringify({ allowed: [['mid', 'low']], components: COMPONENTS, root: 'src', _: 'reworded, reformatted, reordered' }));
  ok(run('--design', d, '--graph', graph, '--baseline', base).status === 0, 'a comment-and-format-only edit of the design keeps verdicts coming');

  // The move legalises the grandfathered edge — exactly the change that would read as a clean sprint.
  const d2 = write('design-moved.json', design({ low: { dirs: ['low'] }, mid: { dirs: ['mid'], files: ['low/a.ts'] } }, [['mid', 'low']]));
  const mm = run('--design', d2, '--graph', graph, '--baseline', base);
  ok(mm.status === 2 && /NOT MEASURED/.test(mm.stdout) && mm.stdout.includes(stamped.designId) && mm.stdout.includes(G.designId(JSON.parse(fs.readFileSync(d2, 'utf8')))),
     `a design that differs in substance from the baseline's is NOT MEASURED, naming both ids (got ${mm.status})`);
  ok(!/grandfathered|NEW|fixed since/.test(mm.stdout), 'and it gives no verdict at all');
  const remedy = (mm.stdout.split('\n').find(l => /^\s+node .*--write-baseline /.test(l)) || '').trim();
  ok(remedy.includes(`--design '${d2}'`) && remedy.includes(`--baseline '${base}' --write-baseline '${base}'`),
     'it prints the re-baseline command, under the design in force');
  const rebased = spawnSync('/bin/sh', ['-c', remedy], { encoding: 'utf8' });
  ok(rebased.status === 0 && /design changed since the previous baseline/.test(rebased.stdout) &&
     JSON.parse(fs.readFileSync(base, 'utf8')).designId === G.designId(JSON.parse(fs.readFileSync(d2, 'utf8'))),
     `run as printed, it re-baselines, says the design changed, and stamps the new id (got ${rebased.status})`);
  ok(run('--design', d2, '--graph', graph, '--baseline', base).status === 0, 'after which the new design judges again');

  const legacy = write('legacy.json', { rules: { divergence: [OLD], implied: [], cycle: [] } });
  const lg = run('--design', d, '--graph', graph, '--baseline', legacy);
  ok(lg.status === 0 && /names no design/.test(lg.stdout),
     `a baseline written before designs were identified is still judged, and says it names no design (got ${lg.status})`);
}

console.log('\nTHE PACKAGE MODE — the hook\'s own graph, and whether it agrees with the analyser:');
{
  const PK = path.join(DIR, 'pkg');
  const HOME = path.join(DIR, 'home');
  fs.mkdirSync(path.join(PK, 'src', 'low'), { recursive: true });
  fs.mkdirSync(path.join(PK, 'src', 'mid'), { recursive: true });
  fs.mkdirSync(path.join(HOME, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(PK, 'src', 'low', 'a.ts'), "import { m } from '../mid/m';\nexport const a = m;\n");
  fs.writeFileSync(path.join(PK, 'src', 'mid', 'm.ts'), 'export const m = 1;\n');
  const EX = path.join(DIR, 'line-extractor.js');
  fs.writeFileSync(EX, [
    "const fs = require('fs'), path = require('path');",
    "module.exports = { create: pkgDir => ({ id: 'lines@1', configFiles: [], edges(rel, content) {",
    '  const out = [];',
    "  for (const m of content.matchAll(/^import\\b[^'\"]*from\\s+['\"](\\.[^'\"]+)['\"]/gm)) {",
    "    const t = path.posix.join(path.posix.dirname(rel), m[1]) + '.ts';",
    '    if (fs.existsSync(path.join(pkgDir, t))) out.push([t, false]);',
    '  }',
    '  return { edges: out, unresolved: 0 };',
    '} }) };',
  ].join('\n'));
  const run = (args, env = {}) => spawnSync(process.execPath, [GUARD, ...args], { encoding: 'utf8', env: { ...process.env, HOME, ...env } });
  const write = (name, obj) => { const f = path.join(DIR, name); fs.writeFileSync(f, JSON.stringify(obj)); return f; };
  const d = write('pkg-design.json', LOWMID());
  const EDGE = 'src/low/a.ts -> src/mid/m.ts';
  const base = write('pkg-base.json', { rules: { divergence: [EDGE], cycle: [] } });
  const same = write('pkg-dc.json', cruise({ 'src/low/a.ts': ['src/mid/m.ts'], 'src/mid/m.ts': [] }));
  const extra = write('pkg-dc-extra.json', cruise({ 'src/low/a.ts': ['src/mid/m.ts'], 'src/mid/m.ts': ['src/low/a.ts'] }));
  const REG = path.join(HOME, '.claude', 'structure-guard.json');

  const judged = run(['--design', d, '--package', PK, '--extractor', EX]);
  ok(judged.status === 1 && /examined 2 modules · 1 edges/.test(judged.stdout) && judged.stdout.includes(EDGE),
     `--package judges the graph the hook builds, and refuses its new violation (got ${judged.status})`);
  ok(/graph built by lines@1/.test(judged.stdout), 'and says which extractor built it');
  // A crash is not a refusal (#672): Node's own exit code for an uncaught error is 1, the code above.
  const crashed = run(['--design', d, '--package', PK, '--extractor', path.join(DIR, 'no-such-extractor.js')]);
  ok(crashed.status === 2 && /^structure-guard: NOT MEASURED — the guard crashed, so it gave no verdict: Error: Cannot find module/m.test(crashed.stdout) &&
     !/NEW/.test(crashed.stdout),
     `a guard that crashes inside its run (a missing extractor) is NOT MEASURED, exit 2 — never 1, a refusal's code (got ${crashed.status}: ${crashed.stdout.trim()})`);
  ok(crashed.stdout.trim().split('\n').length === 1 && /no-such-extractor\.js/.test(crashed.stderr),
     'it says so on one line, and the stack still reaches stderr');
  const lone = path.join(DIR, 'lone', 'scripts', 'structure-guard.js');
  fs.mkdirSync(path.dirname(lone), { recursive: true });
  fs.copyFileSync(GUARD, lone);
  const unloaded = spawnSync(process.execPath, [lone, '--design', d, '--package', PK], { encoding: 'utf8', env: { ...process.env, HOME } });
  ok(unloaded.status === 2 && /NOT MEASURED — the guard crashed.*cannot locate structure-rules\.js/.test(unloaded.stdout),
     `a guard that cannot load its shared modules — before its run starts — is NOT MEASURED too (got ${unloaded.status}: ${unloaded.stdout.trim()})`);
  ok(run(['--design', d, '--package', PK, '--extractor', EX, '--baseline', base]).status === 0,
     'against a baseline holding that edge, the package graph has nothing new');
  const stale = write('pkg-base-stale.json', { rules: { divergence: [EDGE, 'src/low/gone.ts -> src/mid/m.ts'], cycle: [] } });
  const pf = run(['--design', d, '--package', PK, '--extractor', EX, '--baseline', stale]);
  ok(pf.status === 0 && pf.stdout.includes(`--package '${fs.realpathSync(PK)}' --design '${d}' --extractor '${EX}' --baseline '${stale}'`),
     `in package mode, a repair's regenerate command names the package and its extractor, not a graph (got ${pf.status})`);

  const agree = run(['--design', d, '--graph', same, '--package', PK, '--extractor', EX]);
  ok(agree.status === 0 && /AGREE/.test(agree.stdout) && /analyser 2 modules · 1 edges/.test(agree.stdout),
     `an analyser graph that matches the package graph AGREES, with both counts printed (got ${agree.status})`);
  const differ = run(['--design', d, '--graph', extra, '--package', PK, '--extractor', EX]);
  ok(differ.status === 1 && /DISAGREE/.test(differ.stdout) && differ.stdout.includes('analyser only: src/mid/m.ts -> src/low/a.ts'),
     `one that has an edge the package lacks DISAGREES and names the edge (got ${differ.status})`);
  // Each of these differs from the package graph in ONE category and agrees on every other,
  // so each category's comparison is the only thing that can notice it.
  const extraModule = write('pkg-dc-module.json', cruise({ 'src/low/a.ts': ['src/mid/m.ts'], 'src/mid/m.ts': [], 'src/mid/z.ts': [] }));
  ok(/modules  : 1 only in the analyser/.test(run(['--design', d, '--graph', extraModule, '--package', PK, '--extractor', EX]).stdout),
     'a module only the analyser lists is a disagreement on MODULES alone');
  const reexported = write('pkg-dc-reexport.json', cruise({ 'src/low/a.ts': ['src/mid/m.ts'], 'src/mid/m.ts': [] }, { exports: [EDGE] }));
  ok(/reexports: 1 only in the analyser/.test(run(['--design', d, '--graph', reexported, '--package', PK, '--extractor', EX]).stdout),
     'the same edge read as a re-export by only one side is a disagreement on RE-EXPORTS alone');
  // Cycles are computed from each side's edges, so a flag alone cannot make the sides disagree;
  // a cycle the edges do not close is no cycle on either side (#605).
  const flagged = write('pkg-dc-cycle.json', cruise({ 'src/low/a.ts': ['src/mid/m.ts'], 'src/mid/m.ts': [] }, { circular: [EDGE] }));
  ok(/cycles   : 0 only in the analyser, 0 only in the package graph/.test(run(['--design', d, '--graph', flagged, '--package', PK, '--extractor', EX]).stdout),
     'an analyser\'s cycle flag that the edges do not close is not a disagreement on CYCLES');
  // Under a design that counts them, an edge one side marks type-only and the other does not is a
  // disagreement on TYPE-ONLY alone (#605): the edge is in both graphs, and only its mark differs.
  const dCount = write('pkg-design-count.json', { ...LOWMID(), typeOnlyImports: 'count' });
  const typed = write('pkg-dc-typed.json', cruise({ 'src/low/a.ts': ['src/mid/m.ts'], 'src/mid/m.ts': [] },
    { types: { [EDGE]: ['local', 'type-only', 'import', 'pre-compilation-only'] }, options: { tsPreCompilationDeps: 'specify' } }));
  const typedRun = run(['--design', dCount, '--graph', typed, '--package', PK, '--extractor', EX]);
  ok(typedRun.status === 1 && /typeOnly : 1 only in the analyser, 0 only in the package graph/.test(typedRun.stdout) &&
     /edges    : 0 only in the analyser, 0 only in the package graph/.test(typedRun.stdout),
     `an edge only one side marks type-only is a disagreement on TYPE-ONLY alone (got ${typedRun.status})`);

  const refusedArm = run(['--design', d, '--graph', extra, '--package', PK, '--extractor', EX, '--arm', '--baseline', base]);
  ok(refusedArm.status === 1 && /NOT armed/.test(refusedArm.stdout) && !fs.existsSync(REG),
     `--arm on graphs that disagree registers nothing (got ${refusedArm.status})`);
  // The message, not only the status: without the guard, the missing path throws inside the
  // registry write, and that catch ALSO exits 2 — a crash would pass a status-only assertion.
  const noBase = run(['--design', d, '--graph', same, '--package', PK, '--extractor', EX, '--arm']);
  ok(noBase.status === 2 && /--arm needs --baseline/.test(noBase.stdout) && !fs.existsSync(REG),
     '--arm without a baseline is not measured, and registers nothing');
  ok(run(['--design', d, '--package', PK, '--extractor', EX, '--arm', '--baseline', base]).status === 2 && !fs.existsSync(REG),
     '--arm without an analyser graph to agree with is not measured, and registers nothing');

  // Arming needs a baseline that names the design in force (#535): the registry records that id.
  const unstampedArm = run(['--design', d, '--graph', same, '--package', PK, '--extractor', EX, '--arm', '--baseline', base]);
  ok(unstampedArm.status === 2 && /names no design/.test(unstampedArm.stdout) && /--write-baseline/.test(unstampedArm.stdout) && !fs.existsSync(REG),
     `--arm on a baseline that names no design registers nothing, and prints the command that stamps it (got ${unstampedArm.status})`);
  const ID = G.designId(JSON.parse(fs.readFileSync(d, 'utf8')));
  const otherArm = run(['--design', d, '--graph', same, '--package', PK, '--extractor', EX, '--arm', '--baseline',
    write('pkg-base-other.json', { designId: '000000000000', rules: { divergence: [EDGE], implied: [], cycle: [] } })]);
  ok(otherArm.status === 2 && /000000000000/.test(otherArm.stdout) && !fs.existsSync(REG),
     `--arm on a baseline measured under another design registers nothing (got ${otherArm.status})`);
  const sbase = write('pkg-base-stamped.json', { designId: ID, rules: { divergence: [EDGE], implied: [], cycle: [] } });
  const armed = run(['--design', d, '--graph', same, '--package', PK, '--extractor', EX, '--arm', '--baseline', sbase]);
  const entries = fs.existsSync(REG) ? JSON.parse(fs.readFileSync(REG, 'utf8')).packages : [];
  ok(armed.status === 0 && entries.length === 1 && entries[0].dir === fs.realpathSync(PK) && entries[0].extractor === EX,
     `--arm on graphs that agree registers the package, by its real path, with its extractor (got ${armed.status}, ${entries.length} entries)`);
  ok(entries.length === 1 && entries[0].designId === ID, `and records the design it was armed under (${entries[0] && entries[0].designId})`);
  run(['--design', d, '--graph', same, '--package', PK, '--extractor', EX, '--arm', '--baseline', sbase]);
  ok(JSON.parse(fs.readFileSync(REG, 'utf8')).packages.length === 1, 'arming the same package again replaces its entry rather than adding one');

  // ARMING KEEPS WHAT IT DID NOT MEASURE (#766): the package's own check — and any field arming
  // does not set — survives a re-arm; the graph half is replaced; an extractor not given is gone.
  const CHECK = { adapter: '/x/adapter.mjs', root: '../..', files: ['src/check.ts'], mode: 'refuse', node: 23 };
  const seeded = JSON.parse(fs.readFileSync(REG, 'utf8'));
  Object.assign(seeded.packages[0], { check: CHECK, someday: 'kept', designId: 'stale0000000' });
  fs.writeFileSync(REG, JSON.stringify(seeded));
  const rearm = run(['--design', d, '--graph', same, '--package', PK, '--extractor', EX, '--arm', '--baseline', sbase]);
  const after = JSON.parse(fs.readFileSync(REG, 'utf8')).packages;
  ok(rearm.status === 0 && after.length === 1 && JSON.stringify(after[0].check) === JSON.stringify(CHECK) && after[0].someday === 'kept',
     `re-arming keeps the entry's own check and every field arming does not set (got ${rearm.status}: ${JSON.stringify(after[0])})`);
  ok(after[0].designId === ID && /kept from the entry it replaced: check, someday/.test(rearm.stdout),
     'the graph half is replaced, and the run names what it kept');

  fs.writeFileSync(REG, '{"not":"a registry"}');
  const clobber = run(['--design', d, '--graph', same, '--package', PK, '--extractor', EX, '--arm', '--baseline', sbase]);
  ok(clobber.status === 2 && fs.readFileSync(REG, 'utf8') === '{"not":"a registry"}',
     'a registry of an unexpected shape is refused, not overwritten — it may hold other packages');

  const noTs = run(['--design', d, '--package', PK]);
  ok(noTs.status === 2 && /NOT MEASURED/.test(noTs.stdout) && /TypeScript/.test(noTs.stdout),
     `with no extractor named and no TypeScript beside the package, --package is not measured (got ${noTs.status})`);
}

console.log('\nA PROPOSED DESIGN — what it reclassifies, in both directions, with keys (#536):');
{
  const write = (name, obj) => { const f = path.join(DIR, name); fs.writeFileSync(f, JSON.stringify(obj)); return f; };
  const run = (...args) => spawnSync(process.execPath, [GUARD, ...args], { encoding: 'utf8' });
  const comps = { low: { dirs: ['low'] }, mid: { dirs: ['mid'] }, top: { dirs: ['top'] } };
  const inForce = design(comps, [['mid', 'low']]);
  const d = write('re-design.json', inForce);
  const g = write('re-graph.json', cruise({
    'src/low/a.ts': ['src/mid/m.ts'],            // low -> mid: not declared (in the baseline)
    'src/low/b.ts': ['src/mid/m.ts'],            // low -> mid: not declared (not in the baseline)
    'src/mid/m.ts': ['src/low/c.ts'],            // mid -> low: declared
    'src/low/c.ts': [], 'src/top/t.ts': ['src/low/c.ts'],   // top -> low: not declared
  }));
  const base = write('re-base.json', { designId: G.designId(inForce), rules: { divergence: ['src/low/a.ts -> src/mid/m.ts'], cycle: [] } });

  // CONTROL: a proposal that changes nothing a verdict reads — commentary only — reclassifies nothing.
  const same = run('--design', d, '--graph', g, '--proposed', write('re-same.json', { ...inForce, history: 'a note', versions: [] }));
  ok(same.status === 0 && /NOTHING RECLASSIFIED/.test(same.stdout) && /SAME id as the design in force/.test(same.stdout) &&
     /STOP BEING VIOLATIONS — 0 edges/.test(same.stdout) && /BECOME VIOLATIONS — 0 edges/.test(same.stdout),
     `a proposal that changes only commentary reports zero in both directions, exit 0 (got ${same.status})`);
  ok(/under the design in force: 5 modules · 4 edges · 4 cross between components · 3 not declared/.test(same.stdout),
     'and says what was examined beside the zeros');

  // Both directions at once: the arrow between low and mid is turned round.
  const turned = run('--design', d, '--graph', g, '--baseline', base, '--proposed', write('re-turned.json', design(comps, [['low', 'mid']])));
  const t = turned.stdout;
  ok(turned.status === 1 && /RECLASSIFIED — 2 stop being violations · 1 become violations · 0 change pair/.test(t),
     `turning an arrow round moves edges both ways, exit 1 for a person to review (got ${turned.status})`);
  ok(/STOP BEING VIOLATIONS — 2 edges[^\n]*\(1 of them held by the baseline in force\)/.test(t) &&
     /\n\s+2  low -> mid  →  declared \(low -> mid\)\n\s+src\/low\/a\.ts -> src\/mid\/m\.ts   \(in the baseline\)\n\s+src\/low\/b\.ts -> src\/mid\/m\.ts\n/.test(t),
     'what stops being a violation is listed by KEY under its pair, with why, and the baseline\'s own are marked');
  ok(/BECOME VIOLATIONS — 1 edge [^\n]*\n\s+1  mid -> low  ←  was declared \(mid -> low\)\n\s+src\/mid\/m\.ts -> src\/low\/c\.ts\n/.test(t),
     'what becomes a violation is listed by key, with where it stood under the design in force');
  ok(!/src\/top\/t\.ts/.test(t), 'an edge that is a violation under both, at the same pair, is in neither list');
  ok(/against the baseline in force \(1 divergence\): under the proposed design 0 of its 2 are held, 2 would be NEW, and 1 baseline key would no longer occur/.test(t),
     'and what re-measuring the baseline under the proposal would meet is said: held, new, and keys that no longer occur');
  ok(!/against the baseline in force/.test(same.stdout), 'with no baseline given, nothing is claimed about one');

  // Moving a FILE: low/c.ts is mapped into mid. One side at least is non-empty, with keys.
  const moved = run('--design', d, '--graph', g, '--proposed',
    write('re-moved.json', design({ ...comps, mid: { dirs: ['mid'], files: ['low/c.ts'] } }, [['mid', 'low']])));
  ok(moved.status === 1 && /STAY VIOLATIONS, AT ANOTHER PAIR — 1 edge:\n\s+1  top -> low  →  top -> mid\n\s+src\/top\/t\.ts -> src\/low\/c\.ts/.test(moved.stdout),
     `moving a file re-homes its violations: the same key, at another pair (exit ${moved.status})`);
  ok(/declared edges nothing uses under the proposed design: 1 — 1 of them not idle under the design in force: mid -> low/.test(moved.stdout),
     'and a declared edge the move leaves unused is said');

  // An edge that "stops" only because nothing examines it any more is a blind spot, and says so.
  const blind = run('--design', d, '--graph', g, '--proposed', write('re-blind.json', design({ mid: { dirs: ['mid'] }, top: { dirs: ['top'] } }, [])));
  ok(blind.status === 1 && /→  touches a module outside every component \(not examined\)/.test(blind.stdout) &&
     /CAUTION: 3 of these stop only because the proposed design no longer EXAMINES them/.test(blind.stdout) &&
     /3 newly outside every component/.test(blind.stdout) && /newly outside every component: src\/low\/a\.ts/.test(blind.stdout),
     `a violation that stops because its module left every component is a blind spot gained, and is called one (exit ${blind.status})`);
  ok(!/CAUTION/.test(turned.stdout), 'the caution is not unconditional: declaring an edge raises none');
  const cut = run('--design', d, '--graph', g, '--proposed', write('re-cut.json', { ...inForce, excludes: ['low/a'] }));
  ok(cut.status === 1 && /→  outside the corpus \(not examined\)/.test(cut.stdout) && /1 leave the corpus/.test(cut.stdout) && /leaves the corpus: src\/low\/a\.ts/.test(cut.stdout),
     `and so is one that stops because the proposal excludes its file (exit ${cut.status})`);

  // The proposed design's own record of why it exists.
  const next = design(comps, [['low', 'mid']]);
  const recorded = run('--design', d, '--graph', g, '--proposed', write('re-recorded.json',
    { ...next, versions: [{ id: G.designId(inForce), date: '2026-10-01', reason: 'first' }, { id: G.designId(next), date: '2026-10-13', reason: 'low now owns the readers mid used to' }] }));
  ok(/the proposed design's own record: 2026-10-13 · low now owns the readers mid used to/.test(recorded.stdout), 'a proposal that records its reason has it printed');
  ok(/the proposed design's own record: the design records no "versions"/.test(turned.stdout), 'one that records none is told so');
  const stale = run('--design', d, '--graph', g, '--proposed', write('re-stale.json', { ...next, versions: [{ id: G.designId(inForce), date: '2026-10-01', reason: 'first' }] }));
  ok(/has no entry for the id in force \([0-9a-f]{12}\) — it was changed without its reason being recorded/.test(stale.stdout),
     'and one whose record stops at the earlier version is told its change has no reason on record');

  // A baseline from another design is not consulted, and says so.
  const foreign = run('--design', d, '--graph', g, '--baseline', write('re-foreign.json', { designId: '000000000000', rules: { divergence: ['src/low/a.ts -> src/mid/m.ts'] } }),
    '--proposed', path.join(DIR, 're-turned.json'));
  ok(/the baseline was measured under another design, so it is not consulted/.test(foreign.stdout) && !/in the baseline\)/.test(foreign.stdout),
     'a baseline measured under another design marks nothing');

  // It only reports.
  const bad = run('--design', d, '--graph', g, '--proposed', write('re-bad.json', design(comps, [['low', 'mid'], ['mid', 'low']])));
  ok(bad.status === 2 && /the proposed design cannot be judged against: the declared edges form a cycle/.test(bad.stdout), `a proposal the guard would refuse whole is NOT MEASURED (exit ${bad.status})`);
  const missing = run('--design', d, '--graph', g, '--proposed', path.join(DIR, 'no-such-design.json'));
  ok(missing.status === 2 && /cannot read proposed design/.test(missing.stdout), `an unreadable proposal is NOT MEASURED (exit ${missing.status})`);
  const wr = run('--design', d, '--graph', g, '--proposed', path.join(DIR, 're-turned.json'), '--write-baseline', path.join(DIR, 're-out.json'));
  ok(wr.status === 2 && /--proposed only reports/.test(wr.stdout) && !fs.existsSync(path.join(DIR, 're-out.json')), `with --write-baseline it refuses, and writes nothing (exit ${wr.status})`);
  const novalue = run('--design', d, '--graph', g, '--proposed');
  ok(novalue.status === 2 && /--proposed: has no value/.test(novalue.stdout), `--proposed with no file is NOT MEASURED, never a judge run under one design (exit ${novalue.status})`);
}

console.log('\nA BASELINE IS WRITTEN FROM THE DEFAULT BRANCH, NEVER THE WORKING TREE (#562):');
{
  // A real repository whose checkout is on a feature branch carrying a committed violation and
  // an uncommitted one. origin/* refs are written directly: they are what `git fetch` leaves.
  const git = (cwd, ...a) => spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' });
  const REPO = path.join(DIR, 'refrepo'), PK = path.join(REPO, 'packages', 'app');
  fs.mkdirSync(path.join(PK, 'src', 'low'), { recursive: true });
  fs.mkdirSync(path.join(PK, 'src', 'mid'), { recursive: true });
  fs.writeFileSync(path.join(PK, 'src', 'low', 'a.ts'), 'export const a = 1;\n');
  fs.writeFileSync(path.join(PK, 'src', 'mid', 'm.ts'), "import { a } from '../low/a';\nexport const m = a;\n");
  git(REPO, 'init', '-q', '-b', 'main'); git(REPO, 'add', '-A'); git(REPO, 'commit', '-qm', 'main');
  git(REPO, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(REPO, 'checkout', '-qb', 'feat');
  fs.writeFileSync(path.join(PK, 'src', 'low', 'a.ts'), "import { m } from '../mid/m';\nexport const a = m;\n");
  git(REPO, 'commit', '-qam', 'feat: an upward import');
  fs.writeFileSync(path.join(PK, 'src', 'low', 'scratch.ts'), "import { m } from '../mid/m';\nexport const s = m;\n");
  const EX = path.join(DIR, 'line-extractor.js');
  const d = path.join(DIR, 'pkg-design.json');
  const run = (...a) => spawnSync(process.execPath, [GUARD, '--design', d, '--package', PK, '--extractor', EX, ...a], { encoding: 'utf8' });
  const out = name => path.join(DIR, name);
  const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
  const leftovers = () => fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('structure-guard-ref-')).length;
  const before = leftovers();

  // The case that goes red without the fix: on disk there are two upward imports.
  const disk = spawnSync(process.execPath, [GUARD, '--design', d, '--package', PK, '--extractor', EX], { encoding: 'utf8' });
  ok(/2 of \d+ examined/.test(disk.stdout) && /as it is on disk/.test(disk.stdout),
     `judged without writing, the working tree is what it is — 2 upward imports on disk (${(disk.stdout.match(/divergence: .*/) || [''])[0]})`);
  const w = run('--write-baseline', out('ref-base.json'));
  ok(w.status === 0 && /measured origin\/main at [0-9a-f]{8} .* through git archive — not the working tree/.test(w.stdout) &&
     /origin\/HEAD is not set, and origin\/main is the only one/.test(w.stdout),
     `writing measures origin/main, and says which ref and why (exit ${w.status})`);
  ok(fs.existsSync(out('ref-base.json')) && read(out('ref-base.json')).rules.divergence.length === 0,
     'so neither the feature branch\'s committed import nor the uncommitted file is recorded');
  // A proposed design is reviewed on the default branch too (#536): the feature branch's upward
  // import and the scratch file are in neither graph.
  const dp = path.join(DIR, 'pkg-design-proposed.json');
  fs.writeFileSync(dp, JSON.stringify({ ...read(d), allowed: [] }));
  const pr = run('--proposed', dp);
  ok(pr.status === 1 && /measured origin\/main at [0-9a-f]{8} .* through git archive — not the working tree/.test(pr.stdout) &&
     /BECOME VIOLATIONS — 1 edge [^\n]*\n\s+1  mid -> low  ←  was declared \(mid -> low\)\n\s+src\/mid\/m\.ts -> src\/low\/a\.ts/.test(pr.stdout) &&
     !/scratch\.ts/.test(pr.stdout) && !/src\/low\/a\.ts -> src\/mid\/m\.ts/.test(pr.stdout),
     `a proposed design is judged on origin/main through the package's own graph, not on the working tree (exit ${pr.status})`);
  // A design also says which files are in the corpus, so the proposal gets a graph of its own:
  // one that excludes every file has nothing left to judge, and says so.
  const dx = path.join(DIR, 'pkg-design-proposed-empty.json');
  fs.writeFileSync(dx, JSON.stringify({ ...read(d), excludes: ['low/', 'mid/'] }));
  const px = run('--proposed', dx);
  ok(px.status === 2 && /NOT MEASURED — under the proposed design: /.test(px.stdout),
     `a proposal whose own corpus cannot support a verdict is NOT MEASURED, not judged on the other design's graph (exit ${px.status})`);
  // A checkout with no node_modules borrows them from a worktree of the same repository that has
  // them, and says whose (#667): a checkout that is only ever branched from is often never installed.
  const WT = path.join(DIR, 'refrepo-wt');
  git(REPO, 'worktree', 'add', '-q', '--detach', WT, 'main');
  fs.mkdirSync(path.join(WT, 'node_modules', 'marker'), { recursive: true });
  const EXM = path.join(DIR, 'marker-extractor.js');
  fs.writeFileSync(EXM, `const fs = require('fs'), path = require('path'); const base = require(${JSON.stringify(EX)});
module.exports = { create: (pkgDir, entry) => fs.existsSync(path.join(pkgDir, '..', '..', 'node_modules', 'marker'))
  ? base.create(pkgDir, entry) : { notMeasured: 'fixture: no node_modules beside the archive' } };`);
  const runM = (...a) => spawnSync(process.execPath, [GUARD, '--design', d, '--package', PK, '--extractor', EXM, ...a], { encoding: 'utf8' });
  const bor = runM('--write-baseline', out('ref-borrowed.json'));
  ok(bor.status === 0 && bor.stdout.includes(`node_modules borrowed from the worktree ${fs.realpathSync(WT)}, since this checkout has none`),
     `a checkout with no node_modules is measured with a worktree's, and says whose (exit ${bor.status})`);
  fs.mkdirSync(path.join(REPO, 'node_modules', 'marker'), { recursive: true });
  const own = runM('--write-baseline', out('ref-own.json'));
  ok(own.status === 0 && !/borrowed/.test(own.stdout), `one that has its own uses its own, and says nothing of borrowing (exit ${own.status})`);
  fs.rmSync(path.join(REPO, 'node_modules'), { recursive: true, force: true });
  fs.rmSync(path.join(WT, 'node_modules'), { recursive: true, force: true });
  const nomod = runM('--write-baseline', out('ref-nomod.json'));
  ok(nomod.status === 2 && /fixture: no node_modules beside the archive/.test(nomod.stdout), `with none anywhere it is NOT MEASURED, as before (exit ${nomod.status})`);
  git(REPO, 'worktree', 'remove', '--force', WT);
  const f = run('--write-baseline', out('ref-feat.json'), '--ref', 'feat', '--allow-growth');
  ok(f.status === 0 && /measured feat at/.test(f.stdout) && read(out('ref-feat.json')).rules.divergence.length === 1,
     `--ref names another commit, and only its committed import is recorded, not the uncommitted one (exit ${f.status})`);

  git(REPO, 'update-ref', 'refs/remotes/origin/master', 'refs/remotes/origin/main');
  const both = run('--write-baseline', out('ref-both.json'));
  ok(both.status === 2 && /cannot tell the default branch/.test(both.stdout) && /both origin\/main and origin\/master exist/.test(both.stdout) &&
     /pass --ref/.test(both.stdout) && !fs.existsSync(out('ref-both.json')),
     `with both origin/main and origin/master and no origin/HEAD, it refuses to guess and writes nothing (exit ${both.status})`);
  git(REPO, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/master');
  const head = run('--write-baseline', out('ref-head.json'));
  ok(head.status === 0 && /measured origin\/master at .*ref chosen by origin\/HEAD\)/.test(head.stdout),
     `origin/HEAD, when set, decides (exit ${head.status})`);
  git(REPO, 'symbolic-ref', '--delete', 'refs/remotes/origin/HEAD');
  git(REPO, 'update-ref', '-d', 'refs/remotes/origin/master'); git(REPO, 'update-ref', '-d', 'refs/remotes/origin/main');
  const none = run('--write-baseline', out('ref-none.json'));
  ok(none.status === 2 && /neither origin\/main nor origin\/master exists/.test(none.stdout) && !fs.existsSync(out('ref-none.json')),
     `with no remote branch it is NOT MEASURED — never the working tree instead (exit ${none.status})`);
  const bad = run('--write-baseline', out('ref-bad.json'), '--ref', 'no-such-branch');
  ok(bad.status === 2 && /no-such-branch is not a commit/.test(bad.stdout), `a --ref that is not a commit is NOT MEASURED (exit ${bad.status})`);
  git(REPO, 'checkout', '-q', '--orphan', 'empty'); git(REPO, 'rm', '-rqf', '--cached', '.');
  fs.writeFileSync(path.join(REPO, 'x'), 'x'); git(REPO, 'add', 'x'); git(REPO, 'commit', '-qm', 'no package here');
  const gone = run('--write-baseline', out('ref-gone.json'), '--ref', 'empty');
  ok(gone.status === 2 && /packages\/app does not exist at empty/.test(gone.stdout), `a package absent at the ref is NOT MEASURED (exit ${gone.status})`);
  const noPkg = spawnSync(process.execPath, [GUARD, '--design', d, '--graph', path.join(DIR, 'pkg-dc.json'), '--ref', 'main'], { encoding: 'utf8' });
  ok(noPkg.status === 2 && /--ref .* needs --package/.test(noPkg.stdout), `--ref without --package does nothing, so it is NOT MEASURED (exit ${noPkg.status})`);
  const plain = spawnSync(process.execPath, [GUARD, '--design', d, '--package', path.join(DIR, 'pkg'), '--extractor', EX,
    '--write-baseline', out('plain.json'), '--allow-growth'], { encoding: 'utf8' });
  ok(plain.status === 0 && /as it is on disk — it is not inside a git checkout/.test(plain.stdout),
     `a package outside any git checkout is written from disk, and says why (exit ${plain.status})`);
  ok(leftovers() === before, `no temporary copy is left behind (${leftovers() - before} extra)`);
}

console.log('\nPackages a module imports (#710)');
{
  // Shapes as dependency-cruiser 17.4.3 writes them on a git archive (no node_modules): a package
  // is unresolved with its bare specifier in `module`; a core module is `coreModule`; with
  // node_modules present it resolves under node_modules. A path alias resolves into the corpus.
  const dep = (module, extra) => ({ module, resolved: '', coreModule: false, couldNotResolve: false, dependencyTypes: ['local', 'import'], ...extra });
  const cruise = { modules: [
    { source: 'src/a.ts', dependencies: [
      dep('react', { couldNotResolve: true, dependencyTypes: ['unknown'] }),
      dep('@strudel/core/dist/x.mjs', { couldNotResolve: true, dependencyTypes: ['unknown'] }),
      dep('node:fs', { coreModule: true, resolved: 'fs', dependencyTypes: ['core'] }),
      dep('acorn', { resolved: 'node_modules/acorn/dist/acorn.mjs', dependencyTypes: ['npm'] }),
      dep('@/b', { resolved: 'src/b.ts', dependencyTypes: ['aliased', 'import'] }),
      dep('./b', { resolved: 'src/b.ts' }),
      dep('typesonly', { couldNotResolve: true, dependencyTypes: ['unknown', 'pre-compilation-only'] }),
    ] },
    { source: 'src/b.ts', dependencies: [] },
  ] };
  const design = { root: 'src', components: { a: { files: ['a.ts'] }, b: { files: ['b.ts'] } }, allowed: [['a', 'b']] };
  const g = G.loadGraph(cruise, design);
  const pk = [...(g.externals.get('src/a.ts') || [])].sort();
  ok(JSON.stringify(pk) === JSON.stringify(['@strudel/core', 'acorn', 'fs', 'react', 'typesonly']),
     `unresolved, core and node_modules specifiers are packages, keyed by bare name (${pk.join(', ')})`);
  ok(g.edges.length === 1 && g.edges[0][1] === 'src/b.ts', `a path alias that resolves into the corpus stays an internal edge, not a package (${g.edges.length} edge)`);
  ok(!g.externals.has('src/b.ts'), 'a module that imports no package has no entry');
  ok(g.relative === 1 && g.unresolved === 0, `packages never count toward the relative/unresolved ratio (${g.unresolved} of ${g.relative})`);
  const counted = G.loadGraph(cruise, { ...design, typeOnlyImports: 'count' });
  // Recorded under either policy (2026-11-03): dependency-cruiser marked 0 of 773 bare-specifier
  // records on stave's archive as compiled away, so a policy on packages could be applied by one
  // producer only, and the agreement check would fail on every `import type` of a package.
  ok(g.externals.get('src/a.ts').has('typesonly'), 'a package named only by types is recorded when the design does not count type-only imports');
  ok(counted.externals.get('src/a.ts').has('typesonly'), '... and when it does');
}

console.log('\nOWNER — a second toucher of an owned library is refused, a framework import is not (#710)');
{
  // Package records as the package graph writes them: `import` beside `unknown` says the import runs
  // (#762). The analyser's bare `['unknown']` cannot be told, and has its own section below.
  const pk = (module, extra) => ({ module, resolved: '', coreModule: false, couldNotResolve: true, dependencyTypes: ['unknown', 'import'], ...extra });
  const loc = t => ({ module: './x', resolved: t, coreModule: false, couldNotResolve: false, dependencyTypes: ['local', 'import'] });
  const cruiseO = { modules: [
    { source: 'src/a/a.ts', dependencies: [pk('lib'), pk('nul'), pk('unv')] },
    { source: 'src/b/b.ts', dependencies: [pk('lib/sub/path.js'), pk('fw'), pk('nul'), pk('shared-lib'), pk('stray'), pk('unv'), loc('src/a/a.ts')] },
    { source: 'src/b/b2.ts', dependencies: [pk('fw')] },
    { source: 'src/loose.ts', dependencies: [pk('lib'), loc('src/a/a.ts')] },
  ] };
  const designO = {
    root: 'src',
    components: { A: { dirs: ['a'], purpose: 'owns parsing' }, B: { dirs: ['b'], purpose: 'draws the editor' } },
    allowed: [['B', 'A']],
    resources: {
      lib: { kind: 'library', reach: 'process', owner: 'A', verifiedBy: 'imports', enforcedBy: 'static-guard', ruled: '2026-11-05' },
      fw: { kind: 'framework', reach: 'process', owner: null, verifiedBy: 'imports', enforcedBy: 'none' },
      nul: { kind: 'library', reach: 'process', owner: null, verifiedBy: 'imports', enforcedBy: 'static-guard' },
      'shared-lib': { kind: 'library', reach: 'shared', owner: 'A', verifiedBy: 'grants', enforcedBy: 'registry-acl' },
      unv: { kind: 'library', reach: 'process', owner: 'A', enforcedBy: 'static-guard', ruled: '2026-11-05' },
    },
  };
  ok(G.designProblem(designO) === null, `the fixture design is judgeable (${G.designProblem(designO)})`);
  const g = G.loadGraph(cruiseO, designO);
  const o = G.owners(g, designO);
  const keysO = o.found.map(f => f.key).sort();
  ok(keysO.join() === 'src/b/b.ts -> lib,src/b/b.ts -> unv', `B importing A's libraries is found, a sub-path keyed by its package (${keysO.join(' | ')})`);
  const libHit = o.found.find(f => f.key === 'src/b/b.ts -> lib');
  ok(libHit && libHit.pair === 'B -> A' && libHit.owner === 'A' && /B imports lib, which A owns \(verified by imports\)/.test(libHit.detail),
     `the finding names the pair and the owner (${libHit && libHit.detail})`);
  ok(/UNVERIFIED/.test((o.found.find(f => f.package === 'unv') || {}).detail || '') && o.unverified.join() === 'unv',
     'a row with no instrument is judged by the import, and its finding and the report say UNVERIFIED');
  ok(o.framework === 2 && !o.found.some(f => f.package === 'fw'), `framework imports are judged (b.ts, b2.ts) and never found (${o.framework})`);
  ok(JSON.stringify(o.couldntTell) === JSON.stringify([{ package: 'nul', touchers: { A: 1, B: 1 } }]), `a row with no owner is "couldn't tell", with its touchers (${JSON.stringify(o.couldntTell)})`);
  ok(o.elsewhere.join() === 'shared-lib' && !o.found.some(f => f.package === 'shared-lib'), 'a shared row is another gatekeeper\'s: counted apart, not judged');
  ok(o.unlisted.join() === 'stray', 'a package the ledger does not list is counted apart, not judged');
  ok(o.unmapped.join() === 'src/loose.ts' && !o.found.some(f => f.key.startsWith('src/loose.ts')), 'a module no component claims is listed, not judged');
  ok(o.examined === 8, `examined counts every judged import: lib ×2, fw ×2, nul ×2, unv ×2 (${o.examined})`);

  // The one toucher count (#727): the owner rule above and the ledger tool both read it.
  const t = G.touchersByPackage(g, designO);
  const flat = pkg => { const e = t.byPackage.get(pkg); return e && JSON.stringify([Object.fromEntries([...e.comps].sort()), e.unmapped]); };
  ok(flat('lib') === JSON.stringify([{ A: 1, B: 1 }, ['src/loose.ts']]),
     `a package touched by two components counts each, and the unclaimed module is listed apart, not counted (${flat('lib')})`);
  ok(flat('fw') === JSON.stringify([{ B: 2 }, []]), `two modules of one component count 2 (${flat('fw')})`);
  ok([...t.byPackage.keys()].sort().join() === 'fw,lib,nul,shared-lib,stray,unv', `every imported package has an entry, listed or not (${[...t.byPackage.keys()].join()})`);
  ok(t.modulesWithPackages === 4 && t.unmappedWithPackages === 1, `modules importing a package: 4, of which 1 unclaimed (${t.modulesWithPackages}, ${t.unmappedWithPackages})`);
  ok(t.touches.length === 11 && t.touches.filter(x => x.component === undefined).map(x => x.module).join() === 'src/loose.ts',
     `every module→package import appears once, the unclaimed one with no component (${t.touches.length})`);

  // The ratchet.
  const res = G.judge(g, designO);
  const fresh = G.ratchet(res, null);
  ok(fresh.owner.fresh.length === 2, 'with no baseline, both owner findings are new');
  const held = G.ratchet(res, { rules: { divergence: [], cycle: [], owner: ['src/b/b.ts -> lib'] } });
  ok(held.owner.grandfathered === 1 && held.owner.fresh.map(f => f.key).join() === 'src/b/b.ts -> unv', 'a baselined owner finding is grandfathered, the other is new');
  const old = G.ratchet(res, { rules: { divergence: [], cycle: [] } });
  ok(old.owner.fresh.length === 0 && /no "owner" section/.test(old.owner.unbaselined || ''), `a baseline written before the rule judges nothing for it, and says so (${old.owner.unbaselined})`);
  ok(old.divergence.unbaselined === undefined, '... which is only for rules added later: an older rule\'s missing section is still an empty one');
  const plan = G.planBaseline(res, { rules: { divergence: [], cycle: [] } });
  ok(plan.refused && plan.grown.owner.length === 2, 'regenerating such a baseline writes the owner section, and the new section is growth (refused without --allow-growth)');

  // ONLY A RULED ROW REFUSES (#695/#696). The same finding on a row nobody has ruled is found — and
  // so held by a baseline like any other — but reported, never refused.
  const unruled = JSON.parse(JSON.stringify(designO)); delete unruled.resources.lib.ruled;
  const resU = G.judge(G.loadGraph(cruiseO, unruled), unruled);
  const ledU = G.ratchet(resU, null);
  ok(resU.owner.found.some(f => f.key === 'src/b/b.ts -> lib' && f.ruled === false && /PROPOSED, not ruled/.test(f.detail)),
     'a finding on an unruled row is found, marked not ruled');
  ok(ledU.owner.fresh.map(f => f.key).join() === 'src/b/b.ts -> unv' && ledU.owner.proposed.map(f => f.key).join() === 'src/b/b.ts -> lib',
     `... and the ratchet refuses only the ruled row's, reporting the other (fresh ${ledU.owner.fresh.map(f => f.key)} · proposed ${ledU.owner.proposed.map(f => f.key)})`);
  ok(G.designId(unruled) === G.designId(designO), 'ruling a row does not move the design id: the baseline already holds what it finds');
  const planU = G.planBaseline(resU, null);
  ok(planU.baseline.rules.owner.includes('src/b/b.ts -> lib'), 'a baseline written under the unruled row holds its finding, so a later ruling refuses nothing that was there');

  // The report, end to end.
  const dF = path.join(DIR, 'owner-design.json'), gF = path.join(DIR, 'owner-graph.json');
  fs.writeFileSync(dF, JSON.stringify(designO)); fs.writeFileSync(gF, JSON.stringify(cruiseO));
  const r = spawnSync(process.execPath, [GUARD, '--design', dF, '--graph', gF], { encoding: 'utf8' });
  ok(r.status === 1 && /owner\s+: 2 of 8 examined — 0 grandfathered, 2 NEW/.test(r.stdout), `the report counts the owner rule and exits 1 on new findings (exit ${r.status})`);
  ok(/NEW — refused:[\s\S]*owner\s+src\/b\/b\.ts -> lib\s+\(B imports lib, which A owns/.test(r.stdout), 'the new owner finding is listed as refused');
  const dU = path.join(DIR, 'owner-design-unruled.json');
  const allUnruled = JSON.parse(JSON.stringify(designO)); delete allUnruled.resources.lib.ruled; delete allUnruled.resources.unv.ruled;
  fs.writeFileSync(dU, JSON.stringify(allUnruled));
  const ru = spawnSync(process.execPath, [GUARD, '--design', dU, '--graph', gF], { encoding: 'utf8' });
  ok(ru.status === 0 && /2 NEW on a row not yet ruled \(reported, not refused\)/.test(ru.stdout) && /NEW on a row not yet ruled — reported, NOT refused/.test(ru.stdout) && !/NEW — refused:/.test(ru.stdout),
     `with no row ruled, the report lists both findings as reported and exits 0 (exit ${ru.status})`);
  ok(/couldn't tell: nul has no owner yet — touched by A \(1\), B \(1\)/.test(r.stdout) && /UNVERIFIED: unv/.test(r.stdout) && /not in the ledger: stray/.test(r.stdout),
     'the report lists couldn\'t-tell rows, UNVERIFIED rows and unlisted packages');
  const noLedger = { ...designO }; delete noLedger.resources;
  const dN = path.join(DIR, 'owner-design-none.json'); fs.writeFileSync(dN, JSON.stringify(noLedger));
  const rn = spawnSync(process.execPath, [GUARD, '--design', dN, '--graph', gF], { encoding: 'utf8' });
  ok(/ownership : the design has no ledger \("resources"\), so none of 11 package imports is judged/.test(rn.stdout), 'with no ledger, the report says no package import is judged, with the count');
  const bOld = path.join(DIR, 'owner-baseline-old.json'); fs.writeFileSync(bOld, JSON.stringify({ rules: { divergence: [], cycle: [] } }));
  const rnb = spawnSync(process.execPath, [GUARD, '--design', dN, '--graph', gF, '--baseline', bOld], { encoding: 'utf8' });
  ok(/owner\s+: 0 of 0 examined — 0 grandfathered, 0 NEW/.test(rnb.stdout) && !/NOT JUDGED/.test(rnb.stdout),
     'with no ledger and a baseline from before the rule, the owner line is an ordinary zero, not "not judged" (#725)');
  const rlb = spawnSync(process.execPath, [GUARD, '--design', dF, '--graph', gF, '--baseline', bOld], { encoding: 'utf8' });
  ok(/owner\s+: 2 of 8 examined — NOT JUDGED: the baseline has no "owner" section/.test(rlb.stdout), '... while a ledger design with that baseline says the rule was not judged');
}

console.log('\nOWNER — a types-only import of an owned library is an allowed use; an untold one is not a finding (#762)');
{
  const rec = (module, dependencyTypes) => ({ module, resolved: '', coreModule: false, couldNotResolve: true, dependencyTypes });
  const RUNS = ['unknown', 'import'], TYPES = ['unknown', 'type-only', 'import'], UNTOLD = ['unknown'];
  const designT = {
    root: 'src',
    components: { A: { dirs: ['a'], purpose: 'owns the editor' }, B: { dirs: ['b'], purpose: 'draws the panels' } },
    allowed: [['B', 'A']],
    resources: { 'monaco-editor': { kind: 'library', reach: 'process', owner: 'A', verifiedBy: 'imports', enforcedBy: 'static-guard', ruled: '2026-11-05' } },
  };
  // b1: `import type * as Monaco from 'monaco-editor'` · b2: a value import · b3: both, in one file ·
  // b4: the analyser's record, which says neither · a: the owner itself.
  const cruiseT = { modules: [
    { source: 'src/a/a.ts', dependencies: [rec('monaco-editor', RUNS)] },
    { source: 'src/b/b1.ts', dependencies: [rec('monaco-editor', TYPES)] },
    // One allowed internal edge: a graph with modules and no edges reads as "imports were not parsed".
    { source: 'src/b/b2.ts', dependencies: [rec('monaco-editor', RUNS), { module: '../a/a', resolved: 'src/a/a.ts', coreModule: false, couldNotResolve: false, dependencyTypes: ['local', 'import'] }] },
    { source: 'src/b/b3.ts', dependencies: [rec('monaco-editor', TYPES), rec('monaco-editor/esm/x.js', RUNS)] },
    { source: 'src/b/b4.ts', dependencies: [rec('monaco-editor', UNTOLD)] },
  ] };
  const gT = G.loadGraph(cruiseT, designT);
  const files = ['src/b/b1.ts', 'src/b/b2.ts', 'src/b/b3.ts', 'src/b/b4.ts'];
  const kinds = files.map(m => gT.externalKinds.get(m).get('monaco-editor')).join();
  ok(kinds === 'types,runs,runs,unknown', `each import's use is read off its records: types, runs, runs (a value record beside a type one), unknown (${kinds})`);
  // A mark that says how the import was resolved, not whether it runs, tells nothing (`aliased`).
  const gA = G.loadGraph({ modules: [{ source: 'src/b/b1.ts', dependencies: [rec('monaco-editor', ['aliased'])] }] }, designT);
  ok(gA.externalKinds.get('src/b/b1.ts').get('monaco-editor') === 'unknown', 'a record marked only `aliased` cannot be told, never read as a use');
  ok([...gT.externals.values()].every(s => s.has('monaco-editor')), 'every import is still recorded as a package import, whatever its use (the graphs\' agreement reads these)');
  const oT = G.owners(gT, designT);
  ok(oT.found.map(f => f.key).sort().join() === 'src/b/b2.ts -> monaco-editor,src/b/b3.ts -> monaco-editor',
     `exactly the value imports are owner findings (${oT.found.map(f => f.key).join(' | ')})`);
  ok(oT.typesOnly.map(t => t.key).join() === 'src/b/b1.ts -> monaco-editor', `the types-only import is counted apart as allowed (${oT.typesOnly.map(t => t.key)})`);
  ok(oT.untold.map(t => t.key).join() === 'src/b/b4.ts -> monaco-editor' && oT.unjudged.join() === 'src/b/b4.ts -> monaco-editor',
     `the untold import is COULDN'T TELL, never a finding (${oT.untold.map(t => t.key)})`);
  ok(oT.examined === 5, `all five imports are examined, the owner's own included (${oT.examined})`);
  const insideTypes = { modules: [{ source: 'src/a/a.ts', dependencies: [rec('monaco-editor', TYPES)] }, { source: 'src/b/b2.ts', dependencies: [rec('monaco-editor', RUNS)] }] };
  ok(G.owners(G.loadGraph(insideTypes, designT), designT).typesOnly.length === 0, 'the owner\'s own types-only import is simply allowed, not counted as types only');

  // A baselined finding the graph cannot tell this run is not FIXED, and a baseline written from it keeps it.
  const resT = G.judge(gT, designT);
  const base = { rules: { divergence: [], cycle: [], owner: ['src/b/b2.ts -> monaco-editor', 'src/b/b4.ts -> monaco-editor', 'src/b/b1.ts -> monaco-editor'] } };
  const led = G.ratchet(resT, base);
  ok(led.owner.fixed.join() === 'src/b/b1.ts -> monaco-editor' && led.owner.unjudged === 1,
     `the untold baselined key is kept, not fixed; the types-only one IS fixed (fixed: ${led.owner.fixed} · unjudged ${led.owner.unjudged})`);
  ok(led.owner.fresh.map(f => f.key).join() === 'src/b/b3.ts -> monaco-editor', `the unbaselined value import is new (${led.owner.fresh.map(f => f.key)})`);
  const planT = G.planBaseline(resT, base, { allowGrowth: true });
  ok(planT.baseline.rules.owner.includes('src/b/b4.ts -> monaco-editor') && !planT.baseline.rules.owner.includes('src/b/b1.ts -> monaco-editor'),
     `a baseline written from this run keeps the untold key and drops the types-only one (${planT.baseline.rules.owner.join(' | ')})`);
  ok(!G.planBaseline(resT, null).baseline.rules.owner.includes('src/b/b4.ts -> monaco-editor'), 'with no previous baseline, nothing untold is invented into the new one');

  // The report, from a graph alone: says both counts, and lists the untold import, every run.
  const dT = path.join(DIR, 'types-design.json'), gTf = path.join(DIR, 'types-graph.json');
  fs.writeFileSync(dT, JSON.stringify(designT)); fs.writeFileSync(gTf, JSON.stringify(cruiseT));
  const rT = spawnSync(process.execPath, [GUARD, '--design', dT, '--graph', gTf], { encoding: 'utf8' });
  ok(/types only \(allowed, #741 row 2\): 1 import outside the owner name only types; COULDN'T TELL: 1 outside the owner/.test(rT.stdout) &&
     /couldn't tell: src\/b\/b4\.ts -> monaco-editor/.test(rT.stdout) && /give --package/.test(rT.stdout),
     'the report prints the types-only and couldn\'t-tell counts and names the untold import');
  ok(rT.status === 1 && /owner\s+: 2 of 5 examined — 0 grandfathered, 2 NEW/.test(rT.stdout) && !/b1\.ts -> monaco-editor\s+\(/.test(rT.stdout),
     `only the two value imports are new (exit ${rT.status})`);
  const gZ = path.join(DIR, 'types-graph-zero.json');
  fs.writeFileSync(gZ, JSON.stringify({ modules: [{ source: 'src/a/a.ts', dependencies: [rec('monaco-editor', RUNS)] }] }));
  const rZ = spawnSync(process.execPath, [GUARD, '--design', dT, '--graph', gZ], { encoding: 'utf8' });
  ok(/types only \(allowed, #741 row 2\): 0 imports outside the owner name only types; COULDN'T TELL: 0 outside the owner/.test(rZ.stdout),
     'zero of each is said too, so silence never reads as "none"');
}

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* best effort */ }

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
