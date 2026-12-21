#!/usr/bin/env node
// Test: the edit-time graph builder lists the corpus, caches per file, rebuilds when a file's
// RESOLUTION could have changed, substitutes proposed content without keeping it, and
// computes cycles (issue #443).
//
// WHY A FAKE EXTRACTOR. anvi ships no dependencies, so TypeScript is not available here. The
// builder takes its extractor through the same contract a registry entry can name, and the
// one below meets it with a line scanner over a fixture package. What is pinned is the
// BUILDER — corpus, cache, key, substitution, cycles. The TypeScript extractor itself was
// measured edge-for-edge against dependency-cruiser on a real package; that observation is
// recorded in the issue, and a second one is part of the PR that adds the hook.
//
// EVERY CACHE CASE COUNTS WHAT WAS EXTRACTED. "The cache was used" and "nothing was built"
// both leave a graph behind; only the count of files handed to the extractor tells them apart.

'use strict';
require('./meter-sandbox');
const fs = require('fs');
const os = require('os');
const path = require('path');

let pass = 0, fail = 0;
const ok = (cond, msg) => cond ? (pass++, console.log(`  ✓ ${msg}`)) : (fail++, console.log(`  ✗ ${msg}`));

const S = require(path.join(__dirname, '..', 'hooks', 'structure-graph.js'));
const DIR = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'anvi-structure-graph-')));
const PKG = path.join(DIR, 'pkg');
const CACHE = path.join(DIR, 'cache', 'graph.json');

const put = (rel, text) => { const f = path.join(PKG, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
// Push a file's mtime forward deterministically — a same-second rewrite can keep its mtime.
let tick = 1000;
const touch = rel => { tick += 10; const d = new Date(Date.UTC(2030, 0, 1) + tick * 1000); fs.utimesSync(path.join(PKG, rel), d, d); };

put('tsconfig.json', '{}');
put('src/a.ts', "import { b } from './b';\nexport const a = b;\n");
put('src/b.ts', "import { c } from './c';\nexport const b = c;\n");
put('src/c.ts', "export const c = 1;\n");
put('src/index.ts', "export * from './a';\nexport * from './b';\n");
put('src/data.json', '{"x":1}\n');
put('src/notes.md', '# not a module\n');
put('src/a.test.ts', "import { a } from './a';\n");
put('src/node_modules/dep/index.ts', "export const dep = 1;\n");
for (const f of ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/index.ts', 'src/data.json']) touch(f);

// The fake extractor: `import … from './x'` is a use, `export … from './x'` a re-export,
// resolved by probing extensions. It records every file it is handed, so a test can count.
const handed = [];
const fake = {
  id: 'fake@1',
  configFiles: [path.join(PKG, 'tsconfig.json')],
  edges(rel, content) {
    handed.push(rel);
    const found = new Map();
    let unresolved = 0;
    for (const m of content.matchAll(/^(import|export)\b[^'"]*from\s+['"](\.[^'"]+)['"]/gm)) {
      const base = path.posix.join(path.posix.dirname(rel), m[2]);
      const target = ['.ts', '.tsx', '/index.ts', ''].map(e => base + e).find(t => fs.existsSync(path.join(PKG, t)) && fs.statSync(path.join(PKG, t)).isFile());
      if (!target) { unresolved++; continue; }
      const re = m[1] === 'export';
      found.set(target, found.has(target) ? found.get(target) && re : re);
    }
    return { edges: [...found], unresolved };
  },
};
const design = { root: 'src', excludes: ['.test.'], layers: [{ n: 0, dirs: [''] }] };
const build = extra => { handed.length = 0; return S.buildGraph({ pkgDir: PKG, design, extractor: fake, cachePath: CACHE, ...extra }); };
const edgeKeys = g => g.edges.map(([a, b]) => `${a} -> ${b}`).sort();

console.log('\nTHE CORPUS — what counts as a module:');
{
  const files = S.listCorpus(PKG, design);
  ok(files.join() === 'src/a.ts,src/b.ts,src/c.ts,src/data.json,src/index.ts',
     `script and JSON modules under the root, sorted (got ${files.join(', ')})`);
  ok(files.length === 5 && !files.includes('src/a.test.ts'), `an excluded file is left out (of ${files.length} listed)`);
  ok(files.length === 5 && !files.some(f => f.includes('node_modules')), `nothing inside node_modules is listed (of ${files.length})`);
  ok(files.length === 5 && !files.includes('src/notes.md'), `a file that is not a module is left out (of ${files.length})`);
  ok(S.inCorpus('src/new.ts', design) && !S.inCorpus('lib/new.ts', design) && !S.inCorpus('src/x.test.ts', design),
     'a proposed path is judged in or out of the corpus by the same rules');
}

console.log('\nTHE GRAPH, COLD:');
{
  const r = build();
  ok(r.stats.extracted === 4 && handed.length === 4,
     `every file that compiles is extracted once — a JSON module never reaches the extractor (got ${r.stats.extracted})`);
  ok(!r.stats.cacheValid, 'a first build reports that it had no valid cache');
  ok(edgeKeys(r.graph).join() === 'src/a.ts -> src/b.ts,src/b.ts -> src/c.ts,src/index.ts -> src/a.ts,src/index.ts -> src/b.ts',
     `the edges are the extractor's, keyed by package-relative path (got ${edgeKeys(r.graph).length})`);
  ok(r.graph.reexports.size === 2 && r.graph.reexports.has('src/index.ts -> src/a.ts'), 'a re-export reaches the rules as a re-export');
  ok(fs.existsSync(CACHE), 'the cache is written');
  ok(r.graph.modules.size === 4 && !r.graph.modules.has('src/data.json') && r.graph.modules.has('src/c.ts'),
     `a JSON file nothing imports is data, not a module — the analyser does not list it either (got ${[...r.graph.modules].sort().join(', ')})`);
}

console.log('\nA JSON FILE IS A MODULE ONLY WHEN IMPORTED (#599):');
{
  const pkg = path.join(DIR, 'jsonpkg');
  const write = (rel, text) => { const f = path.join(pkg, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  write('tsconfig.json', '{}');
  write('src/reads.ts', "import table from './table.json';\nexport const t = table;\n");
  write('src/table.json', '{"a":1}\n');
  write('src/ledger.json', '{"read":"with fs, never imported"}\n');
  write('src/ambient.d.ts', 'declare const g: number;\n');
  const jsonAware = { ...fake, configFiles: [path.join(pkg, 'tsconfig.json')],
    edges: (rel, content) => ({ edges: [...content.matchAll(/from\s+['"]\.\/([^'"]+\.json)['"]/g)].map(m => [`src/${m[1]}`, false]), unresolved: 0 }) };
  const r = S.buildGraph({ pkgDir: pkg, design, extractor: jsonAware, cachePath: null });
  const mods = [...r.graph.modules].sort().join();
  ok(r.graph.modules.has('src/table.json') && edgeKeys(r.graph).join() === 'src/reads.ts -> src/table.json',
     `an imported JSON file is a module, with its edge (got ${mods})`);
  ok(!r.graph.modules.has('src/ledger.json'), `an unimported JSON file is left out (got ${mods})`);
  ok(mods === 'src/ambient.d.ts,src/reads.ts,src/table.json',
     `an unimported declaration file stays — both producers list scripts whether or not anything imports them (got ${mods})`);
  const proposed = S.buildGraph({ pkgDir: pkg, design, extractor: jsonAware, cachePath: null, proposed: { rel: 'src/ledger.json', content: '{"edited":true}\n' } });
  ok(!proposed.notMeasured && !proposed.graph.modules.has('src/ledger.json') && proposed.graph.edges.length === 1,
     'an edit proposed to an unimported JSON file builds the same graph, and does not crash');
  const starts = S.buildGraph({ pkgDir: pkg, design, extractor: jsonAware, cachePath: null,
    proposed: { rel: 'src/reads.ts', content: "import table from './table.json';\nimport ledger from './ledger.json';\nexport const t = [table, ledger];\n" } });
  ok(starts.graph.modules.has('src/ledger.json') && edgeKeys(starts.graph).includes('src/reads.ts -> src/ledger.json'),
     `an edit that STARTS importing a JSON file makes it a module in that same build (got ${edgeKeys(starts.graph).join(', ')})`);
}

console.log('\nA DECLARATION FILE IS READ (#726) — what it names compiles away, but it names packages:');
{
  const pkg = path.join(DIR, 'declpkg');
  const write = (rel, text) => { const f = path.join(pkg, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  write('tsconfig.json', '{}');
  write('src/a.ts', 'export const a = 1;\n');
  write('src/env.d.ts', '/// <reference types="vite/client" />\n');
  write('src/table.json', '{"a":1}\n');
  const seen = [];
  const recording = { id: 'recording@1', configFiles: [], edges: rel => {
    seen.push(rel);
    return rel === 'src/env.d.ts' ? { edges: [], externals: [['vite/client', null, 'import', null]], unresolved: 0 } : { edges: [], unresolved: 0 };
  } };
  const r = S.buildGraph({ pkgDir: pkg, design, extractor: recording, cachePath: null });
  ok(seen.includes('src/env.d.ts') && !seen.includes('src/table.json'),
     `a declaration file is handed to the extractor, a JSON module is not (handed ${seen.join(', ')})`);
  ok([...(r.graph.externals.get('src/env.d.ts') || [])].join() === 'vite',
     `and the package it references reaches the graph (got ${JSON.stringify([...r.graph.externals].map(([m, p]) => [m, [...p]]))})`);
  ok(S.extracts('src/env.d.ts') && S.extracts('src/a.tsx') && !S.extracts('src/table.json') && !S.compiles('src/env.d.ts'),
     'a declaration file is read but not compiled; a JSON module is neither');
}

console.log('\nTHE CACHE — reused per file, rebuilt when resolution could have moved:');
{
  const warm = build();
  ok(warm.stats.cacheValid && warm.stats.extracted === 0 && warm.stats.files === 5,
     `a second build extracts nothing (${warm.stats.extracted} of ${warm.stats.files} files)`);
  ok(edgeKeys(warm.graph).length === 4, 'and yields the same graph from the cache');

  put('src/c.ts', "export const c = 22;\n"); touch('src/c.ts');
  const one = build();
  ok(one.stats.cacheValid && one.stats.extracted === 1 && handed.join() === 'src/c.ts',
     `a changed file is the only one re-extracted (got ${handed.join(', ')})`);
  // Same byte count, different content: only the mtime can tell the cache the file moved.
  put('src/c.ts', "export const c = 33;\n"); touch('src/c.ts');
  const sameSize = build();
  ok(sameSize.stats.extracted === 1 && handed.join() === 'src/c.ts',
     `a change that keeps the file's size is still seen, by its mtime (${sameSize.stats.extracted} extracted)`);

  touch('tsconfig.json');
  const cfg = build();
  ok(!cfg.stats.cacheValid && cfg.stats.extracted === 4, `a config change rebuilds everything (${cfg.stats.extracted} extracted)`);

  put('src/d.ts', "export const d = 1;\n"); touch('src/d.ts');
  const added = build();
  ok(!added.stats.cacheValid && added.stats.extracted === 5,
     `a new file rebuilds everything — it may change how an unchanged import resolves (${added.stats.extracted} extracted)`);
  fs.unlinkSync(path.join(PKG, 'src/d.ts'));
  build();
}

console.log('\nPROPOSED CONTENT — judged, never cached:');
{
  const content = "import { b } from './b';\nimport { c } from './c';\nexport const a = b + c;\n";
  const withIt = build({ proposed: { rel: 'src/a.ts', content } });
  ok(edgeKeys(withIt.graph).includes('src/a.ts -> src/c.ts'), 'the proposed content\'s import is in the graph');
  ok(withIt.stats.extracted === 0 && handed.join() === 'src/a.ts', 'only the proposed file is extracted, from the proposal');
  const after = build();
  ok(after.stats.extracted === 0 && !edgeKeys(after.graph).includes('src/a.ts -> src/c.ts'),
     `the next build without it does not see the proposal — the cache holds the disk, not the edit (${edgeKeys(after.graph).length} edges)`);

  const fresh = build({ proposed: { rel: 'src/e.ts', content: "import { a } from './a';\n" } });
  ok(fresh.stats.isNew && fresh.graph.modules.has('src/e.ts') && edgeKeys(fresh.graph).includes('src/e.ts -> src/a.ts'),
     'a proposed file that does not exist yet joins the graph with its imports');
  ok(fresh.stats.cacheValid && fresh.stats.extracted === 0,
     `proposing a new file keeps the cache — keying on it would rebuild every file (${fresh.stats.extracted} extracted)`);
  const next = build();
  ok(next.stats.cacheValid && next.stats.extracted === 0 && !next.graph.modules.has('src/e.ts'),
     `and the next ordinary build still finds its cache valid, without the proposed file (${next.stats.extracted} extracted)`);
}

console.log('\nCYCLES AND UNRESOLVED IMPORTS — computed, since no analyser flagged them:');
{
  put('src/c.ts', "import { a } from './a';\nexport const c = a;\n"); touch('src/c.ts');
  const cyc = build();
  ok(cyc.graph.circular.has('src/c.ts -> src/a.ts') && cyc.graph.circular.has('src/a.ts -> src/b.ts'),
     'every edge of a cycle made on disk is marked as on it');
  ok(cyc.graph.edges.length === 5 && !cyc.graph.circular.has('src/index.ts -> src/a.ts'),
     `an edge into the cycle is not (of ${cyc.graph.edges.length} edges)`);
  put('src/c.ts', "export const c = 1;\n"); touch('src/c.ts');

  const lost = build({ proposed: { rel: 'src/b.ts', content: "import { z } from './missing';\n" } });
  ok(lost.graph.relative >= 1 && lost.graph.unresolved === 1, `an unresolved relative import is counted (${lost.graph.unresolved} of ${lost.graph.relative})`);
}

console.log('\nTYPE-ONLY RECORDS — what runs and what compiled away, as the analyser records them (#605):');
{
  const P2 = path.join(DIR, 'pkg-types');
  const put2 = (rel, text) => { const f = path.join(P2, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  for (const f of ['a', 'b', 'c', 'r', 's']) put2(`src/${f}.ts`, '// fixture\n');
  // [target, the kind that runs, the kind that compiled away] — the TypeScript extractor's shape.
  const shaped = { id: 'shaped@1', configFiles: [], edges: rel => ({ unresolved: 0, edges: {
    'src/a.ts': [['src/b.ts', null, 'import'], ['src/c.ts', 'import', null]],
    // a value re-export beside an `import type` of the same file
    'src/s.ts': [['src/r.ts', 'export', 'import']],
  }[rel] || [] }) };
  const COUNT = { root: 'src', components: { x: { dirs: [''] } }, allowed: [], typeOnlyImports: 'count' };
  const IGNORE = { root: 'src', components: { x: { dirs: [''] } }, allowed: [] };
  const g = S.buildGraph({ pkgDir: P2, design: COUNT, extractor: shaped, cachePath: null }).graph;
  ok(g.edges.length === 3 && g.typeOnly.size === 1 && g.typeOnly.has('src/a.ts -> src/b.ts'),
     `counted: an edge whose only import compiled away is type-only, one that runs is not (got ${[...g.typeOnly].join(', ')})`);
  ok(!g.reexports.has('src/s.ts -> src/r.ts') && !g.typeOnly.has('src/s.ts -> src/r.ts'),
     'counted: a value re-export beside a type import of the same file is a use that runs');
  const i = S.buildGraph({ pkgDir: P2, design: IGNORE, extractor: shaped, cachePath: null }).graph;
  ok(i.edges.length === 2 && !i.adj.get('src/a.ts').has('src/b.ts') && i.reexports.has('src/s.ts -> src/r.ts'),
     `not counted: the compiled-away edge is gone, and the re-export is a re-export again (got ${i.edges.length} edges)`);
  // An unresolved import that compiles away is counted only when types count (#677).
  const broken = { id: 'broken@1', configFiles: [], edges: rel => rel === 'src/a.ts' ? { edges: [['src/c.ts', 'import', null]], unresolved: 0, unresolvedTypes: 1 } : { edges: [], unresolved: 0 } };
  const bi = S.buildGraph({ pkgDir: P2, design: IGNORE, extractor: broken, cachePath: null }).graph;
  const bc = S.buildGraph({ pkgDir: P2, design: COUNT, extractor: broken, cachePath: null }).graph;
  ok(bi.unresolved === 0 && bi.relative === 1 && bc.unresolved === 1 && bc.relative === 2,
     `a broken type-only import is unresolved only when types count (not counted: ${bi.unresolved} of ${bi.relative}; counted: ${bc.unresolved} of ${bc.relative})`);
}

console.log('\nPACKAGES — the bare specifiers a module imports, as the analyser records them (#710):');
{
  const P4 = path.join(DIR, 'pkg-ext');
  const C4 = path.join(DIR, 'cache-ext', 'graph.json');
  const put4 = (rel, text) => { const f = path.join(P4, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  for (const f of ['a', 'b', 'alias']) put4(`src/${f}.ts`, '// fixture\n');
  put4('lib/outside.ts', '// outside the root\n');
  // [specifier, runs, types, target] — target is where it resolved, or null.
  const EXT = {
    'src/a.ts': [['react', 'import', null, null], ['node:fs', 'import', null, null], ['@scope/x/sub', 'import', null, null],
                 ['monaco-editor/esm/vs/x', 'export', null, 'node_modules/monaco-editor/esm/vs/x.js'],
                 ['only-types', null, 'import', null],
                 ['@app/alias', 'import', null, 'src/alias.ts'], ['@app/outside', 'import', null, 'lib/outside.ts']],
  };
  let extCalls = 0;
  const ext = { id: 'ext@1', configFiles: [], edges: rel => { extCalls++; return { edges: rel === 'src/a.ts' ? [['src/b.ts', 'import', null]] : [], externals: EXT[rel] || [], unresolved: 0 }; } };
  const IGNORE = { root: 'src', components: { x: { dirs: [''] } }, allowed: [] };
  const COUNT = { ...IGNORE, typeOnlyImports: 'count' };
  const pk = g => [...(g.externals.get('src/a.ts') || [])].sort().join();
  const g = S.buildGraph({ pkgDir: P4, design: IGNORE, extractor: ext, cachePath: null }).graph;
  ok(pk(g) === '@app/outside,@scope/x,fs,monaco-editor,only-types,react',
     `packages are keyed by package — sub-path cut, node: dropped, a target outside the corpus a package (got ${pk(g)})`);
  const of = x => x.externals.get('src/a.ts') || new Set();
  ok(g.adj.get('src/a.ts').has('src/alias.ts') && of(g).has('react') && !of(g).has('@app/alias'),
     `a bare specifier a path alias resolves INTO the corpus is an edge, not a package (got ${edgeKeys(g).join(', ')})`);
  // A package is recorded whatever the type-only policy: the analyser cannot mark an unresolved
  // package as compiled away, so only a policy both producers can apply keeps them agreeing.
  ok(of(g).has('only-types'), `a type-only package import is a package import even when type-only imports are not counted (got ${pk(g)})`);
  const gc = S.buildGraph({ pkgDir: P4, design: COUNT, extractor: ext, cachePath: null }).graph;
  ok(pk(gc) === pk(g), `and the same packages when they are counted (got ${pk(gc)})`);
  ok(g.unresolved === 0 && g.relative === 1, `bare specifiers never count toward unresolved or relative (${g.unresolved} of ${g.relative})`);

  const bare = { id: 'bare@1', configFiles: [], edges: rel => ({ edges: rel === 'src/a.ts' ? [['src/b.ts', 'import', null]] : [], unresolved: 0 }) };
  let bg;
  try { bg = S.buildGraph({ pkgDir: P4, design: IGNORE, extractor: bare, cachePath: null }).graph; } catch (e) { bg = { threw: e.message }; }
  ok(bg.externals && bg.externals.size === 0 && bg.edges.length === 1,
     `an extractor that omits externals still builds, with no packages (got ${bg.threw || bg.edges.length + ' edges'})`);

  const proposed = S.buildGraph({ pkgDir: P4, design: IGNORE, extractor: ext, cachePath: null,
    proposed: { rel: 'src/b.ts', content: '// any\n' } }).graph;
  ok(pk(proposed) === pk(g), 'the proposed file\'s neighbours keep their packages');

  // A cache in the old format: key without a format, entries without externals. It must
  // rebuild — read as valid, it would say "this package imports nothing".
  const crypto = require('crypto');
  const files = S.listCorpus(P4, IGNORE);
  const oldKey = crypto.createHash('sha1').update(JSON.stringify({ extractor: ext.id, config: [], files })).digest('hex');
  const st = rel => { const s = fs.statSync(path.join(P4, rel)); return { mtimeMs: s.mtimeMs, size: s.size }; };
  fs.mkdirSync(path.dirname(C4), { recursive: true });
  fs.writeFileSync(C4, JSON.stringify({ key: oldKey, files: Object.fromEntries(files.map(f => [f, { ...st(f), edges: f === 'src/a.ts' ? [['src/b.ts', 'import', null]] : [], unresolved: 0, unresolvedTypes: 0 }])) }));
  extCalls = 0;
  const old = S.buildGraph({ pkgDir: P4, design: IGNORE, extractor: ext, cachePath: C4 });
  ok(!old.stats.cacheValid && extCalls === files.length && pk(old.graph) === pk(g),
     `a cache written before packages were recorded is rebuilt, not read as "no packages" (valid ${old.stats.cacheValid}, ${extCalls} extracted, got ${pk(old.graph)})`);
  extCalls = 0;
  const warm = S.buildGraph({ pkgDir: P4, design: IGNORE, extractor: ext, cachePath: C4 });
  ok(warm.stats.cacheValid && extCalls === 0 && pk(warm.graph) === pk(g),
     `the rebuilt cache is read back with its packages (valid ${warm.stats.cacheValid}, ${extCalls} extracted, got ${pk(warm.graph)})`);
}

console.log('\nAGREEMENT — the two graphs compared on packages too (#710):');
{
  const G = require(path.join(__dirname, '..', 'scripts', 'structure-guard.js'));
  const mk = pkgs => ({ modules: new Set(['src/a.ts']), edges: [], reexports: new Set(), typeOnly: new Set(), circular: new Set(),
                        externals: new Map([['src/a.ts', new Set(pkgs)]]) });
  const same = G.compareGraphs(mk(['react', 'fs']), mk(['fs', 'react']));
  ok(same.agree && same.count === 0, `the same packages agree (count ${same.count})`);
  const differ = G.compareGraphs(mk(['react', 'fs']), mk(['react']));
  ok(!differ.agree && differ.count === 1 && differ.diff.externals.onlyAnalyser.join() === 'src/a.ts -> fs' && differ.diff.externals.onlyHook.length === 0,
     `one package missing from the package graph is one disagreement, named (got ${JSON.stringify(differ.diff.externals)})`);
  const extra = G.compareGraphs(mk([]), mk(['react']));
  ok(!extra.agree && extra.diff.externals.onlyHook.join() === 'src/a.ts -> react', 'one only the package graph has is named on its side');
}

console.log('\nTHE TYPESCRIPT EXTRACTOR ON REAL SOURCE — run when STRUCTURE_TS_FROM names a directory TypeScript 5 resolves from:');
{
  const from = process.env.STRUCTURE_TS_FROM;
  let tsDir = null;
  try { tsDir = from && path.dirname(require.resolve('typescript/package.json', { paths: [from] })); } catch { tsDir = null; }
  if (!tsDir) console.log(`  – NOT MEASURED here: ${from ? `no TypeScript resolvable from ${from}` : 'STRUCTURE_TS_FROM is not set'} (the agreement on a real package is the witness)`);
  else {
    const P3 = path.join(DIR, 'pkg-ts');
    const put3 = (rel, text) => { const f = path.join(P3, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
    fs.mkdirSync(path.join(P3, 'node_modules'), { recursive: true });
    fs.symlinkSync(tsDir, path.join(P3, 'node_modules', 'typescript'));
    put3('tsconfig.json', JSON.stringify({ compilerOptions: { target: 'ES2020', module: 'ESNext', moduleResolution: 'bundler', strict: true } }));
    put3('src/t.ts', 'export interface T { t: number }\n');
    put3('src/u.ts', 'export interface U { u: number }\nexport const unused = 1;\n');
    put3('src/v.ts', 'export const v = 1;\n');
    put3('src/q.ts', 'export const q = 1;\n');
    put3('src/r.ts', 'export interface S { s: number }\nexport const r = 1;\n');
    put3('src/a.ts', "import type { T } from './t';\nimport { U } from './u';\nimport { v } from './v';\n" +
                     "type Q = typeof import('./q');\nexport const x: T = { t: v };\nexport let y: U | Q | undefined;\n");
    put3('src/s.ts', "import type { S } from './r';\nexport type { S } from './r';\nexport { r } from './r';\nexport let z: S | undefined;\n");
    const ex = S.tsExtractor(P3);
    const got = rel => Object.fromEntries(ex.edges(rel, fs.readFileSync(path.join(P3, rel), 'utf8')).edges.map(([t, run, type]) => [t, [run, type]]));
    const a = got('src/a.ts'), sR = got('src/s.ts');
    ok(!ex.notMeasured && /\+types\+externals\+forms\+globals\+defines\+exports$/.test(ex.id), `the extractor runs on TypeScript ${ex.id} and names that edges carry type-only marks, packages, the forms of #726, global accesses (#801), top-level definitions (#794) and exports (#649)`);
    ok(JSON.stringify(a['src/t.ts']) === '[null,"import"]', `\`import type\` compiled away (got ${JSON.stringify(a['src/t.ts'])})`);
    ok(JSON.stringify(a['src/u.ts']) === '[null,"import"]', `an import whose names are only used as types compiled away (got ${JSON.stringify(a['src/u.ts'])})`);
    ok(JSON.stringify(a['src/q.ts']) === '[null,"import"]', `\`typeof import('./q')\` in a type is a compiled-away use (got ${JSON.stringify(a['src/q.ts'])})`);
    ok(JSON.stringify(a['src/v.ts']) === '["import",null]', `a value import runs, and nothing of it compiled away (got ${JSON.stringify(a['src/v.ts'])})`);
    ok(JSON.stringify(sR['src/r.ts']) === '["export","import"]',
       `a value re-export runs, beside a compiled-away use of the same file (got ${JSON.stringify(sR['src/r.ts'])})`);
    put3('src/w.ts', "import type { Gone } from './gone';\nimport { nope } from './nope';\nexport let w: Gone | undefined;\nexport const n = nope;\n");
    const w = ex.edges('src/w.ts', fs.readFileSync(path.join(P3, 'src/w.ts'), 'utf8'));
    ok(w.unresolved === 1 && w.unresolvedTypes === 1,
       `a broken import that runs and a broken one that compiled away are counted apart (got ${w.unresolved} and ${w.unresolvedTypes})`);
    put3('src/p.ts', "import React from 'react';\nimport { readFileSync } from 'node:fs';\nimport type { X } from 'pkg';\n" +
                     "import { s } from '@scope/x/sub';\nexport const all = [React, readFileSync, s];\nexport let t: X | undefined;\n");
    const p = ex.edges('src/p.ts', fs.readFileSync(path.join(P3, 'src/p.ts'), 'utf8'));
    const shown = JSON.stringify(p.externals);
    ok(shown === '[["react","import",null,null],["node:fs","import",null,null],["pkg",null,"import",null],["@scope/x/sub","import",null,null]]' &&
       p.unresolved === 0 && p.unresolvedTypes === 0,
       `bare specifiers come out as packages, the type-only one marked compiled away, none counted unresolved (got ${shown})`);

    // THE FORMS OF #726, each read the way dependency-cruiser 17.4.3 records it (observed on a fixture,
    // 2026-11-03, TypeScript 5.9.3, tsPreCompilationDeps "specify").
    const all = (ex2, pkg, rel) => ex2.edges(rel, fs.readFileSync(path.join(pkg, rel), 'utf8'));
    const byTarget = r => Object.fromEntries(r.edges.map(([t, run, type]) => [t, [run, type]]));
    // `import x = require('…')`: under an ESM module setting the analyser marks every one
    // pre-compilation-only, value use or not — TypeScript drops the form from ESM output.
    const EQ = "import fs = require('fs');\nimport rel = require('./v');\nimport T = require('./t');\n" +
               "export const e = [fs, rel];\nexport let t: T.T | undefined;\n";
    put3('src/eq.ts', EQ);
    const eq = all(ex, P3, 'src/eq.ts'), eqE = byTarget(eq);
    ok(JSON.stringify(eqE['src/v.ts']) === '[null,"import"]' && JSON.stringify(eqE['src/t.ts']) === '[null,"import"]' &&
       JSON.stringify(eq.externals) === '[["fs",null,"import",null]]',
       `\`import x = require\` is read, and under module ESNext compiled away, value use or not (got ${JSON.stringify(eqE)} ${JSON.stringify(eq.externals)})`);
    // Under CommonJS it compiles to a require that runs when its name is a value — and only then.
    const P4 = path.join(DIR, 'pkg-cjs');
    fs.mkdirSync(path.join(P4, 'node_modules'), { recursive: true });
    fs.symlinkSync(tsDir, path.join(P4, 'node_modules', 'typescript'));
    for (const f of ['src/t.ts', 'src/v.ts']) { fs.mkdirSync(path.join(P4, 'src'), { recursive: true }); fs.copyFileSync(path.join(P3, f), path.join(P4, f)); }
    fs.writeFileSync(path.join(P4, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2020', module: 'commonjs', moduleResolution: 'node10', strict: true } }));
    fs.writeFileSync(path.join(P4, 'src/eq.ts'), EQ);
    const exC = S.tsExtractor(P4);
    const eqC = all(exC, P4, 'src/eq.ts'), eqCE = byTarget(eqC);
    ok(JSON.stringify(eqCE['src/v.ts']) === '["import",null]' && JSON.stringify(eqC.externals) === '[["fs","import",null,null]]',
       `under module commonjs, a value \`import x = require\` runs (got ${JSON.stringify(eqCE['src/v.ts'])} ${JSON.stringify(eqC.externals)})`);
    ok(JSON.stringify(eqCE['src/t.ts']) === '[null,"import"]',
       `and one whose name is only a type still compiles away (got ${JSON.stringify(eqCE['src/t.ts'])})`);

    // Triple-slash references: compiled-away uses, though the output keeps them as comments.
    put3('src/refs.ts', '/// <reference path="./t.ts" />\n/// <reference path="./v" />\n/// <reference types="node" />\n' +
                        '/// <reference lib="es2020" />\n/// <reference path="./gone.ts" />\nexport { v } from \'./v\';\n');
    const refs = all(ex, P3, 'src/refs.ts'), refsE = byTarget(refs);
    ok(JSON.stringify(refsE['src/t.ts']) === '[null,"import"]',
       `\`/// <reference path>\` is a compiled-away use of the file (got ${JSON.stringify(refsE['src/t.ts'])})`);
    ok(JSON.stringify(refsE['src/v.ts']) === '["export","import"]',
       `a path given without its extension resolves, and keeps its own record beside a re-export of the same file (got ${JSON.stringify(refsE['src/v.ts'])})`);
    ok(JSON.stringify(refs.externals) === '[["node",null,"import",null]]',
       `\`/// <reference types>\` is a compiled-away package import; \`lib\` records nothing (got ${JSON.stringify(refs.externals)})`);
    ok(refs.unresolved === 0 && refs.unresolvedTypes === 1 && Object.keys(refsE).length === 2,
       `a reference to a missing file is a broken compiled-away import (got ${refs.unresolved}/${refs.unresolvedTypes}, ${Object.keys(refsE).join(', ')})`);
    // A declaration file is read from its source alone, all of it compiled away.
    put3('src/decl.d.ts', '/// <reference types="node" />\nimport type { T } from \'./t\';\nimport { v } from \'./v\';\nexport declare const d: [T, typeof v];\n');
    const decl = all(ex, P3, 'src/decl.d.ts'), declE = byTarget(decl);
    ok(JSON.stringify(declE) === '{"src/t.ts":[null,"import"],"src/v.ts":[null,"import"]}' && JSON.stringify(decl.externals) === '[["node",null,"import",null]]',
       `a declaration file's imports and references are read, none of them run (got ${JSON.stringify(declE)} ${JSON.stringify(decl.externals)})`);

    // A workspace package linked into node_modules that lands in the corpus is an edge, by its
    // path, as the analyser judges it; a library installed in node_modules stays a package.
    put3('src/wspkg/package.json', JSON.stringify({ name: '@ws/pkg', main: 'index.ts', types: 'index.ts' }));
    put3('src/wspkg/index.ts', 'export const ws = 1;\n');
    fs.mkdirSync(path.join(P3, 'node_modules', '@ws'), { recursive: true });
    fs.symlinkSync('../../src/wspkg', path.join(P3, 'node_modules', '@ws', 'pkg'));
    put3('node_modules/reallib/package.json', JSON.stringify({ name: 'reallib', types: 'index.d.ts' }));
    put3('node_modules/reallib/index.d.ts', 'export declare const real: number;\n');
    put3('src/ws.ts', "import { ws } from '@ws/pkg';\nimport { real } from 'reallib';\nexport const w = [ws, real];\n");
    const wsx = all(ex, P3, 'src/ws.ts');
    ok(JSON.stringify(wsx.externals) === '[["@ws/pkg","import",null,"src/wspkg/index.ts"],["reallib","import",null,"node_modules/reallib/index.d.ts"]]',
       `a linked workspace package is handed on with its real path, a library with its node_modules one (got ${JSON.stringify(wsx.externals)})`);
    const wsG = S.buildGraph({ pkgDir: P3, design, extractor: ex, cachePath: null }).graph;
    ok(edgeKeys(wsG).includes('src/ws.ts -> src/wspkg/index.ts') && [...(wsG.externals.get('src/ws.ts') || [])].join() === 'reallib',
       `so the rules make the linked one an edge and the library a package (got ${[...(wsG.externals.get('src/ws.ts') || [])].join()})`);
  }
}

console.log('\nNOT MEASURED — an extractor that cannot run says so:');
{
  // Caught, so that a builder which ignored the refusal and went on to call an extractor that
  // has no `edges` reddens THIS assertion by name rather than crashing the file mid-run.
  let r;
  try { r = S.buildGraph({ pkgDir: PKG, design, extractor: { notMeasured: 'no TypeScript here' }, cachePath: CACHE }); }
  catch (e) { r = { threw: e.message }; }
  ok(r.notMeasured === 'no TypeScript here' && !r.graph, `the reason is returned, and no graph pretends to exist (got ${JSON.stringify(r.threw ? { threw: r.threw } : Object.keys(r))})`);
  const ts = S.tsExtractor(PKG);
  ok(typeof ts.notMeasured === 'string' && /TypeScript/.test(ts.notMeasured),
     `with no TypeScript resolvable from the package, the default extractor is not measured (got ${JSON.stringify(ts.notMeasured || ts.id)})`);
}

console.log('\nA NAMED EXTRACTOR — the contract a registry entry can point at:');
{
  const mod = path.join(DIR, 'extractor.js');
  fs.writeFileSync(mod, "module.exports = { create: (pkgDir, entry) => ({ id: 'named@' + entry.tag, configFiles: [], edges: () => ({ edges: [], unresolved: 0 }) }) };\n");
  const ex = S.loadExtractor({ extractor: mod, tag: '7' }, PKG);
  ok(ex.id === 'named@7', 'an entry naming an extractor module gets that extractor, with the entry passed through');
  ok(typeof S.loadExtractor({}, PKG).notMeasured === 'string', 'an entry naming none gets the TypeScript default');
}

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* best effort */ }

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
