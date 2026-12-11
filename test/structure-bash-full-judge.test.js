#!/usr/bin/env node
// Test: after a shell command, the after-shell pass judges what an edit is judged by (#771). That
// is the project's own check over the changed files, a change to the check's own files, and the
// symbol rules over the changed files, in the checkout the command ran in and in that repository's
// other worktrees the guard has already read.
//
// BOTH DIRECTIONS, as in the #744 test: every case that must speak has a neighbour that must stay
// quiet, and every way the pass cannot look is a sentence, never silence.
//
// HERMETIC: a fixture repository, a fixture adapter in the shape stave's check answers in, a line
// extractor, and a state directory of its own. The one spawned run gets its own HOME. The real
// TypeScript case runs only when STRUCTURE_TS_FROM names a directory TypeScript 5 resolves from.

'use strict';
require('./meter-sandbox');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

let pass = 0, fail = 0;
const ok = (cond, msg) => cond ? (pass++, console.log(`  ✓ ${msg}`)) : (fail++, console.log(`  ✗ ${msg}`));

const HOOKS = path.join(__dirname, '..', 'hooks');
const HOOK = path.join(HOOKS, 'structure-bash-hook.js');
const B = require(HOOK);
const H = require(path.join(HOOKS, 'structure-guard-hook.js'));
const R = require(path.join(HOOKS, 'structure-rules.js'));
const S = require(path.join(HOOKS, 'structure-graph.js'));

const DIR = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'anvi-structure-bash771-')));
const REPO = path.join(DIR, 'repo');
const PKG = path.join(REPO, 'pkg');
const putIn = (root, rel, text) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const put = (rel, text) => putIn(PKG, rel, text);
put('src/low/a.ts', 'export const a = 1;\n');
put('src/mid/m.ts', "import { a } from '../low/a';\nexport const m = a;\n");
put('src/top/t.ts', 'export const up = 1;\n');
put('check/exceptions.json', JSON.stringify(['allowed-one']));
put('check/rule.js', '// the project\'s rule\n');

const EXTRACTOR = path.join(DIR, 'line-extractor.js');
fs.writeFileSync(EXTRACTOR, `
const fs = require('fs'), path = require('path');
module.exports = { create: pkgDir => ({
  id: 'lines@1', configFiles: [],
  edges(rel, content) {
    const found = new Map(); let unresolved = 0;
    for (const m of content.matchAll(/^(import|export)\\b[^'"]*?(?:from\\s+)?['"](\\.[^'"]+)['"]/gm)) {
      const base = path.posix.join(path.posix.dirname(rel), m[2]);
      const t = [base + '.ts', base + '/index.ts'].find(x => fs.existsSync(path.join(pkgDir, x)));
      if (!t) { unresolved++; continue; }
      found.set(t, m[1] === 'export' && (found.get(t) !== false));
    }
    return { edges: [...found], unresolved };
  },
}) };
`);

// The project's check, in the interface stave's adapter answers in: a reach is a `// reach: X` line,
// the exception list is the package's check/exceptions.json, a "generated" file is outside its
// population, and CRASH / SLOW make it fail the two ways a real check does.
const ADAPTER = path.join(DIR, 'adapter.js');
fs.writeFileSync(ADAPTER, `
let raw = ''; process.stdin.on('data', d => raw += d); process.stdin.on('end', () => {
  const { root, rel, before, after } = JSON.parse(raw);
  if (/CRASH/.test(after)) throw new Error('fixture check exploded');
  if (/SLOW/.test(after)) { const t = Date.now(); while (Date.now() - t < 4000); }
  const reaches = t => t === null ? [] : [...t.matchAll(/\\/\\/ reach: (\\S+)/g)].map(m => ({ rule: 'boundary', reach: m[1] }));
  const allowed = JSON.parse(require('fs').readFileSync(require('path').join(root, 'pkg/check/exceptions.json'), 'utf8'));
  const examined = /generated/.test(rel) ? 0 : 1;
  const after_ = reaches(after);
  process.stdout.write(JSON.stringify({ examined, before: reaches(before), after: after_, allowed,
    remedies: Object.fromEntries(after_.map(r => [r.reach, 'Reach ' + r.reach + ' through its door, as the project says.'])) }));
});
`);
const CHECK = { adapter: ADAPTER, root: '..', files: ['pkg/check/exceptions.json', 'pkg/check/rule.js'], mode: 'refuse' };

const DESIGN_OBJ = { root: 'src', excludes: ['.test.'],
  components: { low: { dirs: ['low'] }, mid: { dirs: ['mid'] }, top: { dirs: ['top'] } },
  allowed: [['mid', 'low'], ['top', 'mid'], ['top', 'low']] };
const DESIGN = path.join(DIR, 'design.json');
fs.writeFileSync(DESIGN, JSON.stringify(DESIGN_OBJ));
const BASELINE = path.join(DIR, 'baseline.json');
fs.writeFileSync(BASELINE, JSON.stringify({ rules: { divergence: [], cycle: [] } }));

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const commit = (cwd, msg) => { git(cwd, 'add', '-A'); git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', msg); };
git(REPO, 'init', '-q', '-b', 'main');
commit(REPO, 'fixture');

const CACHE = path.join(DIR, 'cache.json');
const entry = extra => ({ dir: PKG, design: DESIGN, baseline: BASELINE, extractor: EXTRACTOR, cache: CACHE, check: CHECK, ...extra });
const deps = (stateDir, extra = {}) => ({ registry: { packages: [entry(extra.entry)] }, H, stateDir, readFile: f => fs.readFileSync(f, 'utf8'),
  rules: R, graph: S, listWorktrees: extra.list, deadline: extra.deadline, now: extra.now, symbols: extra.symbols });
const bash = (command, session = 's1', cwd = PKG) => ({ session_id: session, cwd, hook_event_name: 'PostToolUse', tool_name: 'Bash',
  tool_input: { command }, tool_response: { stdout: '', stderr: '', interrupted: false } });
const run = (stateDir, command, opts = {}) => B.evaluate(bash(command, opts.session || 's1', opts.cwd || PKG), deps(stateDir, opts));
const said = out => out.notices.map(([, t]) => t).join('\n\n');
const bump = () => new Promise(r => setTimeout(r, 15));

(async () => {
  const ST = path.join(DIR, 'state');

  console.log('\nTHE CHECK\'S OWN FILES — a change to the check itself is said, unless a go covers it:');
  {
    const first = run(ST, 'ls');
    ok(!/own check changed/.test(said(first)) && !/files of its own check changed/.test(said(first)),
      'no record yet and the files match the last commit: nothing said about them');
    ok(fs.existsSync(path.join(ST, 'check-files')), 'the look leaves a record of the check\'s files');
    put('check/exceptions.json', JSON.stringify(['allowed-one', 'engine-internals']));
    const edited = run(ST, "cat > pkg/check/exceptions.json <<'X'");
    ok(/files? of its own check changed on disk, with no go/.test(said(edited)) && said(edited).includes('· pkg/check/exceptions.json'),
      'a heredoc that widens the exception list is said as a change to the check itself, by file');
    ok(/would have been refused without the user's go/.test(said(edited)) && /ask the user/.test(said(edited)),
      'with what an edit would have met, and whose decision it is');
    ok(!said(run(ST, 'true', { session: 's1b' })).includes('pkg/check/exceptions.json'), 'the next pass, nothing changed since: not said again');
    put('check/exceptions.json', JSON.stringify(['allowed-one']));
    ok(!said(run(ST, 'git checkout pkg/check/exceptions.json', { session: 's1d' })).includes('pkg/check/exceptions.json'),
      'putting the file back as committed is a revert, not a change to the check: not said');
    await bump();   // a go is "after the last look" only when it is: keep the two apart in time
    H.recordGo(ST, PKG, 'pkg/check/rule.js');
    put('check/rule.js', '// the project\'s rule, changed with a go\n');
    ok(!said(run(ST, 'sed -i rule.js')).includes('pkg/check/rule.js'), 'a change the user gave a go for after the last look: not said');
    await bump();
    put('check/rule.js', '// the project\'s rule, changed again with no go\n');
    const stale = run(ST, 'sed -i rule.js', { session: 's1c' });
    ok(said(stale).includes('· pkg/check/rule.js'), 'the go was used by the last change: the next change without one is said');
    // No record at all: the file against the last commit.
    const fresh = run(path.join(DIR, 'state-norecord'), 'ls');
    ok(said(fresh).includes('· pkg/check/exceptions.json') && said(fresh).includes('· pkg/check/rule.js'),
      'with no record, the files that differ from the last commit are said');
    const shadow = run(path.join(DIR, 'state-shadow'), 'ls', { entry: { check: { ...CHECK, mode: 'shadow' } } });
    ok(!/own check/.test(said(shadow)), 'a check in shadow mode prints nothing, as on an edit');
    const nofiles = run(path.join(DIR, 'state-nofiles'), 'ls', { entry: { check: { ...CHECK, files: [] } } });
    ok(/NOT MEASURED after a shell command/.test(said(nofiles)) && /"root" and "files"/.test(said(nofiles)),
      'a refusing check that names no files: NOT MEASURED, said');
    // A crash judging the graph must not take a check-file change with it: the record says it was seen.
    put('check/rule.js', '// changed while the extractor throws\n');
    const BAD_X = path.join(DIR, 'throwing-extractor.js');
    fs.writeFileSync(BAD_X, "module.exports = { create: () => ({ id: 'x@1', configFiles: [], edges() { throw new Error('fixture extractor exploded'); } }) };\n");
    await bump();
    put('src/top/t.ts', 'export const up = 9;\n');
    const crashed = run(ST, 'sed', { session: 's1e', entry: { extractor: BAD_X } });
    ok(said(crashed).includes('· pkg/check/rule.js') && /FAILED to judge/.test(said(crashed)),
      'a crash judging the graph is said, and the check-file change seen in the same pass is still said');
    put('src/top/t.ts', 'export const up = 1;\n');
    put('check/exceptions.json', JSON.stringify(['allowed-one']));
    put('check/rule.js', '// the project\'s rule\n');
    run(ST, 'git checkout pkg/check', { session: 's-restore' });
  }

  console.log('\nTHE PROJECT\'S OWN CHECK OVER THE CHANGED FILES:');
  {
    const FIRST = path.join(DIR, 'state-first');
    fs.rmSync(CACHE, { force: true });
    const cold = run(FIRST, 'ls');
    ok(/own check did not run/.test(said(cold)) && /had not read this checkout before/.test(said(cold)),
      'a first look (no cache) does not hand the check every file, and says so');
    await bump();
    put('src/mid/m.ts', "import { a } from '../low/a';\n// reach: engine-internals\nexport const m = a;\n");
    const bad = run(ST, "sed -i 's/x/y/' src/mid/m.ts", { session: 's2' });
    const text = said(bad);
    ok(/its own check, set to refuse, finds 1 reach its exception list does not allow/.test(text) &&
      text.includes('boundary: engine-internals (in pkg/src/mid/m.ts)'), 'a reach off the exception list, in a changed file, is said with the file');
    ok(text.includes('Reach engine-internals through its door, as the project says.'), 'in the project\'s own words');
    ok(/An exception is the project's\s+to grant/.test(text) && /ask them/.test(text), 'and the exception is the user\'s decision');
    await bump();
    put('src/mid/m.ts', "import { a } from '../low/a';\n// reach: engine-internals\nexport const m = a; // touched\n");
    ok(!said(run(ST, 'touch', { session: 's2' })).includes('engine-internals'), 'told once per session: not repeated');
    await bump();
    put('src/mid/m.ts', "import { a } from '../low/a';\n// reach: allowed-one\nexport const m = a;\n");
    ok(!/own check, set to refuse, finds/.test(said(run(ST, 'sed', { session: 's3' }))), 'a reach the list allows: silent');
    await bump();
    put('src/low/generated.ts', '// reach: engine-internals\nexport const g = 1;\n');
    ok(!/own check, set to refuse, finds/.test(said(run(ST, 'gen', { session: 's3' }))), 'a file outside the check\'s population: silent');
    await bump();
    put('src/top/t.ts', '// reach: engine-internals\nexport const up = 2;\n');
    const shadowOwn = run(ST, 'sed', { session: 's3b', entry: { check: { ...CHECK, mode: 'shadow' } } });
    ok(!/own check/.test(said(shadowOwn)), 'shadow mode: the same reach prints nothing');
    put('src/top/t.ts', 'export const up = 3;\n');
    run(ST, 'restore', { session: 's-restore' });

    await bump();
    put('src/mid/m.ts', "import { a } from '../low/a';\n// reach: engine-internals\nexport const m = a; // late\n");
    const late = run(ST, 'sed', { session: 's4', deadline: Date.now() - 1 });
    ok(/NOT MEASURED after a shell command/.test(said(late)) && /did not judge 1 changed file/.test(said(late)) &&
      said(late).includes('pkg/src/mid/m.ts: no time left'), 'no budget left: the file the check did not reach is NOT MEASURED, by name');
    ok(!/finds 1 reach/.test(said(late)), 'and nothing is said as found or passed');
    await bump();
    put('src/mid/m.ts', "import { a } from '../low/a';\n// CRASH\nexport const m = a;\n");
    const crash = run(ST, 'sed', { session: 's5' });
    ok(/did not judge 1 changed file/.test(said(crash)) && /fixture check exploded/.test(said(crash)), 'a check that crashes: NOT MEASURED with its error');
    await bump();
    put('src/mid/m.ts', "import { a } from '../low/a';\n// SLOW\nexport const m = a;\n");
    const t0 = Date.now();
    const slow = run(ST, 'sed', { session: 's6', deadline: Date.now() + 1500 });
    ok(/did not judge 1 changed file/.test(said(slow)) && /took longer than 1500 ms|took longer than 1[0-9]{3} ms/.test(said(slow)) && Date.now() - t0 < 3500,
      `a check slower than the budget is stopped inside it (${Date.now() - t0} ms) and said`);
    await bump();
    put('src/mid/m.ts', "import { a } from '../low/a';\n// SLOW\nexport const m = a; // again\n");
    const slow2 = run(ST, 'sed', { session: 's6', deadline: Date.now() + 1200 });
    const kindOf = o => o.notices.map(([k]) => k).filter(k => k && k.startsWith('bash-ownunmeasured-'));
    ok(kindOf(slow).length === 1 && kindOf(slow).join() === kindOf(slow2).join(),
      'two timeouts with different figures share one notice kind, so the session is told once');
    put('src/mid/m.ts', "import { a } from '../low/a';\nexport const m = a;\n");
    run(ST, 'restore', { session: 's-restore' });

    // The real hook, end to end: a spawned PostToolUse run with its own HOME and registry.
    const HOME = path.join(DIR, 'home');
    fs.mkdirSync(path.join(HOME, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(HOME, '.claude', 'structure-guard.json'), JSON.stringify({ packages: [entry()] }));
    const env = { ...process.env, HOME, ANVI_LOCK_DIR: path.join(DIR, 'no-lock') };
    const spawnHook = p => { const r = spawnSync('node', [HOOK], { input: JSON.stringify(p), encoding: 'utf8', timeout: 20000, env });
      let o = {}; try { o = JSON.parse(r.stdout || '{}'); } catch { o = {}; } return { exit: r.status, context: (o.hookSpecificOutput || {}).additionalContext || '' }; };
    spawnHook(bash('ls', 'h0'));
    await bump();
    put('src/mid/m.ts', "import { a } from '../low/a';\n// reach: engine-internals\nexport const m = a; // via the hook\n");
    const real = spawnHook(bash('sed -i', 'h1'));
    ok(real.exit === 0 && real.context.includes('boundary: engine-internals (in pkg/src/mid/m.ts)'), 'the hook itself says the reach, exit 0');
    put('src/mid/m.ts', "import { a } from '../low/a';\nexport const m = a;\n");
    spawnHook(bash('restore', 'h-restore'));
    ok(spawnHook(bash('true', 'h2')).context === '', 'and after the revert, a pass with nothing changed says nothing');
  }

  console.log('\nTHE SYMBOL RULES OVER THE CHANGED FILES, WITH WHAT IS LEFT OF THE BUDGET:');
  {
    const withRow = { ...DESIGN_OBJ, components: Object.fromEntries(Object.entries(DESIGN_OBJ.components)
      .map(([k, v]) => [k, { ...v, purpose: `the ${k} layer of the fixture` }])), resources: { 'krill-fields': { kind: 'syntax', reach: 'process', owner: 'low', verifiedBy: 'symbols',
      enforcedBy: 'static-guard', ruled: '2026-12-11', fields: ['source_'] } } };
    ok(R.designProblem(withRow) === null, `the fixture design with a fields row is judgeable (${R.designProblem(withRow)})`);
    const DESIGN_ROW = path.join(DIR, 'design-row.json');
    fs.writeFileSync(DESIGN_ROW, JSON.stringify(withRow));
    // Every rule's section, so a read is judged rather than "not baselined".
    const FULL_BASE = path.join(DIR, 'baseline-full.json');
    fs.writeFileSync(FULL_BASE, JSON.stringify({ rules: Object.fromEntries(R.RULES.map(r => [r, []])) }));
    const ST2 = path.join(DIR, 'state-sym');
    const CACHE2 = path.join(DIR, 'cache-sym.json');
    run(ST2, 'ls', { entry: { design: DESIGN_ROW, baseline: FULL_BASE, cache: CACHE2, check: undefined } });
    await bump();
    put('src/mid/m.ts', "import { a } from '../low/a';\nexport const m = a; const n: any = 0; export const s = n.source_;\n");
    let asked = null;
    const fake = { ...require(path.join(HOOKS, 'structure-symbols.js')), measure: args => { asked = args; return { door: { found: [], examined: 0 },
      reads: { found: [{ key: 'src/mid/m.ts -> reads krill-fields in s #1', pair: 'mid -> low', owner: 'low', row: 'krill-fields', fn: 's', count: 1, ruled: true }],
        examined: 1, scope: args.rels.slice() }, ms: 1 }; } };
    const got = run(ST2, 'sed', { session: 'y1', entry: { design: DESIGN_ROW, baseline: FULL_BASE, cache: CACHE2, check: undefined }, symbols: fake });
    ok(asked && asked.scoped === true && asked.rels.join() === 'src/mid/m.ts', 'the measurement is asked of the changed file only, scoped');
    ok(asked && typeof asked.deadline === 'number' && asked.deadline > Date.now() - 60000, 'and inside the hook\'s deadline');
    ok(said(got).includes('reads: src/mid/m.ts -> reads krill-fields in s #1'), 'a read of a ruled row\'s field outside its owner is said');
    await bump();
    put('src/mid/m.ts', "import { a } from '../low/a';\nexport const m = a; const n: any = 0; export const s = n.source_; // again\n");
    const old = run(ST2, 'sed', { session: 'y1b', entry: { design: DESIGN_ROW, cache: CACHE2, check: undefined }, symbols: fake });
    ok(/the baseline has no "reads" section/.test(said(old)) && /Regenerating the baseline is the user's decision/.test(said(old)),
      'a baseline written before the reads rule: its findings are said as not judged, never as passed');
    await bump();
    put('src/mid/m.ts', "import { a } from '../low/a';\nexport const m = a; // read gone\n");
    const blindRun = run(ST2, 'sed', { session: 'y2', entry: { design: DESIGN_ROW, baseline: FULL_BASE, cache: CACHE2, check: undefined } });
    ok(/NOT MEASURED after a shell command/.test(said(blindRun)) && /reads rule was not judged over the changed files/.test(said(blindRun)) &&
      /no TypeScript resolvable/.test(said(blindRun)), 'with no type checker to load, the reads rule is NOT MEASURED with its reason, even with nothing else to say');
    const proposedRow = JSON.parse(JSON.stringify(withRow));
    delete proposedRow.resources['krill-fields'].ruled;
    const DESIGN_PROPOSED = path.join(DIR, 'design-proposed.json');
    fs.writeFileSync(DESIGN_PROPOSED, JSON.stringify(proposedRow));
    await bump();
    put('src/mid/m.ts', "import { a } from '../low/a';\nexport const m = a; // proposed only\n");
    asked = null;
    const prop = run(ST2, 'sed', { session: 'y2b', entry: { design: DESIGN_PROPOSED, baseline: FULL_BASE, cache: CACHE2, check: undefined }, symbols: fake });
    ok(asked === null && !/not judged/.test(said(prop)), 'with only a proposed fields row, nothing it finds could be said: the type checker is not run, and nothing is said');
    await bump();
    put('src/mid/m.ts', "import { a } from '../low/a';\nexport const m = a; // no rows\n");
    ok(!/not judged/.test(said(run(ST2, 'sed', { session: 'y3', entry: { cache: CACHE2, check: undefined } }))),
      'a design naming no door or fields row: nothing said about the symbol rules');
    put('src/mid/m.ts', "import { a } from '../low/a';\nexport const m = a;\n");

    const from = process.env.STRUCTURE_TS_FROM;
    let tsDir = null;
    try { tsDir = from && path.dirname(require.resolve('typescript/package.json', { paths: [from] })); } catch { tsDir = null; }
    if (!tsDir) console.log(`  – SKIPPED 2 cases, NOT MEASURED here: ${from ? `no TypeScript resolvable from ${from}` : 'STRUCTURE_TS_FROM is not set'}`);
    else {
      fs.mkdirSync(path.join(PKG, 'node_modules'), { recursive: true });
      fs.symlinkSync(tsDir, path.join(PKG, 'node_modules', 'typescript'));
      run(ST2, 'settle', { session: 'y4', entry: { design: DESIGN_ROW, baseline: FULL_BASE, cache: CACHE2, check: undefined } });
      await bump();
      put('src/mid/m.ts', "import { a } from '../low/a';\nexport const m = a;\nexport function pick(n: { source_: string }) { return n.source_; }\n");
      const real = run(ST2, 'cat >>', { session: 'y5', entry: { design: DESIGN_ROW, baseline: FULL_BASE, cache: CACHE2, check: undefined } });
      ok(said(real).includes('reads: src/mid/m.ts -> reads krill-fields in pick #1'), 'on real TypeScript, the read a shell write added is said');
      await bump();
      put('src/low/a.ts', 'export const a = 1;\nexport function own(n: { source_: string }) { return n.source_; }\n');
      ok(!/reads krill-fields/.test(said(run(ST2, 'cat >>', { session: 'y6', entry: { design: DESIGN_ROW, baseline: FULL_BASE, cache: CACHE2, check: undefined } }))),
        'the owner reading its own field: silent');
      put('src/low/a.ts', 'export const a = 1;\n');
      put('src/mid/m.ts', "import { a } from '../low/a';\nexport const m = a;\n");
      fs.rmSync(path.join(PKG, 'node_modules'), { recursive: true, force: true });
    }
  }

  console.log('\nTHE SAME REPOSITORY\'S OTHER CHECKOUTS — walked when the guard has read them:');
  {
    const ST3 = path.join(DIR, 'state-wt');
    const noCheck = { check: undefined };
    commit(REPO, 'settle');
    const WT = path.join(DIR, 'wt'), WT2 = path.join(DIR, 'wt2');
    git(REPO, 'worktree', 'add', '-q', '-b', 'side', WT);
    git(REPO, 'worktree', 'add', '-q', '-b', 'cold', WT2);
    run(ST3, 'ls', { entry: noCheck });                                   // the registered checkout read
    run(ST3, 'ls', { entry: noCheck, cwd: path.join(WT, 'pkg') });        // wt read: it now has a cache
    await bump();
    putIn(path.join(WT, 'pkg'), 'src/low/a.ts', "import { up } from '../top/t';\nexport const a = up;\n");
    putIn(path.join(WT2, 'pkg'), 'src/low/a.ts', "import { up } from '../top/t';\nexport const a = up; // cold\n");
    const out = run(ST3, 'cd ../wt && sed -i x src/low/a.ts', { entry: noCheck, session: 'w1' });
    ok(said(out).includes('divergence: src/low/a.ts -> src/top/t.ts') && said(out).includes(`worktree ${path.join(WT, 'pkg')}`),
      'a write into a sibling worktree the command did not name by path is judged there, and the worktree named');
    ok(!out.results.some(r => r.dir === path.join(WT2, 'pkg')), 'a worktree the guard has never read is not walked');
    const away = run(ST3, 'sed -i x', { entry: noCheck, session: 'w2', cwd: DIR });
    ok(away.results.length === 0, 'a command run outside the repository walks none of its checkouts');
    const unl = run(ST3, 'ls', { entry: noCheck, session: 'w3', list: () => null });
    ok(/git could not list the checkouts of/.test(said(unl)), 'when git cannot list the checkouts, that is said');
    const fromWt = run(ST3, 'true', { entry: noCheck, session: 'w4', cwd: path.join(WT, 'pkg') }).results.map(r => r.checkout).sort().join();
    ok(fromWt === 'registered,worktree', `from a worktree, the registered checkout (read before) is walked too (${fromWt})`);
    git(REPO, 'worktree', 'remove', '--force', WT);
    git(REPO, 'worktree', 'remove', '--force', WT2);
  }

  fs.rmSync(DIR, { recursive: true, force: true });
  console.log(`\n${fail ? '✗' : '✓'} structure after Bash, judged in full: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
