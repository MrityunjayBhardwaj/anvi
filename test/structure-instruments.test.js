#!/usr/bin/env node
// Test: the structural instruments run as one shipped command, each figure beside its frame and
// its control, behind the guard's own counts (#714).
//
// WHAT IS BEING PINNED.
//   · The gate. The shipped guard is run on the same inputs; when its counts, the baseline's
//     `measured` counts and the runner's graph do not all agree, the run says so, reads nothing,
//     writes nothing, and exits 3. When they agree it proceeds. Both sides are run here.
//   · The frame. A run prints the instrument, the date, the design id, the commit measured and the
//     settings id, and writes report.txt + figures.json under the store path; --dry-run writes
//     nothing; a second run the same day does not overwrite the first.
//   · The controls. Random digraph and random DAG (same N, E), shuffled component labels, and the
//     borrowed control — which prints NOT ASKED when not given and NOT MEASURED when it cannot be
//     built, never silently nothing.
//   · The mutation. Swapping two components' files moves the divergence count; a move that names
//     no component or a file outside the graph is NOT MEASURED, not zero.
//   · The registry. Every registered instrument prints on every run with a state; an instrument
//     whose script arrives with an open PR prints NOT INSTALLED ON THIS BRANCH with the PR; the
//     history instrument prints its ruling.
//   · Propagation cost on a graph whose answer is known by hand.
//   · A run on a ref is filed under the commit it measured (#775), and one run given both a cruise
//     and a package feeds every tool, after the shipped guard finds the two graphs AGREE (#774).

'use strict';
require('./meter-sandbox');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

let pass = 0, fail = 0;
const ok = (cond, msg) => cond ? (pass++, console.log(`  ✓ ${msg}`)) : (fail++, console.log(`  ✗ ${msg}`));

const ROOT = path.join(__dirname, '..');
const CMD = path.join(ROOT, 'scripts', 'structure-instruments.js');
const GUARD = path.join(ROOT, 'scripts', 'structure-guard.js');
const I = require(CMD);
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'anvi-instruments-'));
const put = (name, body) => { const f = path.join(DIR, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof body === 'string' ? body : JSON.stringify(body)); return f; };
const run = (argv) => { const r = spawnSync(process.execPath, [CMD, ...argv], { encoding: 'utf8' }); return { code: r.status, out: r.stdout, err: r.stderr }; };

// The analyser's shape, as structure-guard.test.js builds it.
function cruise(spec) {
  return { modules: Object.entries(spec).map(([s, ds]) => ({ source: s, dependencies: ds.map(d => ({
    module: './' + path.basename(d, '.ts'), moduleSystem: 'es6', dynamic: false, exoticallyRequired: false,
    dependencyTypes: ['local', 'import'], resolved: d, coreModule: false, followable: true, couldNotResolve: false,
    matchesDoNotFollow: false, circular: false, valid: true })) })) };
}
// low ← mid ← top is declared; low/c imports mid/d, which is not.
const DESIGN = { root: 'src', excludes: ['.test.'], components: { low: { dirs: ['low'] }, mid: { dirs: ['mid'] }, top: { dirs: ['top'] } },
  allowed: [['mid', 'low'], ['top', 'mid'], ['top', 'low']] };
const SPEC = {
  'src/low/b.ts': [], 'src/low/c.ts': ['src/mid/d.ts'], 'src/low/e.ts': ['src/low/b.ts'],
  'src/mid/a.ts': ['src/low/b.ts'], 'src/mid/d.ts': ['src/low/e.ts'],
  'src/top/t.ts': ['src/mid/a.ts', 'src/mid/d.ts'],
};
const design = put('design.json', DESIGN);
const graph = put('graph.json', cruise(SPEC));
const settings = path.join(DIR, 'no-settings.json');                     // absent: defaults only
const baseline = path.join(DIR, 'baseline.json');
const w = spawnSync(process.execPath, [GUARD, '--design', design, '--graph', graph, '--write-baseline', baseline], { encoding: 'utf8' });
const B = JSON.parse(fs.readFileSync(baseline, 'utf8'));
ok(w.status === 0 && B.measured.modules === 6 && B.measured.edges === 6, `fixture: the guard wrote a baseline measuring 6 modules · 6 edges (got ${JSON.stringify(B.measured)})`);
const common = ['--project', 'demo', '--design', design, '--graph', graph, '--settings', settings, '--subject-ref', 'abc1234'];

console.log('\nTHE GATE — the guard must reproduce the baseline\'s counts on this graph, or nothing is read');
{
  const store = path.join(DIR, 'store-stop');
  const wrong = put('baseline-other.json', { ...B, measured: { ...B.measured, edges: B.measured.edges + 1 } });
  const r = run([...common, '--baseline', wrong, '--store', store]);
  ok(r.code === 3, `a baseline measured on another graph (edges 7 vs 6): exit 3 (got ${r.code})`);
  ok(/STOPPED — the graph is not the instrument's\. Nothing is read and nothing is written\./.test(r.out), 'it says the graph is not the instrument\'s');
  ok(/the shipped guard examined\s+6 modules ·\s+6 edges/.test(r.out) && /the baseline measured .*6 modules ·\s+7 edges/.test(r.out) && /this runner's graph\s+6 modules ·\s+6 edges/.test(r.out),
     'and prints all three pairs of counts');
  ok(!fs.existsSync(store), 'nothing is written: the store directory was not created');
  ok(!/graph-structure|PROPAGATION/.test(r.out), 'and no figure is printed');

  // The guard itself gives no verdict: a baseline stamped under another design.
  const otherDesign = put('baseline-otherdesign.json', { ...B, designId: '000000000000' });
  const r2 = run([...common, '--baseline', otherDesign, '--store', store]);
  ok(r2.code === 2 && /the shipped guard gave no verdict/.test(r2.out) && /measured under design 000000000000/.test(r2.out),
     `a baseline of another design: the guard is NOT MEASURED, so the run is too — exit 2, with the guard's own line (got ${r2.code})`);
  ok(!fs.existsSync(store), 'still nothing written');

  const noCounts = put('baseline-nocounts.json', { ...B, measured: undefined });
  const r3 = run([...common, '--baseline', noCounts, '--store', store]);
  ok(r3.code === 2 && /no "measured" module and edge counts/.test(r3.out), 'a baseline with no measured counts: NOT MEASURED, there is nothing to reproduce');
}

console.log('\nA RUN — figures beside the frame and the controls, written to the store');
{
  const store = path.join(DIR, 'store');
  const r = run([...common, '--baseline', baseline, '--store', store]);
  ok(r.code === 0, `the counts agree: exit 0 (got ${r.code}${r.code ? `: ${r.out.split('\n')[0]}` : ''})`);
  ok(/^structure-instruments\.js · \d{4}-\d{2}-\d{2}T/.test(r.out), 'the instrument and the date head the report');
  ok(new RegExp(`design\\s+${B.designId}`).test(r.out), 'the design id is printed');
  ok(/measured\s+abc1234 · the analyser graph/.test(r.out), 'the commit measured is printed, with the graph it came from');
  ok(/settings\s+[0-9a-f]{12} · .*absent: defaults only/.test(r.out), 'the settings id is printed, and that the file was absent');
  ok(/validation\s+the shipped guard examined 6 modules · 6 edges .* = the baseline's measured 6 · 6/.test(r.out), 'the validation line says what was reproduced');
  ok(/EDGES\s+intra-component 1 · across a declared edge 4 · across no declared edge 1 · touching a module outside every component 0\s+\(sum 6 of 6\)/.test(r.out),
     'edges by class sum to the total (1 + 4 + 1 = 6)');
  ok(/CONTROL\s+same N and E, 10 draws each, seed 7: random digraph .* random DAG .*a floor, not a bar/.test(r.out), 'propagation cost prints beside the random digraph and random DAG');
  ok(/CONTROL \(component labels shuffled, sizes kept, 10 draws, seed 11\)/.test(r.out), 'component figures print beside the shuffled-label control');
  ok(/CONTROL\s+borrowed: NOT ASKED/.test(r.out), 'with no reference project, the borrowed control says NOT ASKED');
  const runs = fs.readdirSync(store);
  ok(runs.length === 1 && runs[0] === `${new Date().toISOString().slice(0, 10)}-abc1234-${B.designId}`, `one run directory, named by date, the --subject-ref label and design (got ${runs.join(', ')})`);
  const F = JSON.parse(fs.readFileSync(path.join(store, runs[0], 'figures.json'), 'utf8'));
  const report = fs.readFileSync(path.join(store, runs[0], 'report.txt'), 'utf8');
  ok(F.designId === B.designId && F.measured === 'abc1234' && F.commit === null && /^[0-9a-f]{12}$/.test(F.settings.id) && F.guard.modules === 6, 'figures.json carries the design id, the ref, the settings id and the guard\'s counts');
  ok(F.instruments['graph-structure'].figures.edgeClasses.undeclared === 1 && F.instruments['graph-structure'].figures.randomControls.dag.median >= 0, 'and the figures with their controls');
  ok(report.includes('PROPAGATION COST') && report.includes(F.designId), 'report.txt is the printed report');
  const again = run([...common, '--baseline', baseline, '--store', store]);
  ok(again.code === 0 && fs.readdirSync(store).length === 2 && fs.readdirSync(store).some(d => d.endsWith('-2')), 'a second run the same day writes beside the first, never over it');
  const dry = path.join(DIR, 'store-dry');
  const d = run([...common, '--baseline', baseline, '--store', dry, '--dry-run']);
  ok(d.code === 0 && /written\s+nothing \(--dry-run\)/.test(d.out) && !fs.existsSync(dry), '--dry-run prints and writes nothing');
}

console.log('\nTHE REGISTRY — every instrument prints on every run, with its state');
{
  const r = run([...common, '--baseline', baseline, '--dry-run']);
  const sections = (r.out.match(/^── /mg) || []).length;
  ok(sections === I.REGISTRY.length, `${I.REGISTRY.length} registered, ${sections} printed`);
  for (const e of I.REGISTRY.filter(x => x.pr && !x.run && !fs.existsSync(path.join(ROOT, x.script))))
    ok(new RegExp(`── ${e.name} [\\s\\S]*?NOT INSTALLED ON THIS BRANCH: ${e.script.replace(/\./g, '\\.')} arrives with PR ${e.pr}`).test(r.out), `${e.name}: NOT INSTALLED ON THIS BRANCH, naming PR ${e.pr}`);
  ok(/── cochange [\s\S]*?NOT SHIPPED BY RULING: ruled 2026-11-02 — commit history derives no coupling/.test(r.out), 'the history instrument prints the ruling that keeps it out');
  ok(/── ownership-findings [\s\S]*?NOT MEASURED\s+the extractor reads the TypeScript program, so it needs --package/.test(r.out), 'the extractor, given a graph file only, says NOT MEASURED and why');
  ok(/── moves-overlay [\s\S]*?NOT ASKED/.test(r.out), 'the overlay with no move says NOT ASKED');
  ok(/INSTRUMENTS \d+ registered: /.test(r.out), 'a tally of states closes the report');
  ok(I.stateOf({ name: 'x', script: 'scripts/structure-guard.js', pr: '#1' }).state === 'INSTALLED, NOT WIRED', 'a script that is here but has no wiring is INSTALLED, NOT WIRED — not run with guessed arguments');
  const l = run(['--list']);
  ok(l.code === 0 && (l.out.match(/^  \S/mg) || []).length === I.REGISTRY.length, '--list prints every entry');
}

console.log('\nTHE WIRED TOOLS — each run as its author ships it, read-only, its state said every time');
{
  const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'anvi-instruments-home-'));   // no transcripts, no meter
  const runH = (argv) => { const r = spawnSync(process.execPath, [CMD, ...argv], { encoding: 'utf8', env: { ...process.env, HOME } }); return { code: r.status, out: r.stdout }; };
  const section = (out, name) => (out.split(/^── /m).find(s => s.startsWith(name + ' ')) || '');
  const WIRED = ['coupling-table', 'forceable-share', 'task-telemetry', 'coexecution', 'hot-paths'];
  for (const n of WIRED) ok(I.stateOf(I.REGISTRY.find(e => e.name === n)).state === 'READY', `${n} is wired: READY, not INSTALLED, NOT WIRED`);

  const before = new Set(fs.readdirSync(DIR));
  const r = runH([...common, '--baseline', baseline, '--dry-run']);
  ok(r.code === 0, `a run with none of their inputs still measures: exit 0 (got ${r.code})`);
  ok(/NOT MEASURED\s+coupling-table\.js exited 2:[\s\S]*instability/.test(section(r.out, 'coupling-table')),
     'coupling-table on a cruise without instability: NOT MEASURED, in the tool\'s own words');
  ok(/NOT MEASURED\s+forceable-share\.js reads the TypeScript program, so it needs --package/.test(section(r.out, 'forceable-share')), 'forceable-share given a graph file only: NOT MEASURED, and why');
  ok(/NOT ASKED\s+give --telemetry-since/.test(section(r.out, 'task-telemetry')), 'task-telemetry with no window: NOT ASKED — the window is never assumed');
  ok(/NOT ASKED\s+give --coverage/.test(section(r.out, 'coexecution')), 'coexecution with no coverage record: NOT ASKED');
  ok(/NOT ASKED\s+give --hot-snapshot/.test(section(r.out, 'hot-paths')), 'hot-paths with no snapshot: NOT ASKED');

  // With the inputs: the cruise carries instability, so the table is read.
  const withI = cruise(SPEC); withI.modules.forEach(m => { m.instability = 0.5; });
  const gI = put('graph-instability.json', withI);
  const r2 = runH(['--project', 'demo', '--design', design, '--graph', gI, '--settings', settings, '--subject-ref', 'abc1234', '--baseline', baseline, '--dry-run',
    '--telemetry-since', '2026-01-01', '--coverage', path.join(DIR, 'no-coverage'), '--hot-snapshot', path.join(DIR, 'no-snap.json')]);
  ok(r2.code === 0, `a run with every input: exit 0 (got ${r2.code}${r2.code ? `: ${r2.out.split('\n')[0]}` : ''})`);
  const ct = section(r2.out, 'coupling-table');
  ok(/^\S.*\n\s+RAN\n/.test(ct) && /low|mid|top/.test(ct), `coupling-table on a cruise with instability: RAN, its table printed (got: ${ct.split('\n').slice(1, 4).join(' | ')})`);
  ok(/NOT MEASURED\s+task-telemetry\.js exited 2:[\s\S]*no transcripts under/.test(section(r2.out, 'task-telemetry')), 'task-telemetry with nothing to read: NOT MEASURED, with the tool\'s reason — "could not look" never prints as a report');
  ok(/NOT MEASURED\s+--coverage was given without --source-root/.test(section(r2.out, 'coexecution')), 'coverage without its source root: NOT MEASURED, the runner says which input is missing');
  ok(/NOT MEASURED\s+hot-paths\.js exited 2:/.test(section(r2.out, 'hot-paths')), 'a snapshot that cannot be read: NOT MEASURED, the tool\'s exit and words');
  const r3 = runH([...common, '--baseline', baseline, '--dry-run', '--coverage', path.join(DIR, 'no-coverage'), '--source-root', DIR]);
  ok(/NOT MEASURED\s+coexecution\.js exited 2:/.test(section(r3.out, 'coexecution')), 'a coverage directory with no record: NOT MEASURED, the tool\'s exit and words');
  // One session with one tool call in the window: the tool reports it (exit 3, no radius).
  const HOME2 = fs.mkdtempSync(path.join(os.tmpdir(), 'anvi-instruments-home2-'));
  const proj = path.join(HOME2, '.claude', 'projects', 'demo'); fs.mkdirSync(proj, { recursive: true });
  fs.writeFileSync(path.join(proj, 's1.jsonl'), [
    { type: 'assistant', timestamp: '2026-11-05T10:00:00Z', sessionId: 's1', message: { content: [{ type: 'tool_use', id: 'u1', name: 'Read', input: { file_path: '/x/a.ts' } }] } },
    { type: 'user', timestamp: '2026-11-05T10:00:01Z', sessionId: 's1', message: { content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'ok' }] } },
  ].map(x => JSON.stringify(x)).join('\n') + '\n');
  const r4 = spawnSync(process.execPath, [CMD, ...common, '--baseline', baseline, '--dry-run', '--telemetry-since', '2026-11-01'], { encoding: 'utf8', env: { ...process.env, HOME: HOME2 } });
  const tt = section(r4.stdout, 'task-telemetry');
  ok(/RAN\s+task-telemetry\.js exited 3: reported; out-of-radius NOT MEASURED/.test(tt) && /task s1 /.test(tt),
     `task-telemetry with a session in the window: RAN, the exit-3 caveat said, the session reported (got: ${tt.split('\n').slice(1, 3).join(' | ')})`);
  const after = fs.readdirSync(DIR).filter(f => !before.has(f));
  ok(after.length === 1 && after[0] === 'graph-instability.json', `the tools wrote nothing beside the run (new files: ${after.join(', ') || 'none'} — only the fixture)`);
  ok(fs.readdirSync(HOME).length === 0, 'and nothing under the home they ran with');
}

console.log('\nTHE MUTATION — swapping two components\' files moves the divergence count');
{
  // Swap low/c.ts (imports mid/d) into mid and mid/a.ts (imports low/b) into low.
  const swap = put('moves/swap.json', { 'low/c.ts': 'mid', 'mid/a.ts': 'low' });
  const none = put('moves/noop.json', { 'low/c.ts': 'low' });
  const bad = put('moves/bad.json', { 'low/zz.ts': 'mid', 'low/b.ts': 'nowhere' });
  const r = run([...common, '--baseline', baseline, '--dry-run', '--moves', swap, '--moves', none, '--moves', bad]);
  ok(/baseline \(no move\): 1 edges across no declared edge/.test(r.out), 'the overlay prints the run without the move as its control');
  const m = /swap: .*\n\s+across no declared edge 1 → (\d+) \(Δ ([+-]\d+): (\d+) stop, (\d+) start\)/.exec(r.out);
  ok(m && m[1] !== '1', `the swap moves the count (1 → ${m && m[1]})`);
  ok(m && +m[3] === 1 && +m[4] === 0, `and names how: the one divergence it removes, none it creates (${m && `${m[3]} stop, ${m[4]} start`})`);
  ok(/noop: NOT MEASURED — low\/c\.ts: already in low/.test(r.out), 'a move to the component a file is already in is NOT MEASURED, not Δ 0');
  ok(/bad: NOT MEASURED — low\/zz\.ts: not a module of the graph.*low\/b\.ts → "nowhere": not a component/.test(r.out) || /bad: NOT MEASURED — .*nowhere/.test(r.out), 'a file outside the graph or an unknown component is NOT MEASURED');
  // The overlay is computed by the guard's own rules on the moved design.
  const d2 = I.applyMoves(DESIGN, { 'low/c.ts': 'mid', 'mid/a.ts': 'low' });
  ok(d2.components.mid.files.includes('low/c.ts') && d2.components.low.files.includes('mid/a.ts') && !DESIGN.components.mid.files, 'applyMoves adds file entries and leaves the design it was given untouched');
}

console.log('\nTHE BORROWED CONTROL — said, whatever happens');
{
  const pkg = path.join(DIR, 'borrowed');
  put('borrowed/src/x/a.ts', "import { b } from '../y/b';\nexport const a = b;\n");
  put('borrowed/src/y/b.ts', 'export const b = 1;\n');
  put('borrowed/tsconfig.json', '{}');
  const r = run([...common, '--baseline', baseline, '--dry-run', '--borrowed', pkg, '--borrowed-root', 'src', '--borrowed-name', 'demo/ref']);
  const from = process.env.STRUCTURE_TS_FROM;
  let tsDir = null;
  try { tsDir = from && path.dirname(require.resolve('typescript/package.json', { paths: [from] })); } catch { tsDir = null; }
  ok(r.code === 0 && /CONTROL\s+borrowed: NOT MEASURED — the borrowed graph: no TypeScript resolvable/.test(r.out), 'a reference project TypeScript cannot read: the borrowed control prints NOT MEASURED, and the run still measures');
  ok(run([...common, '--baseline', baseline, '--dry-run', '--borrowed', pkg]).code === 2, '--borrowed without --borrowed-root is refused');
  if (!tsDir) console.log(`  – real-TypeScript borrowed case NOT MEASURED here: ${from ? `no TypeScript resolvable from ${from}` : 'STRUCTURE_TS_FROM is not set'}`);
  else {
    fs.mkdirSync(path.join(pkg, 'node_modules'), { recursive: true });
    fs.symlinkSync(tsDir, path.join(pkg, 'node_modules', 'typescript'));
    const r2 = run([...common, '--baseline', baseline, '--dry-run', '--borrowed', pkg, '--borrowed-root', 'src', '--borrowed-name', 'demo/ref']);
    ok(/CONTROL\s+borrowed: demo\/ref\/src @ not a git checkout · 2 files · 1 edges · 0 of 1 relative imports unresolved · borrowed/.test(r2.out), 'with TypeScript, the borrowed control prints its name, ref and size, labelled borrowed');
    ok(/borrowed \(demo\/ref\)\s+2\s+1\s+0\.50/.test(r2.out), 'and its figures beside the measured ones');
  }
}

console.log('\nA RUN ON A REF — filed under the commit it measured, not the ref\'s name (#775)');
{
  // A git checkout with two commits whose graphs match (the second changes a comment only), so one
  // baseline serves both; origin/main and feat point at different commits.
  const REPO = path.join(DIR, 'repo');
  const PK = path.join(REPO, 'pkg');
  const g = (...a) => { const r = spawnSync('git', ['-C', REPO, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8' }); return r.stdout.trim(); };
  put('repo/pkg/src/low/b.ts', 'export const b = 1;\n');
  put('repo/pkg/src/mid/a.ts', "import { b } from '../low/b';\nexport const a = b;\n");
  g('init', '-q'); g('add', '.'); g('commit', '-qm', 'one');
  const one = g('rev-parse', 'HEAD');
  g('update-ref', 'refs/remotes/origin/main', one);
  put('repo/pkg/src/low/b.ts', '// two\nexport const b = 1;\n');
  g('commit', '-qam', 'two');
  const two = g('rev-parse', 'HEAD');
  g('branch', 'feat', two);
  const EX = put('line-extractor.js', [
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
  const pd = put('pkg-design.json', { ...DESIGN, excludes: [] });
  const pb = path.join(DIR, 'pkg-baseline.json');
  const wb = spawnSync(process.execPath, [GUARD, '--design', pd, '--package', PK, '--extractor', EX, '--ref', 'origin/main', '--write-baseline', pb], { encoding: 'utf8' });
  ok(wb.status === 0, `fixture: the guard wrote a baseline of the package at origin/main (exit ${wb.status}${wb.status ? `: ${wb.stdout}${wb.stderr}` : ''})`);
  const store = path.join(DIR, 'store-ref');
  const pkgArgs = ref => ['--project', 'demo', '--design', pd, '--baseline', pb, '--package', PK, '--extractor', EX, '--ref', ref, '--settings', settings, '--store', store];
  const day = new Date().toISOString().slice(0, 10);
  const designId = JSON.parse(fs.readFileSync(pb, 'utf8')).designId;
  const r1 = run(pkgArgs('origin/main'));
  ok(r1.code === 0, `--ref origin/main: exit 0 (got ${r1.code}${r1.code ? `: ${r1.out.split('\n').slice(0, 3).join(' | ')}` : ''})`);
  ok(new RegExp(`measured\\s+origin/main ${one.slice(0, 12)} · `).test(r1.out), 'the report still names the ref beside the commit');
  const r2 = run(pkgArgs('feat'));
  ok(r2.code === 0, `--ref feat, the same day at another commit: exit 0 (got ${r2.code})`);
  const runs = fs.existsSync(store) ? fs.readdirSync(store).sort() : [];
  const want = [one, two].map(c => `${day}-${c.slice(0, 12)}-${designId}`).sort();
  ok(runs.join() === want.join(), `two refs the same day: two directories, each named by its commit (got ${runs.join(', ')}; want ${want.join(', ')})`);
  ok(!runs.some(d => /origin|feat/.test(d)), 'no directory carries a ref\'s name');
  const F1 = JSON.parse(fs.readFileSync(path.join(store, `${day}-${one.slice(0, 12)}-${designId}`, 'figures.json'), 'utf8'));
  ok(F1.commit === one.slice(0, 12) && F1.measured === `origin/main ${one.slice(0, 12)}`, 'figures.json carries the commit and the ref it was reached by');
  const r3 = run(pkgArgs('origin/main'));
  ok(r3.code === 0 && fs.readdirSync(store).includes(`${day}-${one.slice(0, 12)}-${designId}-2`), 'the same commit again lands beside the first, never over it');

  console.log('\nBOTH GRAPHS — one run feeds the cruise-reading and the TypeScript-reading tools (#774)');
  const bothArgs = (cr, st) => ['--project', 'demo', '--design', pd, '--baseline', pb, '--graph', cr, '--package', PK, '--extractor', EX, '--ref', 'origin/main', '--settings', settings, '--store', st];
  // As cruised with --metrics, which coupling-table needs (it refuses a cruise without them).
  const withMetrics = c => ({ ...c, modules: c.modules.map(m => ({ ...m, instability: m.dependencies.length ? 1 : 0 })) });
  const same = put('pkg-cruise.json', withMetrics(cruise({ 'src/low/b.ts': [], 'src/mid/a.ts': ['src/low/b.ts'] })));
  const sb = path.join(DIR, 'store-both');
  const rb = run(bothArgs(same, sb));
  ok(rb.code === 0, `a cruise that is the package graph: exit 0 (got ${rb.code}${rb.code ? `: ${rb.out.split('\n').slice(0, 4).join(' | ')}` : ''})`);
  ok(/^agreement\s+the shipped guard compared the cruise with the package graph: AGREE/m.test(rb.out), 'the report says the guard found the two graphs agree');
  const ctSection = (rb.out.split('── coupling-table')[1] || '').split('\n── ')[0];
  ok(/^[^\n]*\n   RAN\n/.test(ctSection), `coupling-table, which reads the cruise, RAN (got:${ctSection.split('\n').slice(0, 4).join(' | ')})`);
  ok(!/this run was given --graph only|this run was given --package only/.test(rb.out), 'no tool says it was given only one of the two');
  ok(/measured\s+origin\/main [0-9a-f]{12} · the package .* and the analyser graph /.test(rb.out), 'the frame names both graphs');
  ok(fs.existsSync(sb) && fs.readdirSync(sb).length === 1, 'and it writes one run directory');

  const disagreeing = [
    ['an extra edge (2 edges vs 1)', { 'src/low/b.ts': ['src/mid/a.ts'], 'src/mid/a.ts': ['src/low/b.ts'] }, /the analyser graph \(--graph\)\s+2 modules ·\s+2 edges/],
    ['the same counts, the edge reversed', { 'src/low/b.ts': ['src/mid/a.ts'], 'src/mid/a.ts': [] }, /the analyser graph \(--graph\)\s+2 modules ·\s+1 edges/],
  ];
  for (const [what, spec, counts] of disagreeing) {
    const st = path.join(DIR, `store-disagree-${disagreeing.findIndex(d => d[0] === what)}`);
    const rd = run(bothArgs(put(`pkg-cruise-${st.slice(-1)}.json`, cruise(spec)), st));
    ok(rd.code === 3 && /STOPPED — the graph is not the instrument's/.test(rd.out), `a cruise with ${what}: STOPPED, exit 3 (got ${rd.code})`);
    ok(counts.test(rd.out) && /this runner's graph \(the package\)\s+2 modules ·\s+1 edges/.test(rd.out), '  and both sets of counts are printed');
    ok(/DISAGREE/.test(rd.out) && !fs.existsSync(st) && !/── coupling-table/.test(rd.out), '  the guard\'s DISAGREE is shown, nothing is read and nothing is written');
  }
}

console.log('\nARGUMENTS — refused, never ignored');
{
  ok(run([...common, '--baseline', baseline, '--bogus', 'x']).code === 2, 'an unknown flag is NOT MEASURED');
  const noRef = run(['--project', 'demo', '--design', design, '--graph', graph, '--settings', settings, '--baseline', baseline, '--dry-run']);
  ok(noRef.code === 2 && /cannot tell which commit was measured/.test(noRef.out), 'a graph file with no --subject-ref: NOT MEASURED, the commit must be named');
  ok(run(['--project', 'demo', '--design', design, '--settings', settings, '--baseline', baseline]).code === 2, 'neither --graph nor --package: refused');
}

console.log('\nPROPAGATION COST — a graph whose answer is known by hand');
{
  // a → b → c: reach 3, 2, 1 → 6 of 9 ordered pairs.
  const p = I.propagation([[1], [2], []]);
  ok(Math.abs(p.pc - 6 / 9) < 1e-12 && p.reach.join() === '3,2,1', `a chain of three: 6/9 (got ${p.pc.toFixed(4)}, reach ${p.reach.join()})`);
  const c = I.randomControls(30, 40);
  ok(c.dag.max < c.digraph.min, `same N and E: every random DAG reaches less than every random digraph (${c.dag.max.toFixed(3)} < ${c.digraph.min.toFixed(3)})`);
}

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* best effort */ }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
