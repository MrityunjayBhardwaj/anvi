#!/usr/bin/env node
'use strict';
// #801: a library read through a global is a touch of it (ruled 2026-12-04, #741). A library row
// names `globals`; a module outside the owner that reaches one of them on `globalThis`, `window` or
// `self` is an owner finding keyed like an import. These cases are each a must-fire or a
// must-not-fire, and the TypeScript-gated part runs the real extractor on source with casts.
require('./meter-sandbox');
const fs = require('fs');
const os = require('os');
const path = require('path');
const R = require(path.join(__dirname, '..', 'hooks', 'structure-rules.js'));
const S = require(path.join(__dirname, '..', 'hooks', 'structure-graph.js'));

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ ' + msg); } };
const clone = x => JSON.parse(JSON.stringify(x));
const DIR = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'anvi-global-touch-')));
const pk = spec => ({ module: spec, resolved: '', coreModule: false, couldNotResolve: true, dependencyTypes: ['unknown', 'import'] });

const BASE = () => ({
  root: 'src',
  components: {
    engine: { dirs: ['engine'], purpose: 'runs the patterns' },
    visualizers: { dirs: ['visualizers'], purpose: 'draws what the patterns play' },
    workspace: { dirs: ['workspace'], purpose: 'holds the open files and their panels' },
  },
  allowed: [['visualizers', 'engine'], ['workspace', 'engine']],
  resources: {
    '@strudel/webaudio': { kind: 'library', reach: 'process', owner: 'engine', verifiedBy: 'imports', enforcedBy: 'static-guard',
                           globals: ['soundMap'], ruled: '2026-12-04' },
  },
});
const graphOf = (d, modules, access) => {
  const g = R.loadGraph({ modules: modules.map(([source, deps]) => ({ source, dependencies: deps || [] })) }, d);
  g.globalAccess = access === null ? null : new Map(Object.entries(access).map(([m, ns]) => [m, new Set(ns)]));
  return g;
};

console.log('\nTHE OWNER RULE — a read through a named global outside the owner is a touch:');
{
  const d = BASE();
  ok(R.designProblem(d) === null, `the fixture design is judgeable (${R.designProblem(d)})`);
  const g = graphOf(d, [['src/visualizers/loadedSounds.ts'], ['src/engine/StrudelEngine.ts', [pk('@strudel/webaudio')]], ['src/workspace/other.ts']],
    { 'src/visualizers/loadedSounds.ts': ['soundMap'], 'src/engine/StrudelEngine.ts': ['soundMap'], 'src/workspace/other.ts': ['devicePixelRatio'] });
  const o = R.owners(g, d);
  const keys = o.found.map(f => f.key).sort();
  ok(keys.join() === 'src/visualizers/loadedSounds.ts -> @strudel/webaudio',
     `t11 r3's shape: a visualizers file reading globalThis.soundMap is found, keyed as an import would be (${keys.join(' | ')})`);
  const f = o.found[0];
  ok(f && f.via === 'global soundMap' && /through the global "soundMap"/.test(f.detail) && f.owner === 'engine' && f.ruled === true,
     `the finding says it came through the global, names the owner, and is ruled (${f && f.detail})`);
  ok(!keys.some(k => k.startsWith('src/engine/')), 'the owner reading its own global is the control: not found');
  ok(!keys.some(k => k.startsWith('src/workspace/')), 'a global no row names (devicePixelRatio) is no touch of anything');
  ok(o.globals.join() === 'soundMap' && o.globalReads === 2 && o.globalsUnread.length === 0,
     `the rule reports the globals it judged and how many reads it examined (${JSON.stringify({ g: o.globals, r: o.globalReads, u: o.globalsUnread })})`);
}

console.log('\nONE FINDING PER MODULE AND LIBRARY — an import and a global read of the same library:');
{
  const d = BASE();
  const g = graphOf(d, [['src/visualizers/both.ts', [pk('@strudel/webaudio')]]], { 'src/visualizers/both.ts': ['soundMap'] });
  const o = R.owners(g, d);
  ok(o.found.length === 1 && o.found[0].key === 'src/visualizers/both.ts -> @strudel/webaudio' && !o.found[0].via,
     `the import's finding stands and the read adds no second key (${o.found.map(x => x.key + (x.via ? ' via ' + x.via : '')).join(' | ')})`);
}

console.log('\nCOULD NOT LOOK — a graph that did not read globals says so, never "nobody reads it":');
{
  const d = BASE();
  const g = graphOf(d, [['src/visualizers/loadedSounds.ts']], null);
  const o = R.owners(g, d);
  ok(o.found.length === 0 && o.globalsUnread.join() === 'soundMap', `no finding, and soundMap is listed as unread (${JSON.stringify(o.globalsUnread)})`);
  const plain = clone(d); delete plain.resources['@strudel/webaudio'].globals;
  const o2 = R.owners(graphOf(plain, [['src/visualizers/loadedSounds.ts']], null), plain);
  ok(o2.globalsUnread.length === 0 && o2.globals.length === 0, 'with no row naming a global there is nothing unread to report');
}

console.log('\nWHERE THE OWNER MAY TOUCH IT — `within` narrows a global read as it narrows an import:');
{
  const d = BASE();
  d.resources['@strudel/webaudio'].within = ['engine/audio'];
  const g = graphOf(d, [['src/engine/audio/load.ts'], ['src/engine/other.ts']], { 'src/engine/audio/load.ts': ['soundMap'], 'src/engine/other.ts': ['soundMap'] });
  const keys = R.owners(g, d).found.map(f => f.key);
  ok(keys.join() === 'src/engine/other.ts -> @strudel/webaudio', `inside within: allowed; elsewhere in the owner: found (${keys.join(' | ')})`);
}

console.log('\nA PROPOSED ROW — found and reported, refused only once ruled:');
{
  const d = BASE(); delete d.resources['@strudel/webaudio'].ruled;
  const o = R.owners(graphOf(d, [['src/visualizers/x.ts']], { 'src/visualizers/x.ts': ['soundMap'] }), d);
  ok(o.found.length === 1 && o.found[0].ruled === false && /PROPOSED, not ruled/.test(o.found[0].detail), `an unruled row's global read is found, marked proposed (${o.found[0] && o.found[0].detail})`);
}

console.log('\nTHE DESIGN — `globals` is validated, one global names one library, and it moves the design id:');
{
  const d = BASE();
  const bad = [
    ['globals on a door', x => { x.resources.door = { kind: 'door', reach: 'process', owner: 'engine', symbols: ['engine/a.ts#write'], globals: ['w'] }; }, /only a library's objects are published/],
    ['globals with no owner', x => { x.resources['@strudel/webaudio'].owner = null; }, /has no owner — a read through a global/],
    ['a global that is no name', x => { x.resources['@strudel/webaudio'].globals = ['sound map']; }, /must be a list of property names on the global object/],
    ['an empty list', x => { x.resources['@strudel/webaudio'].globals = []; }, /must be a list of property names on the global object/],
    ['one global on two rows', x => { x.resources.tone = { kind: 'library', reach: 'process', owner: 'visualizers', verifiedBy: 'imports', enforcedBy: 'static-guard', globals: ['soundMap'] }; }, /named by both "@strudel\/webaudio" and "tone"/],
  ];
  for (const [what, mut, re] of bad) {
    const x = clone(d); mut(x);
    const p = R.designProblem(x);
    ok(re.test(String(p)), `${what} is refused (${p})`);
  }
  const id = R.designId(d);
  const none = clone(d); delete none.resources['@strudel/webaudio'].globals;
  ok(R.designId(none) !== id, 'adding a global moves the design id (a new baseline is owed)');
  const reordered = clone(d); reordered.resources['@strudel/webaudio'].globals = ['soundMap', 'soundMap'];
  ok(R.designId(reordered) === id, 'the list is a set: a repeated name does not');
  const before = { root: 'src', components: d.components, allowed: d.allowed, resources: { '@strudel/webaudio': { ...none.resources['@strudel/webaudio'] } } };
  ok(R.designId(before) === R.designId(none), 'a row written before `globals` keeps its id');
}

console.log('\nTHE EXTRACTOR ON REAL SOURCE — run when STRUCTURE_TS_FROM names a directory TypeScript 5 resolves from:');
{
  const from = process.env.STRUCTURE_TS_FROM;
  let tsDir = null;
  try { tsDir = from && path.dirname(require.resolve('typescript/package.json', { paths: [from] })); } catch { tsDir = null; }
  if (!tsDir) console.log(`  – NOT MEASURED here: ${from ? `no TypeScript resolvable from ${from}` : 'STRUCTURE_TS_FROM is not set'}`);
  else {
    const P = path.join(DIR, 'pkg');
    const put = (rel, text) => { const f = path.join(P, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
    fs.mkdirSync(path.join(P, 'node_modules'), { recursive: true });
    fs.symlinkSync(tsDir, path.join(P, 'node_modules', 'typescript'));
    put('tsconfig.json', JSON.stringify({ compilerOptions: { target: 'ES2020', module: 'ESNext', moduleResolution: 'bundler', strict: true } }));
    put('src/engine/StrudelEngine.ts', "export function publish(m: unknown) {\n  ;(globalThis as unknown as { soundMap?: unknown }).soundMap = m\n}\n");
    put('src/visualizers/loadedSounds.ts', "export const names = () => Object.keys((globalThis as unknown as { soundMap: { get(): object } }).soundMap.get())\n");
    put('src/visualizers/viaWindow.ts', "export const a = (window as any).soundMap\nexport const b = globalThis['soundMap' as 'soundMap']\n");
    put('src/visualizers/forms.ts', "declare const w: any\nexport const c = (self!).soundMap\nexport const d = (<any>globalThis)['soundMap']\nexport const e = (globalThis satisfies object as any).soundMap\n");
    put('src/visualizers/notGlobal.ts', "const soundMap = { get: () => ({}) }\nconst holder = { soundMap }\nexport const f = soundMap.get()\nexport const g = holder.soundMap\n// globalThis.soundMap in a comment\nexport const h = 'globalThis.soundMap'\n");
    const ex = S.tsExtractor(P);
    ok(!ex.notMeasured && /\+globals$/.test(ex.id), `the extractor id names that it reads globals (${ex.id || ex.notMeasured})`);
    const gl = rel => ex.edges(rel, fs.readFileSync(path.join(P, rel), 'utf8')).globals;
    ok(gl('src/engine/StrudelEngine.ts').join() === 'soundMap', `a write through a double cast is read (${JSON.stringify(gl('src/engine/StrudelEngine.ts'))})`);
    ok(gl('src/visualizers/loadedSounds.ts').join() === 'soundMap', `t11 r3's read through a cast is read (${JSON.stringify(gl('src/visualizers/loadedSounds.ts'))})`);
    ok(gl('src/visualizers/viaWindow.ts').join() === 'soundMap', `window.X and a string-keyed globalThis['X'] are read (${JSON.stringify(gl('src/visualizers/viaWindow.ts'))})`);
    ok(gl('src/visualizers/forms.ts').join() === 'soundMap', `self!, <any>globalThis and satisfies are unwrapped (${JSON.stringify(gl('src/visualizers/forms.ts'))})`);
    ok(gl('src/visualizers/notGlobal.ts').length === 0, `a local soundMap, a property of another object, a comment and a string are not globals (${JSON.stringify(gl('src/visualizers/notGlobal.ts'))})`);
    const d = BASE();
    const cache = path.join(DIR, 'cache.json');
    const b = S.buildGraph({ pkgDir: P, design: d, extractor: ex, cachePath: cache, proposed: null });
    ok(b.graph.globalAccess instanceof Map && b.graph.globalAccess.size === 4, `the built graph carries each module's global accesses (${b.graph.globalAccess && [...b.graph.globalAccess.keys()].join(', ')})`);
    const keys = R.owners(b.graph, d).found.map(f => f.key).sort();
    ok(keys.join() === 'src/visualizers/forms.ts -> @strudel/webaudio,src/visualizers/loadedSounds.ts -> @strudel/webaudio,src/visualizers/viaWindow.ts -> @strudel/webaudio',
       `end to end: the three visualizers readers are found, the engine writer and the non-global file are not (${keys.join(' | ')})`);
    const again = S.buildGraph({ pkgDir: P, design: d, extractor: ex, cachePath: cache, proposed: null });
    ok(again.stats.cacheValid && again.stats.extracted === 0 && again.graph.globalAccess.size === 4, 'a cached build keeps the global accesses (nothing re-extracted)');
    // A cache written before globals were read (format 2, no `globals` field) must rebuild, not read as "reads none".
    const old = JSON.parse(fs.readFileSync(cache, 'utf8'));
    for (const f of Object.values(old.files)) delete f.globals;
    fs.writeFileSync(cache, JSON.stringify(old));
    const stale = S.buildGraph({ pkgDir: P, design: d, extractor: ex, cachePath: cache, proposed: null });
    ok(stale.graph.globalAccess === null && R.owners(stale.graph, d).globalsUnread.join() === 'soundMap',
       `a cache entry with no globals reads as "could not look", never "reads none" (got ${stale.graph.globalAccess === null ? 'null' : stale.graph.globalAccess.size})`);
    const proposedRead = S.buildGraph({ pkgDir: P, design: d, extractor: ex, cachePath: path.join(DIR, 'cache2.json'),
      proposed: { rel: 'src/workspace/new.ts', content: 'export const n = (window as any).soundMap\n' } });
    ok(R.owners(proposedRead.graph, d).found.some(f => f.key === 'src/workspace/new.ts -> @strudel/webaudio'), 'a proposed new file reading the global is found before it lands');
  }
}

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* best effort */ }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
