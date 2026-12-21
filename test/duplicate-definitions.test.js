#!/usr/bin/env node
'use strict';
// #794 (owner's ruling 2026-12-18): the refusal judges touches of owned resources; a copied
// function or a second registry imports nothing owned, so it is TOLD, never refused. A top-level
// name an edit ADDS that a module of another component already defines prints a notice naming its
// homes. Each case is a must-fire or a must-not; the TypeScript-gated part runs the real extractor
// on the three stave sprawl shapes (a second noteToMidi, a second registerEditor).
require('./meter-sandbox');
const fs = require('fs');
const os = require('os');
const path = require('path');
const R = require(path.join(__dirname, '..', 'hooks', 'structure-rules.js'));
const S = require(path.join(__dirname, '..', 'hooks', 'structure-graph.js'));

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ ' + msg); } };
const DIR = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'anvi-dup-defs-')));

const DESIGN = {
  root: 'src',
  components: { engine: { dirs: ['engine'] }, visualEdit: { dirs: ['visualEdit'] }, codeView: { dirs: ['codeView'] } },
  allowed: [['visualEdit', 'engine']],
};
const graphOf = (defs, before) => ({ definitions: new Map(Object.entries(defs).map(([f, n]) => [f, new Set(n)])), definedBefore: before === undefined ? undefined : before && new Set(before) });

console.log('\nTHE RULE — a name the edit adds that another component defines:');
{
  const g = graphOf({
    'src/engine/midi.ts': ['noteToMidi', 'midiToNote'],
    'src/codeView/editorRegistry.ts': ['registerEditor'],
    'src/visualEdit/panel.ts': ['noteToMidi', 'registerEditor', 'render'],
    'src/visualEdit/other.ts': ['render'],
    'stray/loose.ts': ['render'],
  }, ['render']);
  const r = R.duplicateDefinitions(g, DESIGN, 'src/visualEdit/panel.ts');
  ok(r.added.join() === 'noteToMidi,registerEditor', `only the names the edit adds are read (${r.added.join(', ')})`);
  ok(r.dups.length === 2 && r.dups[0].name === 'noteToMidi' && r.dups[0].homes.map(h => `${h.file}:${h.component}`).join() === 'src/engine/midi.ts:engine' &&
     r.dups[1].name === 'registerEditor' && r.dups[1].homes[0].component === 'codeView' && r.dups[0].component === 'visualEdit',
     `a second noteToMidi and a second registerEditor each name their home (${r.dups.map(d => `${d.name} → ${d.homes.map(h => h.file).join('+')}`).join('; ')})`);
  // Must-not: render was already in the file — keeping it is no new copy, though another file has one.
  ok(!r.dups.some(d => d.name === 'render'), 'must-not: a name the file already defined on disk is not said again');
  // Must-not: a copy inside the same component is not an ownership question.
  const same = R.duplicateDefinitions(graphOf({ 'src/visualEdit/a.ts': ['helper'], 'src/visualEdit/b.ts': ['helper'] }, []), DESIGN, 'src/visualEdit/b.ts');
  ok(same.added.join() === 'helper' && same.dups.length === 0, 'must-not: a copy inside one component is not said');
  // Must-not: a module in no component is no home.
  const loose = R.duplicateDefinitions(graphOf({ 'stray/x.ts': ['helper'], 'src/engine/e.ts': ['helper'] }, []), DESIGN, 'src/engine/e.ts');
  ok(loose.dups.length === 0, 'must-not: a definition in a file no component claims is not a home');
  // A new file: everything it defines is added.
  const fresh = R.duplicateDefinitions(graphOf({ 'src/engine/midi.ts': ['noteToMidi'], 'src/codeView/n.ts': ['noteToMidi'] }, []), DESIGN, 'src/codeView/n.ts');
  ok(fresh.dups.length === 1 && fresh.dups[0].homes[0].file === 'src/engine/midi.ts', 'a new file defining a name with a home elsewhere is said');
  // Several homes are all named, sorted.
  const many = R.duplicateDefinitions(graphOf({ 'src/engine/a.ts': ['clamp'], 'src/codeView/b.ts': ['clamp'], 'src/visualEdit/c.ts': ['clamp'] }, []), DESIGN, 'src/visualEdit/c.ts');
  ok(many.dups[0].homes.map(h => h.file).join() === 'src/codeView/b.ts,src/engine/a.ts', `every other component's home is named (${many.dups[0].homes.map(h => h.file).join(', ')})`);
  // Disk version unreadable (null): every name counts as added — the notice errs toward speaking.
  const unread = R.duplicateDefinitions(graphOf({ 'src/engine/a.ts': ['clamp'], 'src/codeView/b.ts': ['clamp'] }, null), DESIGN, 'src/codeView/b.ts');
  ok(unread.dups.length === 1, 'a disk version that could not be read counts every name as added');
  // A caller that knows the before set another way (the after-shell pass reads it from the cache, #824).
  const given = R.duplicateDefinitions(graphOf({ 'src/engine/a.ts': ['clamp'], 'src/codeView/b.ts': ['clamp'] }, []), DESIGN, 'src/codeView/b.ts', new Set(['clamp']));
  const notGiven = R.duplicateDefinitions(graphOf({ 'src/engine/a.ts': ['clamp'], 'src/codeView/b.ts': ['clamp'] }, ['clamp']), DESIGN, 'src/codeView/b.ts', new Set());
  ok(given.dups.length === 0 && notGiven.dups.length === 1, 'a before set the caller passes wins over the graph\'s own, both ways');
  // Could not look: no definitions in the graph.
  const blind = R.duplicateDefinitions({ definitions: null }, DESIGN, 'src/engine/a.ts');
  ok(typeof blind.notMeasured === 'string' && !blind.dups, `a graph without definitions says it could not look, never "no copy" (${blind.notMeasured})`);
}

console.log('\nTHE EXTRACTOR ON REAL SOURCE — run when STRUCTURE_TS_FROM names a directory TypeScript 5 resolves from:');
{
  const from = process.env.STRUCTURE_TS_FROM;
  let tsDir = null;
  try { tsDir = from && path.dirname(require.resolve('typescript/package.json', { paths: [from] })); } catch { tsDir = null; }
  if (!tsDir) console.log(`  – SKIPPED 7 cases, NOT MEASURED here: ${from ? `no TypeScript resolvable from ${from}` : 'STRUCTURE_TS_FROM is not set'}`);
  else {
    const P = path.join(DIR, 'pkg');
    const put = (rel, text) => { const f = path.join(P, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
    fs.mkdirSync(path.join(P, 'node_modules'), { recursive: true });
    fs.symlinkSync(tsDir, path.join(P, 'node_modules', 'typescript'));
    put('tsconfig.json', JSON.stringify({ compilerOptions: { target: 'ES2020', module: 'ESNext', moduleResolution: 'bundler', strict: true } }));
    put('src/engine/midi.ts', 'export function noteToMidi(n: string): number { return n.length }\nexport const midiToNote = (m: number) => String(m)\nexport const A4 = 69\n');
    put('src/codeView/editorRegistry.ts', 'const editors = new Map<string, unknown>()\nexport function registerEditor(id: string, e: unknown) { editors.set(id, e) }\nexport class EditorHost {}\n');
    put('src/visualEdit/shapes.ts', [
      'export function overload(a: string): void',
      'export function overload(a: unknown) {}',
      'declare function ambient(): void',
      'export default function () {}',
      'function outer() { function inner() {} return inner }',
      'const notAFn = 3, alsoFn = function () {}, cls = class {}',
      'export { outer, notAFn, alsoFn, cls }',
    ].join('\n') + '\n');
    put('src/visualEdit/types.d.ts', 'export declare function noteToMidi(n: string): number\nexport class Ghost {}\nexport const ghostFn: () => void\n');
    const ex = S.tsExtractor(P);
    ok(!ex.notMeasured && /\+defines\b/.test(ex.id), `the extractor id names that it reads definitions (${ex.id || ex.notMeasured})`);
    const defs = rel => ex.edges(rel, fs.readFileSync(path.join(P, rel), 'utf8')).defines;
    ok(defs('src/engine/midi.ts').join() === 'midiToNote,noteToMidi', `a function and an arrow are definitions; a constant is not (${defs('src/engine/midi.ts').join(', ')})`);
    ok(defs('src/codeView/editorRegistry.ts').join() === 'EditorHost,registerEditor', `a class and a function are; the registry Map itself is not (${defs('src/codeView/editorRegistry.ts').join(', ')})`);
    ok(defs('src/visualEdit/shapes.ts').join() === 'alsoFn,cls,outer,overload',
       `overloads count once, ambient and anonymous default are left out, nested functions are not top level (${defs('src/visualEdit/shapes.ts').join(', ')})`);
    ok(defs('src/visualEdit/types.d.ts').length === 0, `a declaration file defines nothing that runs, a class written without declare included (${JSON.stringify(defs('src/visualEdit/types.d.ts'))})`);
    // End to end through buildGraph: a visualEdit edit adding a second noteToMidi and a second registerEditor.
    const cache = path.join(DIR, 'cache.json');
    S.buildGraph({ pkgDir: P, design: DESIGN, extractor: ex, cachePath: cache, proposed: null });
    const content = fs.readFileSync(path.join(P, 'src/visualEdit/shapes.ts'), 'utf8') +
      'export function noteToMidi(n: string) { return 0 }\nconst editors = new Map()\nexport const registerEditor = (id: string) => editors.set(id, 1)\n';
    const b = S.buildGraph({ pkgDir: P, design: DESIGN, extractor: ex, cachePath: cache, proposed: { rel: 'src/visualEdit/shapes.ts', content } });
    const r = R.duplicateDefinitions(b.graph, DESIGN, 'src/visualEdit/shapes.ts');
    ok(r.dups.map(d => `${d.name}@${d.homes[0].component}`).join() === 'noteToMidi@engine,registerEditor@codeView' && r.added.join() === 'noteToMidi,registerEditor',
       `the two stave sprawl shapes are each said with their home (${r.dups.map(d => `${d.name} → ${d.homes.map(h => h.file).join('+')}`).join('; ')})`);
    // A cache entry from before definitions were read (no `defines`) is rebuilt by its format, never read as "defines none".
    const old = JSON.parse(fs.readFileSync(cache, 'utf8'));
    for (const f of Object.values(old.files)) delete f.defines;
    fs.writeFileSync(cache, JSON.stringify(old));
    const stale = S.buildGraph({ pkgDir: P, design: DESIGN, extractor: ex, cachePath: cache, proposed: null });
    ok(stale.graph.definitions === null && typeof R.duplicateDefinitions(stale.graph, DESIGN, 'src/engine/midi.ts').notMeasured === 'string',
       'a cache entry with no definitions reads as "could not look", never "defines none"');
  }
}

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* best effort */ }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
