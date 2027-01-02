#!/usr/bin/env node
// Test: the structure reports write their answer as data a screen can read (#841).
//
// WHAT IS BEING PINNED. `structure-guard.js --json` (the ordinary report and --proposed) and
// `ownership-index.js --json` (--placement, --plan, --owners, and the index) write a file that
// carries which guard answered, what it judged, every finding with its rule, key, state,
// component, owner and due date, and an explicit status for anything it could not look at.
//
// THE CASES THAT MATTER MOST are the ones where a reader would be misled by silence: a run that
// stops NOT MEASURED — for its input, its arguments, a design mismatch, or a crash — must REPLACE
// the file with one that says so, because an earlier run's file left in place reads as today's
// answer. Each such case starts from a stale file that says "clean", so a run that writes nothing
// goes red. And the text and the exit codes must be what they were: the text run with --json,
// less the line naming the file, is compared with the same run without it.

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
const INDEX = path.join(ROOT, 'scripts', 'ownership-index.js');
const G = require(GUARD);
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'anvi-report-json-'));
const write = (name, v) => { const f = path.join(DIR, name); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v)); return f; };
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const run = (tool, args, opt = {}) => spawnSync(process.execPath, [...(opt.pre || []), tool, ...args], { encoding: 'utf8', timeout: 60000, ...(opt.env ? { env: opt.env } : {}) });
const STALE = { version: 1, tool: 'structure-guard.js', status: 'clean', exit: 0, stale: true };
const stale = name => write(name, STALE);

// The analyser's shape for { 'src/x.ts': ['src/y.ts'] } — the same builder test/structure-guard.test.js checks against real output.
function cruise(spec) {
  const rec = d => ({ module: './' + path.basename(d, '.ts'), moduleSystem: 'es6', dynamic: false, exoticallyRequired: false, dependencyTypes: ['local', 'import'],
    resolved: d, coreModule: false, followable: true, couldNotResolve: false, matchesDoNotFollow: false, circular: false, valid: true });
  return { modules: Object.entries(spec).map(([s, ds]) => ({ source: s, dependencies: ds.map(rec), dependents: [], orphan: false, valid: true })) };
}
const design = (components, allowed = []) => ({ root: 'src', components, allowed });
const LOWMID = design({ low: { dirs: ['low'] }, mid: { dirs: ['mid'] } }, [['mid', 'low']]);
const HELD = 'src/low/a.ts -> src/mid/b.ts', NEW = 'src/low/c.ts -> src/mid/b.ts', GONE = 'src/low/z.ts -> src/mid/b.ts', FLIP = 'src/mid/b.ts -> src/low/d.ts';
const d = write('design.json', LOWMID);
const g = write('graph.json', cruise({ 'src/low/a.ts': ['src/mid/b.ts'], 'src/low/c.ts': ['src/mid/b.ts'], 'src/mid/b.ts': ['src/low/d.ts'], 'src/low/d.ts': [] }));
const gClean = write('clean.json', cruise({ 'src/mid/b.ts': ['src/low/d.ts'], 'src/mid/e.ts': ['src/low/d.ts'], 'src/low/d.ts': [] }));
const base = write('base.json', { designId: G.designId(LOWMID), rules: { divergence: [HELD, GONE], cycle: [] },
  owed: { divergence: { [HELD]: { owner: 'low', due: '2026-01-01' }, [GONE]: { owner: 'low', due: null } } } });

console.log('\nTHE REPORT — every finding with its rule, key, state, component, owner and due date:');
{
  const out = stale('r.json');
  const r = run(GUARD, ['--design', d, '--graph', g, '--baseline', base, '--json', out]);
  const j = read(out);
  ok(r.status === 1 && j.exit === 1 && j.status === 'new' && j.mode === 'report' && !j.stale, `a run with a NEW violation writes status "new" and the exit it returned (exit ${r.status}, file ${j.status}/${j.exit})`);
  const by = k => j.findings.find(f => f.key === k);
  ok(by(NEW) && by(NEW).rule === 'divergence' && by(NEW).state === 'new' && by(NEW).component === 'low' && by(NEW).owner === null && by(NEW).due === null,
     `the new finding carries rule, state "new" and component, and no owner or date it was never given (${JSON.stringify(by(NEW))})`);
  ok(by(HELD) && by(HELD).state === 'held' && by(HELD).owner === 'low' && by(HELD).due === '2026-01-01',
     `a held finding carries the owner and due date the baseline records for it (${JSON.stringify(by(HELD))})`);
  ok(by(GONE) && by(GONE).state === 'fixed', 'a baselined key that no longer occurs is listed as fixed');
  ok(j.rules.divergence.status === 'measured' && j.rules.divergence.new === 1 && j.rules.divergence.held === 1 && j.rules.divergence.fixed === 1 && j.rules.divergence.examined > 0,
     `each rule says it was measured, with its counts (${JSON.stringify(j.rules.divergence)})`);
  ok(j.rules.owner && j.rules.owner.status && j.ownership.status === 'no ledger' && j.symbols.status === 'no door or fields row',
     `what the design gives nothing to judge is said, not left out (ownership "${j.ownership.status}", symbols "${j.symbols.status}")`);
  ok(j.due.status === 'recorded' && j.due.pastDue.length === 1 && j.due.pastDue[0].key === HELD && j.due.undated === 1,
     `past-due entries are listed (${JSON.stringify(j.due.pastDue)})`);
  ok(j.instrument.design.id === G.designId(LOWMID) && j.instrument.baseline.status === 'design in force' && j.instrument.baseline.designId === G.designId(LOWMID) &&
     j.instrument.source.graph === path.resolve(g) && j.instrument.examined.modules === 4,
     'the instrument names the design id, the baseline and how it stands to the design, the source, and what was examined');
  const gi = j.instrument.guard;
  ok(gi && (gi.from === 'checkout' ? /^[0-9a-f]{40}$/.test(gi.commit) : gi.from === 'locked copy' ? !!gi.commit : !!gi.why),
     `it names the guard that answered (${gi && gi.from} ${gi && gi.commit})`);
  ok(j.divergence.pairs.some(p => p.pair === 'low -> mid' && p.count === 2 && p.new === 1), 'divergences by pair carry their NEW count');

  const plain = run(GUARD, ['--design', d, '--graph', g, '--baseline', base]);
  const less = r.stdout.split('\n').filter(l => !/report written:/.test(l)).join('\n');
  // Compared whole, blank lines and all: the only line --json may add is the one naming the file.
  ok(plain.status === r.status && plain.stdout === less, 'the text and the exit code are those of the same run without --json, less the line naming the file');

  const clean = run(GUARD, ['--design', d, '--graph', gClean, '--json', stale('c.json')]);
  const jc = read(path.join(DIR, 'c.json'));
  ok(clean.status === 0 && jc.status === 'clean' && jc.exit === 0 && jc.instrument.baseline.status === 'none given', `a clean run says "clean", and that no baseline was given (exit ${clean.status})`);
}

console.log('\nCOULD NOT LOOK — every NOT MEASURED exit replaces the file with one that says so:');
{
  const cases = [
    ['an empty graph', ['--design', d, '--graph', write('empty.json', { modules: [] })], /nothing was examined|0 modules|empty/i],
    ['an unknown argument', ['--design', d, '--graph', g, '--baselien', base], /--baselien/],
    ['a baseline measured under another design', ['--design', d, '--graph', g, '--baseline', write('other.json', { designId: 'sha256:0000', rules: { divergence: [] } })], /design/],
    ['--json beside --write-baseline', ['--design', d, '--graph', g, '--write-baseline', path.join(DIR, 'never.json')], /does not go with --write-baseline/],
    ['--json beside the agreement check', ['--design', d, '--graph', g, '--package', DIR], /agreement check/],
  ];
  for (const [what, args, why] of cases) {
    const out = stale(`nm-${pass + fail}.json`);
    const r = run(GUARD, [...args, '--json', out]);
    const j = read(out);
    ok(r.status === 2 && j.status === 'not-measured' && j.exit === 2 && why.test(j.why) && j.why && r.stdout.includes(j.why.split('\n')[0].slice(0, 40)) && !j.stale,
       `${what}: exit 2 and a "not-measured" file with the reason the text gives (file ${j.status}: ${String(j.why).slice(0, 70)})`);
  }
  ok(!fs.existsSync(path.join(DIR, 'never.json')), 'the refused --write-baseline wrote no baseline');

  // A crash: the rules module is made to throw while judging, before the guard's own code can catch it.
  const pre = write('crash.js', `require(${JSON.stringify(path.join(ROOT, 'hooks', 'structure-rules.js'))}).judge = () => { throw new Error('planted crash'); };`);
  const out = stale('crash.json');
  const r = run(GUARD, ['--design', d, '--graph', g, '--json', out], { pre: ['-r', pre] });
  const j = read(out);
  ok(r.status === 2 && j.status === 'not-measured' && /planted crash/.test(j.why), `a crash writes "not-measured" with the error (exit ${r.status}, file ${j.status}: ${j.why})`);
}

console.log('\n--proposed — what a design change reclassifies, as data:');
{
  const out = stale('p.json');
  // The direction turned round: low may import mid, mid may not import low.
  const looser = write('turned.json', design({ low: { dirs: ['low'] }, mid: { dirs: ['mid'] } }, [['low', 'mid']]));
  const r = run(GUARD, ['--design', d, '--graph', g, '--baseline', base, '--proposed', looser, '--json', out]);
  const j = read(out);
  ok(r.status === 1 && j.mode === 'proposed' && j.status === 'reclassified' && j.exit === 1, `a proposal that reclassifies says so (exit ${r.status}, ${j.status})`);
  const keys = (j.divergence.stopBeing || []).map(x => x.key).sort();
  ok(keys.join() === [HELD, NEW].sort().join() && j.divergence.stopBeing.every(x => /declared/.test(x.now) && x.notExamined === false),
     `both edges stop being violations, each with where it stands now (${JSON.stringify(j.divergence.stopBeing)})`);
  ok((j.divergence.become || []).map(x => x.key).join() === FLIP && /declared/.test(j.divergence.become[0].was), `the edge the turn makes a violation is listed, with where it stood (${JSON.stringify(j.divergence.become)})`);
  ok(j.divergence.stopBeing.find(x => x.key === HELD).inBaseline === true && j.divergence.stopBeing.find(x => x.key === NEW).inBaseline === false, 'each says whether the baseline in force holds it');
  ok(j.divergence.againstBaseline.status === 'consulted' && j.instrument.proposed.id === G.designId(read(looser)), 'the baseline is consulted and the proposed design is named by its id');
  ok(j.ledger && ['owner', 'entrance', 'door', 'reads'].every(k => j.ledger[k] && j.ledger[k].inForce && j.ledger[k].proposed && j.ledger[k].inForce.status), 'each ledger rule has its standing under both designs');
  const same = run(GUARD, ['--design', d, '--graph', g, '--proposed', d, '--json', out]);
  ok(same.status === 0 && read(out).status === 'unchanged' && read(out).divergence.againstBaseline.status === 'no baseline given', `the same design proposed is "unchanged" (exit ${same.status})`);
}

console.log('\nownership-index.js — --placement, and a stop, write the same kind of file:');
{
  const pkg = fs.mkdtempSync(path.join(DIR, 'pkg-'));
  const state = fs.mkdtempSync(path.join(DIR, 'state-'));
  const out = stale('placement.json');
  const r = run(INDEX, ['--placement', '--package', pkg, '--state-dir', state, '--json', out]);
  const j = read(out);
  ok(r.status === 0 && j.status === 'measured' && j.tool === 'ownership-index.js' && j.instrument.guard && j.instrument.package === path.resolve(pkg) && j.placement && j.placement.records === 0,
     `--placement writes its section under an instrument naming the guard and package (exit ${r.status}, ${j.status}, ${j.placement && j.placement.records} records)`);
  const nm = stale('index-nm.json');
  const r2 = run(INDEX, ['--placement', '--json', nm]);
  const j2 = read(nm);
  ok(r2.status === 2 && j2.status === 'not-measured' && /usage: --placement/.test(j2.why), `a stop replaces the file with "not-measured" and why (exit ${r2.status}, ${j2.status})`);
  const nm2 = stale('index-nm2.json');
  const r3 = run(INDEX, ['--design', write('bad.json', '{'), '--package', pkg, '--json', nm2]);
  ok(r3.status === 2 && read(nm2).status === 'not-measured' && /cannot read the design/.test(read(nm2).why), 'so does an unreadable design');
}

console.log('\nownership-index.js --plan and --owners on real TypeScript — run when STRUCTURE_TS_FROM names a directory TypeScript 5 resolves from:');
{
  const GATED = 3;
  const from = process.env.STRUCTURE_TS_FROM;
  let tsDir = null;
  try { tsDir = from && path.dirname(require.resolve('typescript/package.json', { paths: [from] })); } catch { tsDir = null; }
  if (!tsDir) console.log(`  - skipped ${GATED} cases: ${from ? `no TypeScript resolves from ${from}` : 'STRUCTURE_TS_FROM is not set'}`);
  else {
    const Q = fs.mkdtempSync(path.join(DIR, 'ts-'));
    const q = (rel, text) => { const f = path.join(Q, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
    q('tsconfig.json', JSON.stringify({ compilerOptions: { target: 'ESNext', module: 'ESNext', moduleResolution: 'bundler', strict: true, noEmit: true }, include: ['src'] }));
    q('src/engine/audio.ts', "import { samples } from 'snd';\nexport function loadSound(n: string) { return samples(n); }\n");
    const lib = owner => ({ kind: 'library', reach: 'process', owner, verifiedBy: 'imports', enforcedBy: 'static-guard' });
    const df = write('ts-design.json', { root: 'src', components: { engine: { dirs: ['engine'], purpose: 'plays sound' } }, allowed: [], resources: { snd: lib('engine') },
      jobs: { load: { home: 'engine', resources: ['snd'], doors: [], reason: 'ownership', ruled: '2026-11-05' } } });
    const plan = write('plan.md', '## Placement\n\n| job | verdict | home | touches | reason |\n|---|---|---|---|---|\n| load a sound | reuse | src/engine/audio.ts#loadSound | snd | |\n');
    const env = s => { const e = { ...process.env, HOME: path.join(DIR, 'home') }; delete e.CLAUDE_CODE_SESSION_ID; if (s) e.CLAUDE_CODE_SESSION_ID = s; return e; };
    const out = stale('plan.json');
    const r = run(INDEX, ['--design', df, '--package', Q, '--typescript', tsDir, '--plan', plan, '--json', out], { env: env(null) });
    const j = read(out);
    ok(j.status === 'measured' && j.exit === r.status && j.plan && j.plan.status && j.plan.inForce.status === 'not recorded' && j.instrument.guard && j.instrument.designId,
       `--plan writes its verdict, and that no plan in force was recorded without a session (exit ${r.status}, plan ${j.plan && j.plan.status}, in force ${j.plan && j.plan.inForce.status})`);
    const r2 = run(INDEX, ['--design', df, '--package', Q, '--typescript', tsDir, '--plan', plan, '--json', out], { env: env('sess-report-json') });
    ok(read(out).plan.inForce.status === 'recorded' && read(out).plan.inForce.session === 'sess-report-json', `with a session it says where the plan in force was recorded (exit ${r2.status})`);
    const r3 = run(INDEX, ['--design', df, '--package', Q, '--typescript', tsDir, '--owners', 'engine', '--json', out], { env: env(null) });
    ok(r3.status === 0 && read(out).owners && read(out).owners.libraries.some(x => x.pkg === 'snd'), `--owners writes the area's map (exit ${r3.status})`);
  }
}

fs.rmSync(DIR, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
