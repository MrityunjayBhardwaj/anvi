#!/usr/bin/env node
// Test: ownership-index.js --owners <area> prints the ownership map of one area (#650): who writes
// each state, who reaches each library, who calls each syntax row, the ledger's owner beside each,
// and a SECOND HOME wherever two components hold one resource.
//
// The refusal runs everywhere. The map needs the measured project's own TypeScript, which anvi does
// not ship, so it runs only when STRUCTURE_TS_FROM names a directory TypeScript 5 resolves from;
// without it the skip is counted and said, never a silent pass.
//
// EVERY SECOND-HOME RULE HAS A CASE THAT MUST FIRE AND ONE THAT MUST NOT: a planted second writer
// against a state with one writer; a library a second component reaches against one only its owner
// reaches; a framework (not owned) and code in no component, which are listed and are no home.

'use strict';
require('./meter-sandbox');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

let pass = 0, fail = 0;
const ok = (cond, msg) => cond ? (pass++, console.log(`  ✓ ${msg}`)) : (fail++, console.log(`  ✗ ${msg}`));

const TOOL = path.join(__dirname, '..', 'scripts', 'ownership-index.js');
const DIR = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'anvi-ownership-owners-')));
const run = args => {
  const r = spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', timeout: 120000 });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
};
const P = path.join(DIR, 'pkg');
const put = (rel, text) => { const f = path.join(P, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };

const row = (kind, owner) => ({ kind, reach: 'process', owner, verifiedBy: kind === 'library' || kind === 'framework' ? 'imports' : 'symbols', enforcedBy: kind === 'framework' ? 'none' : 'static-guard' });
const DESIGN = {
  root: 'src', components: { engine: { dirs: ['engine'], purpose: 'plays notes' }, ws: { dirs: ['ws'], purpose: 'the workspace' }, viz: { dirs: ['viz'], purpose: 'draws' } }, allowed: [['ws', 'engine'], ['viz', 'engine']],
  resources: {
    fakelib: row('library', 'engine'), otherlib: row('library', 'engine'), fwk: row('framework', null),
    'fakelib#parse': row('syntax', 'engine'), 'otherlib#only': row('syntax', 'viz'), 'src/engine/state.ts#reg': row('state', 'engine'),
  },
};
const design = put('design.json', JSON.stringify(DESIGN));

console.log('\nREFUSED — an area the design does not have:');
{
  put('src/engine/a.ts', 'export const a = 1;\n');
  const r = run(['--design', design, '--package', P, '--owners', 'nowhere']);
  ok(r.code === 2 && /NOT MEASURED — --owners names "nowhere", which is not a component of the design \(engine, viz, ws\)/.test(r.out) && !/^INSTRUMENT/m.test(r.out),
    `exit 2, naming the components, and no report (exit ${r.code}: ${r.out.trim().slice(0, 120)})`);
}

const GATED = 20;
console.log('\nTHE MAP ON REAL TYPESCRIPT — run when STRUCTURE_TS_FROM names a directory TypeScript 5 resolves from:');
{
  const from = process.env.STRUCTURE_TS_FROM;
  let tsDir = null;
  try { tsDir = from && path.dirname(require.resolve('typescript/package.json', { paths: [from] })); } catch { tsDir = null; }
  if (!tsDir) {
    console.log(`  - skipped ${GATED} cases: ${from ? `no TypeScript resolves from ${from}` : 'STRUCTURE_TS_FROM is not set'}`);
  } else {
    const before = pass + fail;
    const lib = (name, body) => { put(`node_modules/${name}/package.json`, JSON.stringify({ name, version: '1.0.0', types: 'index.d.ts' })); put(`node_modules/${name}/index.d.ts`, body); };
    lib('fakelib', 'export declare function load(): void;\nexport declare function parse(s: string): unknown;\n');
    lib('otherlib', 'export declare function only(): void;\n');
    lib('fwk', 'export declare function render(): void;\n');
    put('tsconfig.json', JSON.stringify({ compilerOptions: { strict: false, module: 'esnext', moduleResolution: 'node', target: 'es2020' }, include: ['src'] }));
    put('src/engine/state.ts', [
      'export const reg = new Map<string, number>();',
      'export function register(k: string) { reg.set(k, 1); }',
      'let count = 0;',
      'export function bump() { count++; return count; }',
      'export const lone = new Set<string>();', '',
    ].join('\n'));
    put('src/engine/run.ts', [
      "import { load, parse } from 'fakelib';", "import { only } from 'otherlib';", "import { render } from 'fwk';",
      'export function start() { load(); only(); render(); return parse("x"); }', '',
    ].join('\n'));
    // The plant: ws writes engine's registry directly, reaches engine's library and calls its parser.
    put('src/ws/plant.ts', [
      "import { reg } from '../engine/state';", "import { load, parse } from 'fakelib';", "import { render } from 'fwk';",
      "export function sneak() { reg.set('x', 2); load(); render(); return parse('y'); }",
      "import { lone } from '../engine/state';", "export function sneakLone() { lone.add('z'); }", '',
    ].join('\n'));
    // Code in no component reaches otherlib: listed, never a home.
    // A runtime's built-in module two components use: the platform's, listed and never a home.
    put('src/engine/disk.ts', "import { readFileSync } from 'fs';\nexport function disk() { return readFileSync('x'); }\n");
    put('src/ws/disk.ts', "import { readFileSync } from 'fs';\nexport function wsDisk() { return readFileSync('y'); }\n");
    put('src/loose.ts', "import { only } from 'otherlib';\nexport function loose() { only(); }\n");
    put('src/viz/v.ts', "import { bump } from '../engine/state';\nexport function v() { return bump(); }\n");

    const json = path.join(DIR, 'ws.json');
    const ws = run(['--design', design, '--package', P, '--typescript', tsDir, '--owners', 'ws', '--json', json]);
    ok(ws.code === 0 && /^OWNERS — ws: 2 files in the program/m.test(ws.out), `--owners ws prints its map (exit ${ws.code})`);
    const o = ws.code === 0 ? JSON.parse(fs.readFileSync(json, 'utf8')).owners : {};
    const reg = (o.writesElsewhere || []).find(x => x.id === 'src/engine/state.ts#reg');
    ok(reg && reg.secondHome && reg.ledgerOwner === 'engine' && JSON.stringify(reg.writers) === JSON.stringify({ engine: ['register'], ws: ['sneak'] }),
      `the planted second writer is listed under the state ws writes elsewhere, with both writers by symbol (${JSON.stringify(reg && reg.writers)})`);
    ok(/STATE declared elsewhere that ws writes: 2\n[^\n]*\n {4}src\/engine\/state\.ts#reg \(engine\) — written by engine: register · ws: sneak · ledger owner engine · SECOND HOME/.test(ws.out),
      'and printed so, with the ledger owner and SECOND HOME');
    const fake = (o.libraries || []).find(x => x.pkg === 'fakelib');
    ok(fake && fake.secondHome && fake.ledgerOwner === 'engine' && fake.reachedBy.join() === 'engine,ws' && JSON.stringify(fake.symbols) === JSON.stringify({ 'src/ws/plant.ts#sneak': ['load', 'parse'] }),
      `a library its owner and ws both reach is a SECOND HOME, with ws's symbols (${JSON.stringify(fake && fake.symbols)})`);
    const fw = (o.libraries || []).find(x => x.pkg === 'fwk');
    ok(fw && fw.framework && !fw.secondHome && /fwk — a framework \(not owned\) · reached by engine, ws\n/.test(ws.out),
      'must-not: a framework two components reach is listed, never a second home');
    const fsLib = (o.libraries || []).find(x => x.pkg === 'fs');
    ok(fsLib && fsLib.platform && !fsLib.secondHome && /fs — a built-in module of the runtime \(not owned\) · reached by engine, ws\n/.test(ws.out),
      `must-not: a runtime built-in two components use is listed, never a second home (${fsLib && fsLib.reachedBy.join(', ')})`);
    const syn = (o.syntax || []).find(x => x.id === 'fakelib#parse');
    ok(syn && syn.secondHome && Object.keys(syn.sites).join() === 'engine,ws', `a syntax row ws calls but engine owns is a SECOND HOME (${syn && Object.keys(syn.sites).join(', ')})`);
    ok(/second homes: 0 of 0 states declared here · 2 states elsewhere this area writes \(each is one\) · 1 of 3 packages · 1 of 1 syntax rows/.test(ws.out),
      'the summary counts each kind against its denominator, zero printed as zero');

    const eng = run(['--design', design, '--package', P, '--typescript', tsDir, '--owners', 'engine', '--json', json]);
    const e = eng.code === 0 ? JSON.parse(fs.readFileSync(json, 'utf8')).owners : {};
    ok(eng.code === 0 && e.declared.length === 3, `--owners engine lists the three states it declares (${(e.declared || []).map(x => x.id).join(', ')})`);
    const count = (e.declared || []).find(x => x.id === 'src/engine/state.ts#count');
    ok(count && !count.secondHome && JSON.stringify(count.writers) === JSON.stringify({ engine: ['bump'] }) && !count.ledgerRow,
      'must-not: a state only its own component writes is no second home, though another component calls its writer');
    ok(/src\/engine\/state\.ts#count \(let\) — written by engine: bump · no ledger row\n/.test(eng.out), 'and it says it has no ledger row');
    // A state its own component declares but only another writes: two homes, seen from either side.
    const lone = (e.declared || []).find(x => x.id === 'src/engine/state.ts#lone');
    ok(lone && lone.secondHome && JSON.stringify(lone.writers) === JSON.stringify({ ws: ['sneakLone'] }),
      `a state only another component writes is a SECOND HOME from its declaring side too (${JSON.stringify(lone && lone.writers)})`);
    const regE = (e.declared || []).find(x => x.id === 'src/engine/state.ts#reg');
    ok(regE && regE.secondHome, 'the same planted writer shows from the owner\'s side as a SECOND HOME');
    const other = (e.libraries || []).find(x => x.pkg === 'otherlib');
    ok(other && !other.secondHome && other.reachedBy.join() === '(unmapped),engine',
      `must-not: a library only its owner and code in no component reach is no second home (${other && other.reachedBy.join(', ')})`);
    const only = (e.syntax || []).find(x => x.id === 'otherlib#only');
    ok(only && only.secondHome && only.ledgerOwner === 'viz' && Object.keys(only.sites).join() === '(unmapped),engine',
      `one component that is not the ledger owner, holding a row alone, is a SECOND HOME (${only && Object.keys(only.sites).join(', ')})`);
    ok(eng.code === 0 && Array.isArray(e.writesElsewhere) && e.writesElsewhere.length === 0, 'engine writes no state declared elsewhere: 0');
    ok(/STATE declared elsewhere that engine writes: 0\n/.test(eng.out), 'and the zero is printed, not omitted');

    const viz = run(['--design', design, '--package', P, '--typescript', tsDir, '--owners', 'viz', '--json', json]);
    const v = viz.code === 0 ? JSON.parse(fs.readFileSync(json, 'utf8')).owners : {};
    ok(viz.code === 0 && v.declared.length === 0 && v.writesElsewhere.length === 0 && v.libraries.length === 0,
      'must-not: an area that only calls another component\'s door holds no state and no library');
    ok(v.syntax && v.syntax.length === 1 && v.syntax[0].id === 'otherlib#only' && !v.syntax[0].sites.viz &&
      /^OWNERS — viz: 1 file in the program · 0 module states declared here · 0 states declared elsewhere written from here · 0 packages reached or bound · 1 syntax row owned or called/m.test(viz.out),
      'and lists the syntax row it owns though it never calls it, with every count, zero included');
    const ran = pass + fail - before;
    ok(ran + 1 === GATED, `the gated block ran ${ran + 1} cases, as GATED says (${GATED})`);
  }
}

fs.rmSync(DIR, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
