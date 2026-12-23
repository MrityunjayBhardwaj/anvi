#!/usr/bin/env node
// Test: an export the plan did not place is TOLD, never refused (#649).
//
// The plan in force is the one the session last checked with `ownership-index.js --plan`
// (hooks/plan-placement.js records it); the edit hook re-reads its table from the file on every
// edit. HERMETIC: every spawned hook gets its own HOME, so the machine's registry, cache and
// notices cannot colour a result. The package's imports and exports are read by a line scanner
// named in the registry entry, the contract the TypeScript extractor meets (observed separately,
// gated on STRUCTURE_TS_FROM).
//
// EVERY NOTICE HAS A MUST-NOT BESIDE IT: an unplaced export against the same export placed by a
// row, by a new row in its component, already on disk, in another session, in another package's
// plan, and in a refused edit. "Could not look" (no exports read, a table that cannot be read) is
// said, never read as "placed".

'use strict';
require('./meter-sandbox');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

let pass = 0, fail = 0;
const ok = (cond, msg) => cond ? (pass++, console.log(`  ✓ ${msg}`)) : (fail++, console.log(`  ✗ ${msg}`));

const ROOT = path.join(__dirname, '..');
const HOOK = path.join(ROOT, 'hooks', 'structure-guard-hook.js');
const H = require(HOOK);
const R = require(path.join(ROOT, 'hooks', 'structure-rules.js'));
const S = require(path.join(ROOT, 'hooks', 'structure-graph.js'));
const PP = require(path.join(ROOT, 'hooks', 'plan-placement.js'));
const HOT = path.join(ROOT, 'scripts', 'hot-paths.js');

const DIR = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'anvi-placement-notice-')));
const HOME = path.join(DIR, 'home');
const PKG = path.join(DIR, 'pkg');
const STATE = path.join(HOME, '.claude', 'structure-guard-cache');
fs.mkdirSync(path.join(HOME, '.claude'), { recursive: true });
const put = (rel, text) => { const f = path.join(PKG, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
put('src/low/a.ts', 'export const a = 1;\n');
put('src/mid/m.ts', "import { a } from '../low/a';\nexport const m = a;\nexport function kept() {}\n");
put('src/top/t.ts', 'export const up = 1;\n');

const EXTRACTOR = path.join(DIR, 'line-extractor.js');
fs.writeFileSync(EXTRACTOR, `
const fs = require('fs'), path = require('path');
module.exports = { create: (pkgDir, entry) => ({
  id: 'lines@1', configFiles: [],
  edges(rel, content) {
    const found = new Map(); let unresolved = 0;
    for (const m of content.matchAll(/^(import|export)\\b[^'"]*?(?:from\\s+)?['"](\\.[^'"]+)['"]/gm)) {
      const base = path.posix.join(path.posix.dirname(rel), m[2]);
      const t = [base + '.ts', base + '/index.ts'].find(x => fs.existsSync(path.join(pkgDir, x)));
      if (!t) { unresolved++; continue; }
      found.set(t, false);
    }
    const defines = [...new Set([...content.matchAll(/^(?:export\\s+)?function\\s+(\\w+)\\s*\\(/gm)].map(m => m[1]))].sort();
    // Exports (#649), by line: \`export function|const|class x\`. \`noExports\` reads none, as an extractor that does not read them.
    const exports = [...new Set([...content.matchAll(/^export\\s+(?:function|const|class)\\s+(\\w+)/gm)].map(m => m[1]))].sort();
    return { edges: [...found], unresolved, defines, ...(entry.noExports ? {} : { exports }) };
  },
}) };
`);
const DESIGN = path.join(DIR, 'design.json');
put('src/api/index.ts', 'export const v = 1;\n');
put('src/api/core.ts', 'export const c = 1;\n');
fs.writeFileSync(DESIGN, JSON.stringify({ root: 'src', components: { low: { dirs: ['low'] }, mid: { dirs: ['mid'] }, top: { dirs: ['top'] }, api: { dirs: ['api'], entrance: { files: ['api/index.ts'] } } },
  allowed: [['mid', 'low'], ['top', 'mid'], ['top', 'low']] }));
const BASELINE = path.join(DIR, 'baseline.json');
fs.writeFileSync(BASELINE, JSON.stringify({ rules: { divergence: [], cycle: [] } }));
const REGISTRY = path.join(HOME, '.claude', 'structure-guard.json');
const register = extra => fs.writeFileSync(REGISTRY, JSON.stringify({ packages: [{ dir: PKG, design: DESIGN, baseline: BASELINE, extractor: EXTRACTOR, cache: path.join(DIR, 'cache.json'), ...extra }] }));
register({});

const PLAN = path.join(DIR, 'PLAN.md');
const HEAD = '## Placement\n\n| job | verdict | home | touches | reason |\n|---|---|---|---|---|\n';
const writePlan = (...rows) => fs.writeFileSync(PLAN, `# Phase\n\n${HEAD}${rows.join('\n')}\n`);
const HELD_GATE = { open: false, k: 2, n: 10, verdict: 'below the floor', line: '2 of 10 = 0.200 — BELOW the floor 0.8' };
const recordFor = (sid, extra = {}) => PP.recordPlan(STATE, sid, { version: 1, session: sid, plan: PLAN, package: PKG, status: 'CONFIRMED', gate: HELD_GATE, ...extra });

function hook(payload) {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(payload), encoding: 'utf8', timeout: 20000, env: { ...process.env, HOME } });
  let out = {}; try { out = JSON.parse(r.stdout || '{}'); } catch { out = {}; }
  const hs = out.hookSpecificOutput || {};
  return { exit: r.status, denied: hs.permissionDecision === 'deny', reason: hs.permissionDecisionReason || '', context: hs.additionalContext || '' };
}
const edit = (rel, from, to, session) => ({ session_id: session, cwd: PKG, tool_name: 'Edit', tool_input: { file_path: path.join(PKG, rel), old_string: from, new_string: to, replace_all: false } });
const write = (rel, content, session) => ({ session_id: session, cwd: PKG, tool_name: 'Write', tool_input: { file_path: path.join(PKG, rel), content } });
const NOTICE = /NOT IN THE PLAN \(a notice, not a refusal\)/;
const logRows = () => { try { return fs.readFileSync(path.join(STATE, H.PLACEMENT_LOG), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const fires = () => logRows().filter(r => r.kind !== 'seen');
// Every new export seen under a plan, placed or not (#650 --placement's denominator): "name:placed|unplaced".
const seen = sid => logRows().filter(r => r.kind === 'seen' && r.session === sid).map(r => `${r.name}:${r.placed ? 'placed' : 'unplaced'}`).join();

console.log('\nWHAT A ROW PLACES — runs everywhere:');
{
  const rows = PP.parseTable(`${HEAD}| a | reuse | src/mid/m.ts#m | | |\n| b | extend | src/mid/m.ts#grow | | r |\n| c | new | top | | r |\n| d | extend/reuse | src/low/a.ts#odd | | |\n`).rows;
  const u = (rel, component, added, isNew = false) => PP.unplaced(rows, { rel, component, added, isNew }).map(x => x.name === null ? '(file)' : x.name).join(',');
  ok(u('src/mid/m.ts', 'mid', ['grow', 'other']) === 'other', 'an export a row names is placed; another in the same file is not');
  ok(u('src/top/x.ts', 'top', ['anything']) === '', 'a new row in the component places every export there');
  ok(u('src/low/a.ts', 'low', ['odd']) === 'odd', 'a row with no single verdict places nothing');
  ok(u('src/low/new.ts', 'low', [], true) === '(file)', 'a new file with no export, which no row places, is itself unplaced');
  ok(u('src/top/new.ts', 'top', [], true) === '', 'a new file in a component a new row names is placed');
  ok(u('src/mid/m.ts', undefined, ['grow']) === '', 'a file in no component: a named row still places it');
  // A new row naming its file places that file only, and only its name when it gives one (#834).
  const fr = PP.parseTable(`${HEAD}| a | new | top (src/top/x.ts) | | r |\n| b | new | top (src/top/y.ts#f) | | r |\n| c | extend | src/mid/index.ts | | r |\n| d | reuse | src/low/a.ts#a | | |\n`).rows;
  const v = (rel, component, added, isNew = false, entrance = false) => PP.unplaced(fr, { rel, component, added, isNew, entrance }).map(x => x.name === null ? '(file)' : x.name).join(',');
  ok(v('src/top/x.ts', 'top', ['p', 'q']) === '' && v('src/top/z.ts', 'top', ['p']) === 'p' && v('src/top/z.ts', 'top', [], true) === '(file)',
    'a new row naming a file places every export in that file, and nothing elsewhere in the component, a new file included');
  ok(v('src/top/y.ts', 'top', ['f', 'g']) === 'g' && v('src/top/y.ts', 'top', [], true) === '', 'a new row naming file#name places that name only; the new file itself is placed');
  ok(v('src/mid/index.ts', 'mid', ['f', 'a', 'other'], false, true) === '' && v('src/mid/index.ts', 'mid', ['f', 'a', 'other']) === 'f,a,other',
    'an entrance: a bare extend row places it; must-not: the same file not declared an entrance is placed by no bare row');
  const er = PP.parseTable(`${HEAD}| b | new | top (src/top/y.ts#f) | | r |\n| d | reuse | src/low/a.ts#a | | |\n`).rows;
  const w = (entrance) => PP.unplaced(er, { rel: 'src/mid/index.ts', component: 'mid', added: ['f', 'a', 'other'], isNew: false, entrance }).map(x => x.name).join(',');
  ok(w(true) === 'other' && w(false) === 'f,a,other', `an entrance re-export is placed by any row that places the name; another name is not, and off the entrance nothing is (${w(true)} / ${w(false)})`);
  ok(PP.planInForce(STATE, 'nobody') === null && PP.planInForce(STATE, null) === null, 'no record for the session: no plan in force (null), and no session is no plan');
}

console.log('\nTHE NOTICE THROUGH THE HOOK:');
{
  writePlan('| read a | reuse | src/low/a.ts#a | | |', '| keep m | extend | src/mid/m.ts#m | | it is the value |');
  // Must-not first: no plan in force for this session.
  const none = hook(edit('src/mid/m.ts', 'export const m = a;\n', 'export const m = a;\nexport function extra() {}\n', 'sess-none'));
  ok(none.exit === 0 && !none.denied && !NOTICE.test(none.context), `no plan in force: silent (exit ${none.exit})`);
  ok(seen('sess-none') === '', 'must-not: with no plan in force, no new export is logged as seen');

  recordFor('sess-1');
  const t0 = Date.now();
  const first = hook(edit('src/mid/m.ts', 'export const m = a;\n', 'export const m = a;\nexport function extra() {}\n', 'sess-1'));
  const hookMs = Date.now() - t0;
  ok(first.exit === 0 && !first.denied && NOTICE.test(first.context) && /this edit adds the export extra to src\/mid\/m\.ts \(mid\), and the plan's placement table does not place it/.test(first.context),
    `an unplaced export is told, not refused (exit ${first.exit}): ${(first.context.split('\n').find(l => NOTICE.test(l)) || first.context).slice(0, 160)}`);
  ok(new RegExp(`\\(${PLAN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)`).test(first.context) && /Add it to the table with a reason, or move it into the home the table gives its job/.test(first.context),
    'the notice names the plan and the two ways to turn it off');
  ok(/A candidate home is HELD — leave-one-out 2 of 10 = 0\.200 — BELOW the floor 0\.8; none is offered until it meets the floor \(#795\)/.test(first.context),
    'the candidate is HELD with k of n and the floor, never "no candidate"');
  ok(/wrong-fire --kind placement --package .* --file src\/mid\/m\.ts --name extra --reason/.test(first.context), 'the notice carries the command that records it as wrong');
  ok(first.context.split('\n').filter(l => NOTICE.test(l)).length === 1 && !/the export (kept|m) /.test(first.context), 'must-not: exports already on disk (m, kept) are not said; one notice, for extra');
  const f1 = fires();
  ok(f1.length === 1 && f1[0].kind === 'fired' && f1[0].name === 'extra' && f1[0].file === 'src/mid/m.ts' && f1[0].plan === PLAN && f1[0].session === 'sess-1',
    `the fire is logged for the --placement report and wrong-fire counting (${JSON.stringify(f1[0] || null)})`);
  ok(seen('sess-1') === 'extra:unplaced', `the new export is logged as seen, unplaced — the report's denominator (${seen('sess-1')})`);

  const again = hook(edit('src/mid/m.ts', 'export const m = a;\n', 'export const m = a;\nexport function extra() {}\n', 'sess-1'));
  ok(!NOTICE.test(again.context) && fires().length === 1, 'the same export in the same session is not told again, nor logged again');
  const both = hook(edit('src/mid/m.ts', 'export const m = a;\n', 'export const m = a;\nexport function extra() {}\nexport function extra2() {}\n', 'sess-1'));
  const logged = fires().filter(r => r.session === 'sess-1').map(r => r.name).join();
  ok(/the export extra2/.test(both.context) && !/the export extra to/.test(both.context) && logged === 'extra,extra2',
    `an edit adding a told export and a new one: only the new one is told and logged (logged: ${logged})`);
  ok(seen('sess-1') === 'extra:unplaced,extra2:unplaced', `each new export is seen once per session, the first sighting kept (${seen('sess-1')})`);

  // The plan gains the row: the table is re-read from the file, so the notice is off at once.
  recordFor('sess-2');
  writePlan('| read a | reuse | src/low/a.ts#a | | |', '| keep m | extend | src/mid/m.ts#m | | it is the value |', '| extra | extend | src/mid/m.ts#extra | | the plan grew |');
  const placed = hook(edit('src/mid/m.ts', 'export const m = a;\n', 'export const m = a;\nexport function extra() {}\n', 'sess-2'));
  ok(placed.exit === 0 && !NOTICE.test(placed.context), 'must-not: once the table places it (re-read from the file), nothing is said');
  const other = hook(edit('src/mid/m.ts', 'export const m = a;\n', 'export const m = a;\nexport function another() {}\n', 'sess-2'));
  ok(NOTICE.test(other.context) && /the export another/.test(other.context), 'a different unplaced export in the same file still is');
  ok(seen('sess-2') === 'extra:placed,another:unplaced', `a placed export is seen as placed, an unplaced one as unplaced (${seen('sess-2')})`);

  // A new row in the component places what lands there.
  recordFor('sess-3');
  writePlan('| draw | new | top | | rejected src/mid/m.ts#m (a value, not a drawing) |');
  const inNew = hook(edit('src/top/t.ts', 'export const up = 1;\n', 'export const up = 1;\nexport function draw() {}\n', 'sess-3'));
  ok(!NOTICE.test(inNew.context), 'must-not: an export in the component a new row names is placed');
  const outNew = hook(edit('src/low/a.ts', 'export const a = 1;\n', 'export const a = 1;\nexport function draw() {}\n', 'sess-3'));
  ok(NOTICE.test(outNew.context) && /src\/low\/a\.ts \(low\)/.test(outNew.context), 'the same export in another component is told');

  // A new file.
  const nf = hook(write('src/low/fresh.ts', 'const local = 1;\n', 'sess-3'));
  ok(NOTICE.test(nf.context) && /this edit creates src\/low\/fresh\.ts \(low\), and no row of the plan's placement table places anything in it/.test(nf.context) && !/--name/.test(nf.context.split('\n').find(l => NOTICE.test(l)) || ''),
    'a new file no row places is told as a file, with no name');
  ok(!seen('sess-3').split(',').some(x => x.startsWith('null')) && seen('sess-3').startsWith('draw:placed'), `a new file with no export adds no seen row; the export in the new row's component is seen as placed (${seen('sess-3')})`);
  const nf2 = hook(write('src/low/fresh2.ts', 'export function helper() {}\n', 'sess-3'));
  ok(NOTICE.test(nf2.context) && /the export helper to src\/low\/fresh2\.ts/.test(nf2.context), 'a new file\'s unplaced export is told by name');
  const nf3 = hook(write('src/top/fresh.ts', 'export function draw2() {}\n', 'sess-3'));
  ok(!NOTICE.test(nf3.context), 'must-not: a new file in the component a new row names');

  // A new row naming its file, and the design's entrance, through the hook (#834).
  writePlan('| count | new | api (src/api/core.ts#count) | | rejected src/api/core.ts#c (a constant) |');
  recordFor('sess-834');
  const inFile = hook(edit('src/api/core.ts', 'export const c = 1;\n', 'export const c = 1;\nexport function count() {}\n', 'sess-834'));
  ok(inFile.exit === 0 && !NOTICE.test(inFile.context), 'must-not: the name a new row places in its file');
  const sideFile = hook(write('src/api/zzz.ts', 'export function stray() {}\n', 'sess-834'));
  ok(NOTICE.test(sideFile.context) && /the export stray to src\/api\/zzz\.ts \(api\)/.test(sideFile.context), 'another file in the same component is told: a row naming its file places no other (#834)');
  const viaDoor = hook(edit('src/api/index.ts', 'export const v = 1;\n', 'export const v = 1;\nexport const count = 2;\n', 'sess-834'));
  ok(viaDoor.exit === 0 && !NOTICE.test(viaDoor.context), `the entrance re-exporting a name the plan places: placed, by the design (${(viaDoor.context.split('\n').find(l => NOTICE.test(l)) || '').slice(0, 120)})`);
  const viaDoor2 = hook(edit('src/api/index.ts', 'export const v = 1;\n', 'export const v = 1;\nexport const unplanned = 2;\n', 'sess-834'));
  ok(NOTICE.test(viaDoor2.context) && /the export unplanned to src\/api\/index\.ts \(api\)/.test(viaDoor2.context), 'the entrance adding a name no row places is still told');

  // Another package's plan is not this package's.
  PP.recordPlan(STATE, 'sess-4', { version: 1, session: 'sess-4', plan: PLAN, package: path.join(DIR, 'elsewhere'), gate: HELD_GATE });
  const foreign = hook(edit('src/low/a.ts', 'export const a = 1;\n', 'export const a = 1;\nexport function z() {}\n', 'sess-4'));
  ok(foreign.exit === 0 && !NOTICE.test(foreign.context), 'must-not: a plan recorded for another package is not read here');

  // A refused edit carries no notice: the refusal is the one answer.
  recordFor('sess-5');
  writePlan('| read a | reuse | src/low/a.ts#a | | |');
  const refused = hook(edit('src/low/a.ts', 'export const a = 1;\n', "import { up } from '../top/t';\nexport const a = up;\nexport function z() {}\n", 'sess-5'));
  ok(refused.exit === 2 && refused.denied && !NOTICE.test(refused.reason + refused.context), `must-not: a refused edit carries no placement notice (exit ${refused.exit})`);
  ok(seen('sess-5') === '', 'must-not: an export in a refused edit is not logged as seen (it was not written)');

  // The gate open: the candidate points at the placer instead of HELD.
  recordFor('sess-6', { gate: { open: true, k: 9, n: 10, verdict: 'meets the floor', line: '9 of 10 = 0.900 — meets the floor 0.8' } });
  const open = hook(edit('src/low/a.ts', 'export const a = 1;\n', 'export const a = 1;\nexport function y() {}\n', 'sess-6'));
  ok(NOTICE.test(open.context) && /The placer meets its floor \(leave-one-out 9 of 10/.test(open.context) && !/HELD/.test(open.context), 'with the floor met, the notice points at the placer, not HELD');

  // Could not look: a table that cannot be read, and an extractor that reads no exports.
  recordFor('sess-7');
  fs.writeFileSync(PLAN, '# Phase\n\nno table\n');
  const unread = hook(edit('src/low/a.ts', 'export const a = 1;\n', 'export const a = 1;\nexport function x() {}\n', 'sess-7'));
  ok(/NOT MEASURED in pkg — the session's plan in force: the plan has no heading named "Placement"/.test(unread.context) && /that is not "placed"/.test(unread.context) && !NOTICE.test(unread.context),
    'a plan whose table cannot be read: NOT MEASURED, never "placed"');
  writePlan('| read a | reuse | src/low/a.ts#a | | |');
  register({ noExports: true, cache: path.join(DIR, 'cache-noexports.json') });
  recordFor('sess-8');
  const blind = hook(edit('src/low/a.ts', 'export const a = 1;\n', 'export const a = 1;\nexport function w() {}\n', 'sess-8'));
  ok(/NOT MEASURED in pkg — the graph carries no exports/.test(blind.context) && !NOTICE.test(blind.context), 'an extractor that reads no exports: NOT MEASURED');
  register({});

  // In process: what the notice costs inside the hook's budget.
  recordFor('sess-9');
  const d = H.evaluate(edit('src/low/a.ts', 'export const a = 1;\n', 'export const a = 1;\nexport function v() {}\n', 'sess-9'),
    { registry: JSON.parse(fs.readFileSync(REGISTRY, 'utf8')), readFile: f => fs.readFileSync(f, 'utf8'), rules: R, graph: S, stateDir: STATE });
  ok(d.decision === 'allow' && d.placement && d.placement.unplaced.map(x => x.name).join() === 'v' && typeof d.placement.ms === 'number',
    `in process: unplaced v, read in ${d.placement && d.placement.ms} ms (the whole hook run above took ${hookMs} ms)`);
  console.log(`    timing: the placement read took ${d.placement && d.placement.ms} ms inside evaluate; a spawned hook run took ${hookMs} ms; budget ${H.HOOK_BUDGET_MS} ms`);

  // A wrong fire is recorded beside the fires.
  const wf = spawnSync(process.execPath, [HOT, 'wrong-fire', '--kind', 'placement', '--package', PKG, '--file', 'src/mid/m.ts', '--name', 'extra', '--reason', 'part of keep m', '--state-dir', STATE], { encoding: 'utf8' });
  const rows = fires();
  ok(wf.status === 0 && rows.some(r => r.kind === 'wrong' && r.name === 'extra' && r.reason === 'part of keep m'), `wrong-fire --kind placement appends a wrong row (exit ${wf.status})`);
  const wf2 = spawnSync(process.execPath, [HOT, 'wrong-fire', '--kind', 'placement', '--package', PKG, '--reason', 'x', '--state-dir', STATE], { encoding: 'utf8' });
  ok(wf2.status !== 0 && /missing --file/.test(wf2.stdout + wf2.stderr), 'wrong-fire --kind placement without --file is refused');

  // The --placement report (#650) over the log the hook above really wrote.
  const rep = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'ownership-index.js'), '--placement', '--package', PKG], { encoding: 'utf8', timeout: 30000, env: { ...process.env, HOME } });
  const all = logRows();
  const s1 = all.filter(r => r.session === 'sess-1');
  const sn = all.filter(r => r.kind === 'seen');
  ok(rep.status === 0 && new RegExp(`sess-1: ${s1.filter(r => r.kind === 'fired').length} notices · new exports placed by the plan: 0 of ${s1.filter(r => r.kind === 'seen').length} \\(0%\\)`).test(rep.stdout)
    && new RegExp(`placed by the plan when first written: ${sn.filter(r => r.placed).length} of ${sn.length} `).test(rep.stdout)
    && /1 recorded as wrong/.test(rep.stdout) && /NOT COUNTED: \d+ plan checks recorded before verdicts were kept/.test(rep.stdout),
    `--placement reads the log the hook wrote (exit ${rep.status}): ${(rep.stdout.split('\n').find(l => /first written/.test(l)) || rep.stdout.slice(0, 200)).trim()}`);
}

const GATED = 6;
console.log('\nTHE REAL EXTRACTOR AND THE RECORD — run when STRUCTURE_TS_FROM names a directory TypeScript 5 resolves from:');
{
  const from = process.env.STRUCTURE_TS_FROM;
  let tsDir = null;
  try { tsDir = from && path.dirname(require.resolve('typescript/package.json', { paths: [from] })); } catch { tsDir = null; }
  if (!tsDir) console.log(`  - skipped ${GATED} cases: ${from ? `no TypeScript resolves from ${from}` : 'STRUCTURE_TS_FROM is not set'}`);
  else {
    const before = pass + fail;
    const Q = path.join(DIR, 'tspkg');
    const q = (rel, text) => { const f = path.join(Q, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
    fs.mkdirSync(path.join(Q, 'node_modules'), { recursive: true });
    fs.symlinkSync(tsDir, path.join(Q, 'node_modules', 'typescript'));
    q('tsconfig.json', JSON.stringify({ compilerOptions: { target: 'ESNext', module: 'ESNext', moduleResolution: 'bundler', strict: true, noEmit: true }, include: ['src'] }));
    q('src/engine/audio.ts', 'export function loadSound(n: string) { return n; }\nexport type Kind = string;\n');
    const design = { root: 'src', components: { engine: { dirs: ['engine'], purpose: 'plays sound' } }, allowed: [] };
    const df = path.join(DIR, 'ts-design.json'); fs.writeFileSync(df, JSON.stringify(design));
    const ex = S.tsExtractor(Q);
    ok(!ex.notMeasured && /\+exports$/.test(ex.id), `the extractor id names that it reads exports (${ex.id || ex.notMeasured})`);
    const cache = path.join(DIR, 'ts-cache.json');
    S.buildGraph({ pkgDir: Q, design, extractor: ex, cachePath: cache, proposed: null });
    const b = S.buildGraph({ pkgDir: Q, design, extractor: ex, cachePath: cache,
      proposed: { rel: 'src/engine/audio.ts', content: 'export function loadSound(n: string) { return n; }\nexport type Kind = string;\nexport const VOLUME = 1;\nexport interface I {}\nconst local = 2;\nfunction inner() { return local; }\n' } });
    const after = b.graph.exported ? [...(b.graph.exported.get('src/engine/audio.ts') || [])].sort().join() : 'NO EXPORTS READ';
    ok(b.graph.exportedBefore && [...b.graph.exportedBefore].join() === 'loadSound' && after === 'VOLUME,loadSound' && b.graph.proposedIsNew === false,
      `before and after an edit: loadSound on disk, VOLUME added; a type, an interface, an unexported const and function are not exports (${after})`);
    const old = JSON.parse(fs.readFileSync(cache, 'utf8'));
    for (const f of Object.values(old.files)) delete f.exports;
    fs.writeFileSync(cache, JSON.stringify(old));
    const stale = S.buildGraph({ pkgDir: Q, design, extractor: ex, cachePath: cache, proposed: null });
    ok(stale.graph.exported === null, 'a cache entry with no exports reads as "could not look" (null), never "exports none"');

    // The plan check records the plan in force for the session, with the gate.
    fs.writeFileSync(path.join(DIR, 'ts-plan.md'), `${HEAD}| load | reuse | src/engine/audio.ts#loadSound | | |\n`);
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'ownership-index.js'), '--design', df, '--package', Q, '--typescript', tsDir, '--plan', path.join(DIR, 'ts-plan.md'), '--session', 'sess-ts'],
      { encoding: 'utf8', timeout: 120000, env: { ...process.env, HOME } });
    const rec = (() => { try { return JSON.parse(fs.readFileSync(PP.planRecordPath(STATE, 'sess-ts'), 'utf8')); } catch { return null; } })();
    ok(r.status === 0 && /plan in force: recorded for session sess-ts/.test(r.stdout) && rec && rec.plan === path.join(DIR, 'ts-plan.md') && rec.package === fs.realpathSync(Q) &&
      rec.gate && rec.gate.open === false && /NOT JUDGED/.test(rec.gate.line) && rec.verdicts && rec.verdicts.rows === 1 && rec.verdicts.new === 0 && rec.verdicts.newWithReason === 0,
      `--plan --session records the plan, the package, the gate and the verdict counts (exit ${r.status}; ${rec ? `${rec.gate.line}; ${JSON.stringify(rec.verdicts)}` : 'no record'})`);
    const r2 = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'ownership-index.js'), '--design', df, '--package', Q, '--typescript', tsDir, '--plan', path.join(DIR, 'ts-plan.md')],
      { encoding: 'utf8', timeout: 120000, env: { ...process.env, HOME, CLAUDE_CODE_SESSION_ID: '' } });
    ok(r2.status === 0 && /plan in force: NOT RECORDED — no session/.test(r2.stdout), 'no session: NOT RECORDED, said');

    const ran = pass + fail - before;
    ok(ran + 1 === GATED, `the skip count matches the cases this block runs (${ran + 1} of ${GATED})`);
  }
}

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* best effort */ }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
