#!/usr/bin/env node
// Test: derive-area.js — an issue's area from PLACE, and the hold below the leave-one-out floor (#795).
//
// The command builds the package's program with the project's TypeScript, so every case here runs
// when STRUCTURE_TS_FROM names a directory TypeScript 5 resolves from; otherwise the skip says how
// many cases and why. With the floor ruled and met the area is derived (exit 0); with no floor
// ruled, or one not met, nothing is derived from PLACE: exit 4, a record whose outcome is "held",
// and the merge check reads that record as not judged (merge-area.test.js).

'use strict';
require('./meter-sandbox');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

let pass = 0, fail = 0;
const ok = (cond, msg) => cond ? (pass++, console.log(`  ✓ ${msg}`)) : (fail++, console.log(`  ✗ ${msg}`));

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'derive-area.js');
const DIR = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'anvi-derive-area-')));
const GATED = 6;

const lib = () => ({ kind: 'library', reach: 'process', owner: null });
const job = (home, resources, doors = []) => ({ home, resources, doors, reason: 'ownership', ruled: '2026-11-05' });
const purpose = c => ({ purpose: `the ${c} fixture component` });

console.log('\nTHE AREA AND THE HOLD — run when STRUCTURE_TS_FROM names a directory TypeScript 5 resolves from:');
{
  const from = process.env.STRUCTURE_TS_FROM;
  let tsDir = null;
  try { tsDir = from && path.dirname(require.resolve('typescript/package.json', { paths: [from] })); } catch { tsDir = null; }
  if (!tsDir) console.log(`  – SKIPPED ${GATED} cases, NOT MEASURED here: ${from ? `no TypeScript resolvable from ${from}` : 'STRUCTURE_TS_FROM is not set'}`);
  else {
    const before = pass + fail;
    const Q = path.join(DIR, 'pkg');
    const q = (rel, text) => { const f = path.join(Q, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
    q('tsconfig.json', JSON.stringify({ compilerOptions: { target: 'ESNext', module: 'ESNext', moduleResolution: 'bundler', strict: true, noEmit: true }, include: ['src'] }));
    q('src/engine/audio.ts', "import { samples } from 'snd';\nexport function loadSound(n: string) { return samples(n); }\n");
    q('src/engine/decode.ts', "import { decode } from 'codec';\nexport function decodeSound(b: ArrayBuffer) { return decode(b); }\n");
    q('src/viz/scope.ts', "import p5 from 'p5';\nexport function drawScopeSound() { return new p5(); }\n");
    const design = { root: 'src', components: { engine: purpose('engine'), viz: purpose('viz') }, allowed: [],
      resources: { snd: lib(), codec: lib(), p5: lib() },
      jobs: { load: job('engine', ['snd']), decode: job('engine', ['codec']), scope: job('viz', ['p5']) } };
    const df = path.join(DIR, 'design.json'); fs.writeFileSync(df, JSON.stringify(design));
    const tf = path.join(DIR, 'task.json'); fs.writeFileSync(tf, JSON.stringify({ id: 'load', about: 'load a sound', resources: ['snd'], files: [] }));
    const floor = (rate, name) => { const f = path.join(DIR, name); fs.writeFileSync(f, JSON.stringify({ settings: {
      'placement.leaveOneOut.minRate': { value: rate, ruled: '2026-12-10', why: 'fixture' }, 'placement.leaveOneOut.minJobs': { value: 1, ruled: '2026-12-10', why: 'fixture' } } })); return f; };
    const run = (extra, out) => { const r = spawnSync(process.execPath, [SCRIPT, '--design', df, '--package', Q, '--typescript', tsDir, '--issue', '12', '--task', tf, '--out', out, ...extra],
      { encoding: 'utf8', timeout: 120000 }); return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), rec: (() => { try { return JSON.parse(fs.readFileSync(path.join(out, '12.json'), 'utf8')); } catch { return null; } })() }; };

    const opened = run(['--settings', floor(0, 'floor-0.json')], path.join(DIR, 'areas-open'));
    ok(opened.code === 0 && /placement: HOME engine — nearest job load/.test(opened.out), `a floor ruled and met: PLACE is read, HOME engine (exit ${opened.code})`);
    ok(opened.rec && opened.rec.outcome === 'home' && opened.rec.area && opened.rec.area.jobs.join() === 'load' && opened.rec.area.files.join() === 'src/engine/audio.ts',
      `the area is job load and its member file (${opened.rec ? JSON.stringify(opened.rec.area) : 'no record'})`);

    const none = run([], path.join(DIR, 'areas-none'));
    ok(none.code === 4 && /placement: HELD — the proposer is held — leave-one-out recovers 0 of 3 — NOT JUDGED: the floor is not ruled/.test(none.out) && /HELD — no area is derived/.test(none.out) && !/NO AREA/.test(none.out),
      `no floor ruled: HELD, exit 4, never printed as NO AREA (exit ${none.code})`);
    ok(none.rec && none.rec.outcome === 'held' && none.rec.area === null && /NOT JUDGED/.test(none.rec.why),
      `the record says held, with no area and the reason, for the merge check to read as not judged (${none.rec ? none.rec.outcome : 'no record'})`);

    const below = run(['--settings', floor(0.8, 'floor-08.json')], path.join(DIR, 'areas-below'));
    ok(below.code === 4 && below.rec && below.rec.outcome === 'held' && /0 of 3 = 0\.000 — BELOW the floor 0\.8/.test(below.rec.why),
      `a ruled floor not met: HELD with k of n and the floor (exit ${below.code})`);

    const ran = pass + fail - before;
    ok(ran + 1 === GATED, `the skip count matches the cases this block runs (${ran + 1} of ${GATED})`);
  }
}

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* best effort */ }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
