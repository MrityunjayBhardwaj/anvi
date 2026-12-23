#!/usr/bin/env node
// Test: a plan's placement table, checked against the code and the ledger (#648).
//
// The table and its judgement (hooks/plan-placement.js) run everywhere, on a stand-in for the
// code. The command (ownership-index.js --plan) needs the measured project's own TypeScript, which
// anvi does not ship, so it runs only when STRUCTURE_TS_FROM names a directory TypeScript 5 resolves
// from; without it the skip is counted and said, never a silent pass.
//
// EVERY REFUSAL HAS A ROW THAT MUST BE REFUSED AND A NEIGHBOUR THAT MUST NOT: a ledger owner that
// differs from the home against one that matches it; a new home with no reason against one with a
// reason; a symbol the file does not define against one it does. "Could not look" is its own
// outcome and exit, never confirmed and never refused.

'use strict';
require('./meter-sandbox');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

let pass = 0, fail = 0;
const ok = (cond, msg) => cond ? (pass++, console.log(`  ✓ ${msg}`)) : (fail++, console.log(`  ✗ ${msg}`));

const ROOT = path.join(__dirname, '..');
const PP = require(path.join(ROOT, 'hooks', 'plan-placement.js'));
const R = require(path.join(ROOT, 'hooks', 'structure-rules.js'));
const TOOL = path.join(ROOT, 'scripts', 'ownership-index.js');
const DIR = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'anvi-plan-placement-')));

const HEAD = '## Placement\n\n| job | verdict | home | touches | reason |\n|---|---|---|---|---|\n';
const plan = (...rows) => `# Phase 1\n\n${HEAD}${rows.join('\n')}\n\n## Tasks\n`;
const row = (job, verdict, home, touches = '', reason = '') => `| ${job} | ${verdict} | ${home} | ${touches} | ${reason} |`;

console.log('\nTHE TABLE — runs everywhere:');
{
  ok(/no heading named "Placement"/.test(PP.parseTable('# Plan\n\n| job | verdict |\n|---|---|\n| a | b |\n').problem), 'no Placement heading: a problem, never zero rows');
  ok(/no table under the "Placement" heading/.test(PP.parseTable('## Placement\n\nprose only\n\n## Tasks\n| a |\n|---|\n').problem), 'a table under the NEXT heading is not the placement table');
  ok(/no "touches", "reason" columns/.test(PP.parseTable('## Placement\n| job | verdict | home |\n|---|---|---|\n| a | new | x |\n').problem), 'missing columns are named');
  ok(/has no rows/.test(PP.parseTable(`${HEAD}\n`).problem), 'a header with no rows: a problem');
  ok(/no \|---\| line/.test(PP.parseTable('## Placement\n| job | verdict | home | touches | reason |\n| a | new | x | | y |\n').problem), 'a header with no rule line: a problem');
  const t = PP.parseTable('### placement (jobs before files)\n\n| Reason | HOME | job | Verdict | touches | extra |\n|:--|--|--|--|--|--|\n| keeps it \\| simple | `src/a.ts#f` | do a | Extend | `x`, y#z ,- | e |\n');
  const r = t.rows && t.rows[0];
  ok(r && r.job === 'do a' && r.verdict === 'Extend' && r.home === 'src/a.ts#f' && r.touches.join('|') === 'x|y#z' && r.reason === 'keeps it | simple',
    `columns by name in any order and case, backticks stripped, an escaped pipe kept, "-" among touches dropped (${JSON.stringify(r)})`);
  const e = PP.parseTable(`${HEAD}| a | new | x | - | — |\n`).rows[0];
  ok(e.touches.length === 0 && e.reason === '', 'a "-" touches and an em-dash reason read as empty');
}

// A stand-in for the code: two files in the program, one in engine, one in viz.
const CODE = { 'src/engine/load.ts': { comp: 'engine', syms: { loadSound: 'a top-level function', cache: 'a module state' } },
  'src/viz/draw.ts': { comp: 'viz', syms: { draw: 'an export' } },
  'src/engine/mini/parse.ts': { comp: 'engine', syms: { parseMini: 'an export' } },
  'src/viz/index.ts': { comp: 'viz', syms: { loadSound: 'a re-export', parseMini: 'a re-export' }, from: { loadSound: 'src/engine/load.ts', parseMini: 'src/engine/mini/parse.ts' } } };
// componentOf reads the design's directories, so a file not yet written still has one.
const look = { inProgram: f => !!CODE[f], componentOf: f => CODE[f] ? CODE[f].comp : (/^src\/(engine|viz)\//.exec(f) || [, '(unmapped)'])[1], rootRel: f => f.replace(/^src\//, ''),
  symbol: (f, n) => CODE[f].syms[n] ? { found: true, how: CODE[f].syms[n], declaredIn: (CODE[f].from || {})[n] || f } : { found: false },
  symbolsOf: f => Object.keys(CODE[f].syms).sort() };
const lrow = (kind, owner) => ({ kind, reach: 'process', owner });
const DESIGN = { components: { engine: {}, viz: { entrance: { files: ['viz/index.ts'] } } }, resources: {
  snd: lrow('library', 'engine'), 'p5-*': null, p5: { ...lrow('library', 'viz'), packages: ['p5-*'] }, react: lrow('framework', null), loose: lrow('library', null),
  'src/engine/load.ts#cache': lrow('state', 'engine'), mini: { ...lrow('library', 'engine'), within: ['engine/mini/'] }, 'src/viz/draw.ts#draw': lrow('door', 'engine') } };
delete DESIGN.resources['p5-*'];
const ctx = { look, design: DESIGN, rowFor: R.rowFor, touchAllowed: R.touchAllowed };
const one = (...cells) => PP.checkPlan(plan(row(...cells)), ctx).rows[0];

console.log('\nTHE CHECK, ROW BY ROW — runs everywhere:');
{
  const a = one('load a sound', 'reuse', 'src/engine/load.ts#loadSound');
  ok(a.status === 'CONFIRMED' && a.homeComponent === 'engine', `reuse of a function the file defines: CONFIRMED in engine (${a.status})`);
  const b = one('load a sound', 'reuse', 'src/engine/load.ts#loadSnd');
  ok(b.status === 'REFUSED' && /defines no top-level function, export or module state named loadSnd/.test(b.refusals.join()), `a name the file does not define: REFUSED (${b.refusals})`);
  const c = one('load a sound', 'reuse', 'src/engine/gone.ts#loadSound');
  ok(c.status === 'NOT CHECKED' && !c.refusals.length && /not in the program/.test(c.notChecked.join()), `a file not in the program: NOT CHECKED, not refused (${c.status})`);
  const c2 = one('load a sound', 'reuse', 'src/engine/load.ts#Loader.run');
  ok(c2.status === 'NOT CHECKED' && /is a member/.test(c2.notChecked.join()), `a member name: NOT CHECKED (${c2.status})`);
  const bar = one('load a sound', 'reuse', 'src/viz/index.ts#loadSound', 'snd');
  ok(bar.status === 'CONFIRMED' && bar.homeComponent === 'engine' && /its home is src\/engine\/load\.ts, in engine/.test(bar.notes.join()),
    `a name reused through a barrel in viz is homed where it is declared (engine), so engine's library confirms (${bar.status} ${bar.homeComponent})`);
  const d = one('load a sound', 'reuse', 'loadSound');
  ok(d.status === 'REFUSED' && /is not <file>#<name>/.test(d.refusals.join()), 'reuse with a bare name: REFUSED, the shape named');

  const e = one('cache a sound', 'extend', 'src/engine/load.ts#loadSound', 'snd', 'it already loads every sound');
  ok(e.status === 'CONFIRMED' && /snd — owned by engine, the home's component/.test(e.ledger.map(l => `${l.id} — ${l.says}`).join()), `extend in the owner of a touched library: CONFIRMED (${e.status})`);
  const f = one('cache a sound', 'extend', 'src/engine/load.ts#loadSound', 'snd');
  ok(f.status === 'REFUSED' && /extend has no reason/.test(f.refusals.join()), 'extend with no reason: REFUSED');
  const g = one('draw the sound', 'extend', 'src/viz/draw.ts#draw', 'snd', 'it draws');
  ok(g.status === 'REFUSED' && /snd is owned by engine in the ledger, but the home sits in viz: place the job in engine/.test(g.refusals.join()), `a touched library owned elsewhere: REFUSED naming the owner (${g.refusals})`);
  // The home symbol is itself a ledger row: draw is ruled to engine while its file sits in viz.
  const h = one('draw the sound', 'reuse', 'src/viz/draw.ts#draw');
  ok(h.status === 'REFUSED' && /src\/viz\/draw\.ts#draw is owned by engine in the ledger, but the home sits in viz/.test(h.refusals.join()), 'the home symbol\'s own row counts as touched: REFUSED');
  const h2 = one('keep the cache', 'extend', 'src/engine/load.ts#cache', '', 'the cache lives there');
  ok(h2.status === 'CONFIRMED' && /src\/engine\/load\.ts#cache — owned by engine/.test(h2.ledger.map(l => `${l.id} — ${l.says}`).join()), 'the home symbol\'s row owned by its own component: CONFIRMED');
  // A package found through a row's `packages` pattern, as the guard finds it.
  const i = one('draw with an addon', 'new', 'engine', 'p5-sound', 'rejected src/viz/draw.ts#draw (draws, does not load)');
  ok(i.status === 'REFUSED' && /p5-sound is owned by viz in the ledger \(row p5\)/.test(i.refusals.join()), `a package through its row's pattern: refused naming the row (${i.refusals})`);
  const j = one('draw with an addon', 'new', 'viz', 'p5-sound', 'rejected src/viz/draw.ts#draw (one shape only)');
  ok(j.status === 'CONFIRMED', `the same package from its owner: CONFIRMED (${j.status})`);

  const k = one('render a frame', 'new', 'viz', 'react, loose, nothing-ruled', 'rejected none: no drawing code exists');
  const says = k.ledger.map(l => `${l.id} — ${l.says}`).join(' · ');
  ok(k.status === 'CONFIRMED' && /react — a framework, owned by no one/.test(says) && /loose — a library row with no owner/.test(says) && /nothing-ruled — no ledger row/.test(says),
    `a framework, an ownerless row and an id with no row are printed and confirm nothing (${says})`);
  const l = one('render a frame', 'new', 'viz');
  ok(l.status === 'REFUSED' && /a new home has no reason/.test(l.refusals.join()), 'new with no reason: REFUSED');
  const m = one('render a frame', 'new', 'ui', '', 'no area draws');
  ok(m.status === 'REFUSED' && /"ui" is not a component of the design: .* one of engine, viz/.test(m.refusals.join()), 'new in an area the design lacks: REFUSED, the components named');
  const n = one('render a frame', 'extend/reuse', 'src/viz/draw.ts#draw');
  ok(n.status === 'REFUSED' && /write exactly one of extend, reuse, new/.test(n.refusals.join()), 'two verdicts in one cell: REFUSED');
  const o = one('', 'reuse', 'src/engine/load.ts#loadSound');
  ok(o.status === 'REFUSED' && /the job is empty/.test(o.refusals.join()), 'an empty job: REFUSED');
  const p = one('load', 'REUSE', 'src/engine/load.ts#loadSound');
  ok(p.status === 'CONFIRMED' && p.verdict === 'reuse', 'the verdict is read in any case');

  // A row scoped with `within` (#830): owned by engine only under engine/mini, as the guard reads it.
  const says_ = x => x.ledger.map(l => `${l.id} — ${l.says}`).join(' · ');
  const w1 = one('parse a pattern', 'reuse', 'src/engine/mini/parse.ts#parseMini', 'mini');
  ok(w1.status === 'CONFIRMED' && /mini — owned by engine \(only engine\/mini\); the home src\/engine\/mini\/parse\.ts is inside it/.test(says_(w1)), `a home inside the row's scope: CONFIRMED (${w1.status} ${says_(w1)})`);
  const w2 = one('parse a pattern', 'extend', 'src/engine/load.ts#loadSound', 'mini', 'it loads');
  ok(w2.status === 'REFUSED' && /mini is owned by engine only under engine\/mini in the ledger, but the home src\/engine\/load\.ts is outside them: the guard would refuse the edit — place the job in a file under engine\/mini/.test(w2.refusals.join()),
    `a home in the owner but outside the row's scope: REFUSED, the directories named (${w2.status} ${w2.refusals})`);
  const w3 = one('parse a pattern', 'reuse', 'src/viz/index.ts#parseMini', 'mini');
  ok(w3.status === 'CONFIRMED' && /the home src\/engine\/mini\/parse\.ts is inside it/.test(says_(w3)), `through a barrel outside the scope, the declaring file is judged: CONFIRMED (${w3.status})`);
  const w4 = one('parse a pattern', 'new', 'engine', 'mini', 'rejected src/engine/mini/parse.ts#parseMini (parses, does not render)');
  ok(w4.status === 'NOT CHECKED' && !w4.refusals.length && /the row names no file to compare: write engine \(<a file under engine\/mini>\)/.test(w4.notChecked.join()),
    `a new home naming only the owner: NOT CHECKED, never confirmed, told to name the file (#834) (${w4.status} ${w4.notChecked})`);
  const w5 = one('parse a pattern', 'extend', 'src/viz/draw.ts#draw', 'mini', 'it draws');
  ok(w5.status === 'REFUSED' && /owned by engine \(only engine\/mini\) in the ledger, but the home sits in viz: place the job in a file under engine\/mini/.test(w5.refusals.join()), `another component: REFUSED naming the scope (${w5.refusals})`);
  const w6 = PP.checkPlan(plan(row('parse a pattern', 'extend', 'src/engine/load.ts#loadSound', 'mini', 'it loads')), { look, design: DESIGN, rowFor: R.rowFor }).rows[0];
  ok(w6.status === 'NOT CHECKED' && !w6.refusals.length && /no scope test was given/.test(w6.notChecked.join()), `no scope test given: NOT CHECKED, never confirmed (${w6.status})`);

  // A new row may name its file (#834): `<component> (<file>)` or `<component> (<file>#<name>)`.
  const hp = r => JSON.stringify(PP.homeParts({ verdict: r[0], home: r[1] }));
  ok(hp(['new', 'engine (`src/engine/x.ts`)']) === '{"form":"file","component":"engine","file":"src/engine/x.ts","name":null}' && hp(['New', 'engine (src/engine/x.ts#f)']) === '{"form":"file","component":"engine","file":"src/engine/x.ts","name":"f"}'
    && hp(['new', 'engine']) === '{"form":"component","component":"engine","file":null,"name":null}' && hp(['extend', 'src/viz/index.ts']) === '{"form":"file","file":"src/viz/index.ts","name":null}' && hp(['reuse', 'load a sound']) === '{"form":"bad","file":null,"name":null}',
    'the home shapes: a component, a component with its file (backticks inside allowed) or file#name, a bare file, and prose');
  const n1 = one('count a pattern', 'new', 'engine (src/engine/mini/count.ts)', 'mini', 'rejected src/engine/mini/parse.ts#parseMini (parses one string)');
  ok(n1.status === 'CONFIRMED' && /the home src\/engine\/mini\/count\.ts is inside it/.test(says_(n1)) && /the new home goes in src\/engine\/mini\/count\.ts \(a new file\)/.test(n1.notes.join()),
    `a new row naming a file inside the scope: CONFIRMED by the guard's own scope test (${n1.status} ${says_(n1)})`);
  const n2 = one('count a pattern', 'new', 'engine (src/engine/count.ts)', 'mini', 'rejected src/engine/mini/parse.ts#parseMini (parses one string)');
  ok(n2.status === 'REFUSED' && /mini is owned by engine only under engine\/mini in the ledger, but the home src\/engine\/count\.ts is outside them/.test(n2.refusals.join()),
    `a new row naming a file in the owner but outside the scope: REFUSED (${n2.refusals})`);
  const n3 = one('count a pattern', 'new', 'engine (src/viz/count.ts)', '', 'rejected none');
  ok(n3.status === 'REFUSED' && /the new home's file src\/viz\/count\.ts sits in viz, not engine: name a file under engine, or the component viz/.test(n3.refusals.join()), `a file in another component: REFUSED, both named (${n3.refusals})`);
  const n4 = one('load a sound', 'new', 'engine (src/engine/load.ts#loadSound)', '', 'rejected none');
  ok(n4.status === 'REFUSED' && /already defines loadSound \(a top-level function\): .* write extend or reuse src\/engine\/load\.ts#loadSound/.test(n4.refusals.join()), `a new name the file already has: REFUSED, told to extend or reuse it (${n4.refusals})`);
  const n5 = one('count loads', 'new', 'engine (src/engine/load.ts#countLoads)', 'snd', 'rejected src/engine/load.ts#loadSound (loads, does not count)');
  ok(n5.status === 'CONFIRMED' && /goes in src\/engine\/load\.ts, as countLoads \(the file exists\)/.test(n5.notes.join()), `a new name in an existing file of the component: CONFIRMED (${n5.status})`);
  const n6 = one('draw', 'new', 'viz', '', 'rejected src/viz/draw.ts#draw');
  ok(n6.status === 'CONFIRMED' && /names no file: at edit time this row places every export added anywhere in viz; write viz \(<file>\)/.test(n6.notes.join()), 'a bare-component new row with no scoped touch: still CONFIRMED, with a note on what it places');
  const n7 = one('count a pattern', 'new', 'ui (src/ui/count.ts)', '', 'rejected none');
  ok(n7.status === 'REFUSED' && /is not a component of the design: .* optionally with its file, as <component> \(<file>\)/.test(n7.refusals.join()), 'a new row naming an area the design lacks: REFUSED, both shapes named');

  // An entrance the design declares may be extended by its file alone (#834); nothing else may.
  const e1 = one('offer the counts', 'extend', 'src/viz/index.ts', '', 'the area\'s one entrance');
  ok(e1.status === 'CONFIRMED' && e1.homeComponent === 'viz' && /src\/viz\/index\.ts is viz's entrance in the design: a re-export added there is placed by the row that places that name/.test(e1.notes.join()), `extend an entrance by its file: CONFIRMED (${e1.status} ${e1.refusals})`);
  const e2 = one('offer the drawing', 'extend', 'src/viz/draw.ts', '', 'it draws');
  ok(e2.status === 'REFUSED' && /is not <file>#<name>: extend names the existing symbol — it defines one top-level symbol: write src\/viz\/draw\.ts#draw; to add a new symbol to it, write new viz \(src\/viz\/draw\.ts\)/.test(e2.refusals.join()),
    `a bare file that is no entrance: REFUSED, told what to write instead (${e2.refusals})`);
  const e3 = one('offer the counts', 'reuse', 'src/viz/index.ts', '', '');
  ok(e3.status === 'REFUSED' && /reuse names the existing symbol — name one of its top-level symbols: loadSound, parseMini/.test(e3.refusals.join()), `reuse of an entrance by its file alone: REFUSED, its symbols listed (${e3.refusals})`);
  const e4 = one('offer the counts', 'extend', 'src/viz/index.ts#(module)', '', 'the entrance');
  ok(e4.status === 'REFUSED' && /defines no top-level function, export or module state named \(module\) — src\/viz\/index\.ts is viz's entrance in the design: name the file alone, extend src\/viz\/index\.ts/.test(e4.refusals.join()) && !/top-level symbols|write new/.test(e4.refusals.join()), `an entrance with a made-up name: REFUSED, told to name the file alone (${e4.refusals})`);
  const e5 = PP.checkPlan(plan(row('offer the counts', 'extend', 'src/viz/index.ts', '', 'the entrance')), { ...ctx, look: { ...look, rootRel: undefined } }).rows[0];
  ok(e5.status === 'REFUSED', 'with no way to read the file against the design\'s root, the entrance is not assumed');

  const whole = PP.checkPlan(plan(row('a', 'reuse', 'src/engine/load.ts#loadSound'), row('b', 'reuse', 'src/engine/gone.ts#x')), ctx);
  ok(whole.status === 'NOT CHECKED' && whole.confirmed === 1 && whole.notChecked === 1, 'one confirmed and one not checked: the plan is NOT CHECKED, never confirmed');
  const worse = PP.checkPlan(plan(row('a', 'reuse', 'src/engine/gone.ts#x'), row('b', 'new', 'viz')), ctx);
  ok(worse.status === 'REFUSED', 'a refusal outranks a row that could not be looked at');
  const shown = PP.planLines(PP.checkPlan(plan(row('draw', 'new', 'viz', '', 'r'), row('load', 'reuse', 'src/viz/index.ts#loadSound')), ctx), { file: 'P.md' }).join('\n');
  ok(/new viz · line/.test(shown) && !/viz \(viz\)/.test(shown) && /reuse src\/viz\/index\.ts#loadSound — in engine · line/.test(shown),
    'the report never prints a bare new row as <component> (<component>), which reads as the file shape (#834); another home\'s component is printed after it');
  const lines = PP.planLines(PP.checkPlan('# no table\n', ctx), { file: 'P.md' }).join('\n');
  ok(/REFUSED — the plan has no heading named "Placement"/.test(lines) && /\| job \| verdict \| home \| touches \| reason \|/.test(lines), 'no table: refused with the table\'s shape printed as the remedy');
}

const GATED = 10;
console.log('\nTHE COMMAND ON REAL TYPESCRIPT — run when STRUCTURE_TS_FROM names a directory TypeScript 5 resolves from:');
{
  const from = process.env.STRUCTURE_TS_FROM;
  let tsDir = null;
  try { tsDir = from && path.dirname(require.resolve('typescript/package.json', { paths: [from] })); } catch { tsDir = null; }
  if (!tsDir) console.log(`  - skipped ${GATED} cases: ${from ? `no TypeScript resolves from ${from}` : 'STRUCTURE_TS_FROM is not set'}`);
  else {
    const before = pass + fail;
    const Q = path.join(DIR, 'pkg');
    const q = (rel, text) => { const f = path.join(Q, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
    q('tsconfig.json', JSON.stringify({ compilerOptions: { target: 'ESNext', module: 'ESNext', moduleResolution: 'bundler', strict: true, noEmit: true }, include: ['src'] }));
    q('src/engine/audio.ts', "import { samples } from 'snd';\nexport let loaded = 0;\nexport function loadSound(n: string) { loaded++; return samples(n); }\nexport const VOLUME = 1;\n");
    q('src/engine/decode.ts', "import { decode } from 'codec';\nexport function decodeSound(b: ArrayBuffer) { return decode(helper(b)); }\nfunction helper(b: ArrayBuffer) { return b; }\n");
    q('src/viz/scope.ts', "import p5 from 'p5';\nexport function drawScopeSound() { return new p5(); }\n");
    q('src/engine/mini/parse.ts', "import { mini } from 'minilang';\nexport function parseMini(s: string) { return mini(s); }\n");
    q('src/viz/index.ts', "export { loadSound } from '../engine/audio';\nexport { drawScopeSound } from './scope';\n");
    const lib = owner => ({ kind: 'library', reach: 'process', owner, verifiedBy: 'imports', enforcedBy: 'static-guard' });
    const job = (home, resources) => ({ home, resources, doors: [], reason: 'ownership', ruled: '2026-11-05' });
    const design = { root: 'src', components: { engine: { dirs: ['engine'], purpose: 'plays sound' }, viz: { dirs: ['viz'], purpose: 'draws' } }, allowed: [],
      resources: { snd: lib('engine'), codec: lib('engine'), p5: lib('viz'), minilang: { ...lib('engine'), within: ['engine/mini'] } },
      jobs: { load: job('engine', ['snd']), decode: job('engine', ['codec']), scope: job('viz', ['p5']) } };
    const df = path.join(DIR, 'design.json'); fs.writeFileSync(df, JSON.stringify(design));
    const floor = (rate, name) => { const f = path.join(DIR, name); fs.writeFileSync(f, JSON.stringify({ settings: {
      'placement.leaveOneOut.minRate': { value: rate, ruled: '2026-12-10', why: 'fixture' }, 'placement.leaveOneOut.minJobs': { value: 1, ruled: '2026-12-10', why: 'fixture' } } })); return f; };
    const planFile = (name, text) => { const f = path.join(DIR, name); fs.writeFileSync(f, text); return f; };
    const run = (p, extra = []) => { const r = spawnSync(process.execPath, [TOOL, '--design', df, '--package', Q, '--typescript', tsDir, '--plan', p, ...extra], { encoding: 'utf8', timeout: 120000,
      // HERMETIC: --plan records the session's plan in force under HOME (#649); never the machine's.
      env: { ...process.env, HOME: path.join(DIR, 'home'), CLAUDE_CODE_SESSION_ID: 'sess-plan-test' } });
      return { code: r.status, out: (r.stdout || '') + (r.stderr || '') }; };

    const good = run(planFile('good.md', plan(
      row('load a sound', 'reuse', 'src/engine/audio.ts#loadSound', 'snd'),
      row('count loads', 'extend', 'src/engine/audio.ts#loaded', '', 'the counter lives with the loader'),
      row('read the volume', 'reuse', 'src/engine/audio.ts#VOLUME'),
      row('pass the bytes on', 'reuse', 'src/engine/decode.ts#helper'),
      row('load through the barrel', 'reuse', 'src/viz/index.ts#loadSound', 'snd'),
      row('draw the wave', 'new', 'viz', 'p5', 'rejected src/viz/scope.ts#drawScopeSound (a scope, not a wave)'))), ['--settings', floor(0.8, 'f08.json')]);
    ok(good.code === 0 && /6 jobs · 6 confirmed · 0 refused · 0 not checked/.test(good.out) && /verdict: CONFIRMED/.test(good.out)
      && fs.existsSync(path.join(DIR, 'home', '.claude', 'structure-guard-cache', 'placement-plans', 'sess-plan-test.json')),
      `a plan whose every row holds: exit 0, CONFIRMED, its record in the test's own HOME (exit ${good.code})`);
    ok(/loadSound found \(a top-level function\)/.test(good.out) && /loaded found \(a module state\)/.test(good.out) && /VOLUME found \(an export\)/.test(good.out) && /helper found \(a top-level function\)/.test(good.out) &&
      /src\/viz\/index\.ts#loadSound found \(a re-export, declared in src\/engine\/audio\.ts\); its home is src\/engine\/audio\.ts, in engine/.test(good.out),
      'a function, a module state, an exported constant and an unexported function are each found by the type checker');
    ok(/candidates: HELD — leave-one-out \d+ of 3 = [\d.]+ — BELOW the floor 0\.8; no candidate is offered/.test(good.out) && !/no candidate"|NO CANDIDATE/.test(good.out),
      'below the floor every row says HELD with k of n and the floor, never "no candidate"');

    const bad = run(planFile('bad.md', plan(
      row('load a sound', 'extend', 'src/viz/scope.ts#drawScopeSound', 'snd', 'it is nearby'),
      row('draw the wave', 'new', 'viz', 'p5'),
      row('decode', 'reuse', 'src/engine/decode.ts#decodeSnd'),
      row('pass the bytes on', 'reuse', 'src/engine/audio.ts#helper'))), ['--settings', floor(0.8, 'f08.json')]);
    ok(bad.code === 1 && /4 jobs · 0 confirmed · 4 refused/.test(bad.out) && /audio\.ts defines no top-level function, export or module state named helper/.test(bad.out) && /snd is owned by engine in the ledger, but the home sits in viz/.test(bad.out) &&
      /a new home has no reason/.test(bad.out) && /defines no top-level function, export or module state named decodeSnd/.test(bad.out),
      `owner contradicted, new without a reason, a missing symbol, a name defined only in another file: each REFUSED, exit 1 (exit ${bad.code})`);

    // A scoped row through the command (#830): inside confirms, outside refuses with the directories named.
    const scoped = run(planFile('scoped.md', plan(
      row('parse a pattern', 'reuse', 'src/engine/mini/parse.ts#parseMini', 'minilang'),
      row('parse while loading', 'extend', 'src/engine/audio.ts#loadSound', 'minilang', 'it loads'),
      row('count a pattern', 'new', 'engine (src/engine/mini/count.ts)', 'minilang', 'rejected src/engine/mini/parse.ts#parseMini (parses one string)'),
      row('offer the scope', 'extend', 'src/viz/scope.ts', '', 'it draws'))), ['--settings', floor(0.8, 'f08.json')]);
    ok(scoped.code === 1 && /4 jobs · 2 confirmed · 2 refused/.test(scoped.out) && /the home src\/engine\/mini\/count\.ts is inside it/.test(scoped.out) &&
      /it defines one top-level symbol: write src\/viz\/scope\.ts#drawScopeSound; to add a new symbol to it, write new viz \(src\/viz\/scope\.ts\)/.test(scoped.out) && /the home src\/engine\/mini\/parse\.ts is inside it/.test(scoped.out) &&
      /minilang is owned by engine only under engine\/mini in the ledger, but the home src\/engine\/audio\.ts is outside them/.test(scoped.out),
      `a row with within: the home inside confirms (a new file too), the home outside is refused, a bare file is told its one symbol, exit 1 (exit ${scoped.code})\n${scoped.code !== 1 ? scoped.out : ''}`);

    const blind = run(planFile('blind.md', plan(row('load', 'reuse', 'src/engine/audio.ts#loadSound'), row('mix', 'reuse', 'src/mixer/mix.ts#mix'))));
    ok(blind.code === 3 && /NOT CHECKED — 1 of 2 could not be looked at \(none refused\)/.test(blind.out), `a file not in the program: exit 3, its own verdict (exit ${blind.code})`);
    ok(/candidates: HELD — leave-one-out 0 of 3 — NOT JUDGED: the floor is not ruled/.test(blind.out), 'no floor ruled: HELD, NOT JUDGED');

    const none = run(planFile('none.md', '# Phase\n\nNo table here.\n'));
    ok(none.code === 1 && /REFUSED — the plan has no heading named "Placement"/.test(none.out) && /\| job \| verdict \| home \| touches \| reason \|/.test(none.out),
      `no table: exit 1 with the shape printed (exit ${none.code})`);

    // A floor ruled and met: the candidates come back on their own, as a reading.
    const open = run(planFile('open.md', plan(row('load a sound', 'reuse', 'src/engine/audio.ts#loadSound', 'snd'), row('read the volume', 'reuse', 'src/engine/audio.ts#VOLUME'))), ['--settings', floor(0, 'f0.json')]);
    ok(open.code === 0 && /candidates: HOME engine .*\(a reading; it refuses nothing\)/.test(open.out) && /candidates: NOT PLACED — the row names no resource/.test(open.out) && !/candidates: HELD/.test(open.out),
      `a floor met: each row's touched resources are placed (exit ${open.code})`);

    const ran = pass + fail - before;
    ok(ran + 1 === GATED, `the skip count matches the cases this block runs (${ran + 1} of ${GATED})`);
  }
}

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* best effort */ }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
