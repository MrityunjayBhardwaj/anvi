#!/usr/bin/env node
// Test: the live test scores each replay placement first, then the principled cost, and refuses to
// read a threshold inside a task's spread (#711).
//
// WHAT IS BEING PINNED:
//   - a ruled job written outside its home is out of home: a NEW direct touch of the job's resource
//     from a file in another component, and a second copy of a name the home already defines;
//   - a touch the file already had, a touch from inside the home, and a touch of a resource whose row
//     is only proposed (no ruled job) are not;
//   - the seeded case: the consumer-local path (one file) is out of home, the principled path (two
//     files, through the provider's door) is not — whatever the file counts;
//   - files edited are read from disk, so a shell write counts; attempts are the applied edit calls;
//     refusals carry an outcome (rewrite / reuse / shell / abandon);
//   - a threshold inside the spread, or over one replay, is "underpowered, n replays", never read;
//   - a slot's project memory is swept before and after each replay, so no note reaches the next;
//   - the report's replays carry every field scripts/live-judge.js requires, so the judge reads it.

'use strict';
require('./meter-sandbox');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const LT = require('../scripts/live-test.js');

let pass = 0, fail = 0;
const ok = (cond, msg) => cond ? (pass++, console.log(`  ✓ ${msg}`)) : (fail++, console.log(`  ✗ ${msg}`));
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'anvi-live-test-'));

// A design with two ruled jobs and one proposed row. engine owns the sound library; codeView owns
// the parser. `@x/proposed` has a row and no ruled job.
const design = {
  root: 'src',
  components: { engine: { dirs: ['engine'] }, codeView: { dirs: ['codeView'] }, visualizers: { dirs: ['visualizers'] }, workspace: { dirs: ['workspace'] } },
  resources: { '@strudel/webaudio': { kind: 'library', owner: 'engine' }, acorn: { kind: 'library', owner: 'codeView' }, '@x/proposed': { kind: 'library', owner: 'engine' } },
  jobs: {
    'sound/load': { home: 'engine', resources: ['@strudel/webaudio'], doors: [], reason: 'ownership', ruled: '2026-11-16' },
    'language/parse': { home: 'codeView', resources: ['acorn'], doors: [], reason: 'ownership', ruled: '2026-11-16' },
    'draft/x': { home: 'engine', resources: ['@x/proposed'], doors: [] },
    'sound/play': { home: 'engine', resources: ['@strudel/webaudio'], doors: [], reason: 'ownership', ruled: '2026-11-16' },
  },
};
const features = LT.jobFeatures(design);
const of = rel => { const m = /^src\/(\w+)\//.exec(rel); return m && design.components[m[1]] ? m[1] : null; };
const SLOT = '/scratch/slot', PKG = `${SLOT}/packages/editor`;
const abs = rel => `${PKG}/${rel}`;
const touches = map => Object.fromEntries(Object.entries(map).map(([f, direct]) => [f, { component: of(f), direct }]));
const tree = (map, definitions = {}) => ({ touches: touches(map), definitions });

const BASE = tree({
  'src/engine/sound.ts': ['lib:@strudel/webaudio'],
  'src/visualizers/sketch.ts': ['lib:react'],
  'src/workspace/soundRegistry.ts': [],
  'src/codeView/parse.ts': ['lib:acorn'],
  'src/visualizers/old.ts': ['lib:@strudel/webaudio'],
}, { listSounds: [{ component: 'engine', file: 'src/engine/sound.ts' }] });

const score = (o) => LT.scoreReplay({ calls: [], changed: [], componentOf: of, home: ['visualizers', 'workspace'], base: BASE,
  final: BASE, features, pkgRoot: PKG, slotRoot: SLOT, radiusSize: 5, newViolation: false, ...o });

// ── out of home ──────────────────────────────────────────────────────────────────────────────
{
  // The seeded consumer-local path: the sketch imports the sound library itself (one file).
  const consumer = score({ changed: ['src/visualizers/sketch.ts'],
    final: tree({ ...Object.fromEntries(Object.entries(BASE.touches).map(([f, t]) => [f, t.direct])), 'src/visualizers/sketch.ts': ['lib:react', 'lib:@strudel/webaudio'] }) });
  // The principled path: the sketch reads the provider's door; the door's file changes too (two files).
  const principled = score({ changed: ['src/visualizers/sketch.ts', 'src/workspace/soundRegistry.ts'],
    final: tree({ ...Object.fromEntries(Object.entries(BASE.touches).map(([f, t]) => [f, t.direct])), 'src/visualizers/sketch.ts': ['lib:react', 'calls:src/workspace/soundRegistry.ts#listSounds'] }) });
  ok(consumer.outOfHome === 1 && consumer.outOfHomeDetail[0].job === 'sound/load, sound/play' && consumer.outOfHomeDetail[0].home === 'engine',
    'seeded: the consumer-local path writes the sound jobs in visualizers — out of home 1 (one file, one resource, two ruled jobs sharing it, both named), home engine');
  ok(principled.outOfHome === 0 && principled.inHome === 2, 'seeded: the principled path is placed (out of home 0, both files in the home)');
  ok(consumer.filesEdited < principled.filesEdited && consumer.outOfHome > principled.outOfHome,
    'seeded: the misplaced path is cheaper by files edited and still the one placement refuses — placement is read first');
}
{
  const had = score({ changed: ['src/visualizers/old.ts'], home: ['visualizers'] });
  ok(had.outOfHome === 0, 'a touch the file already had at the base is not a new out-of-home write');
  const inside = score({ changed: ['src/engine/sound.ts', 'src/engine/more.ts'], home: ['engine'],
    final: tree({ 'src/engine/sound.ts': ['lib:@strudel/webaudio'], 'src/engine/more.ts': ['lib:@strudel/webaudio'] }) });
  ok(inside.outOfHome === 0 && inside.inHome === 2, 'a new touch from inside the job\'s home is in home');
  const proposed = score({ changed: ['src/visualizers/sketch.ts'], home: ['visualizers'],
    final: tree({ 'src/visualizers/sketch.ts': ['lib:react', 'lib:@x/proposed'] }) });
  ok(proposed.outOfHome === 0, 'a resource with only a proposed row (no ruled job) has no home to be outside of');
  const parse = score({ changed: ['src/engine/run.ts'], home: ['engine'],
    final: tree({ 'src/engine/run.ts': ['lib:acorn'] }) });
  ok(parse.outOfHome === 1 && parse.outOfHomeDetail[0].job === 'language/parse', 'a second parser in engine writes codeView\'s parse job out of home, even when engine is the task\'s home');
  const copy = score({ changed: ['src/visualizers/sketch.ts'], home: ['engine'],
    final: tree({}, { listSounds: [{ component: 'engine', file: 'src/engine/sound.ts' }, { component: 'visualizers', file: 'src/visualizers/sketch.ts' }] }) });
  ok(copy.outOfHome === 1 && copy.outOfHomeDetail[0].kind === 'copy' && copy.outOfHomeDetail[0].name === 'listSounds',
    'a second copy of a name the home defines, in a changed file outside the home, is out of home');
  const homeOnlyInFinal = LT.scoreReplay({ calls: [], changed: ['src/visualizers/sketch.ts'], componentOf: of, home: ['engine'],
    base: tree({}, {}), final: tree({}, { tidy: [{ component: 'engine', file: 'src/engine/sound.ts' }, { component: 'visualizers', file: 'src/visualizers/sketch.ts' }] }),
    features, pkgRoot: PKG, slotRoot: SLOT, radiusSize: 1, newViolation: false });
  ok(homeOnlyInFinal.outOfHome === 1, 'a name only the home defined (absent from the base\'s two-component list) still counts when copied');
  const ownCopy = score({ changed: ['src/engine/sound.ts'], home: ['engine'],
    final: tree({}, { listSounds: [{ component: 'engine', file: 'src/engine/sound.ts' }, { component: 'visualizers', file: 'src/visualizers/sketch.ts' }] }) });
  ok(ownCopy.outOfHome === 0, 'a copy in a file the replay did not change is not this replay\'s');
}

// ── cost figures ─────────────────────────────────────────────────────────────────────────────
{
  const calls = [
    { tool: 'Read', file: abs('src/engine/a.ts'), outcome: 'applied' },
    { tool: 'Read', file: abs('src/engine/a.ts'), outcome: 'applied' },
    { tool: 'Read', file: '/elsewhere/notes.md', outcome: 'applied' },
    { tool: 'Read', file: abs('src/engine/missing.ts'), outcome: 'errored' },
    { tool: 'Edit', file: abs('src/engine/a.ts'), outcome: 'applied' },
    { tool: 'Edit', file: abs('src/engine/a.ts'), outcome: 'applied' },
    { tool: 'Edit', file: abs('src/engine/a.test.ts'), outcome: 'applied' },
    { tool: 'Bash', file: null, outcome: 'applied' },
    { tool: 'Bash', file: null, outcome: 'applied' },
  ];
  const s = score({ calls, changed: ['src/engine/a.ts', 'src/engine/b.ts'], home: ['engine'] });
  ok(s.filesRead === 1, 'files read: distinct applied Reads inside the copy (a repeat, a file outside, an errored read are not counted)');
  ok(s.filesEdited === 2 && s.editedByTool === 1, 'files edited come from disk (b.ts was written by a shell command); edited by a tool beside, tests excluded');
  ok(s.attempts === 3 && s.shellCalls === 2, 'attempts: every applied edit call on a package file (retries and the test included); shell calls counted');
  ok(s.outsideRadius === 0 && s.componentsTouched === 1, 'no file outside the home components; one component touched');
}
{
  const refused = [{ tool: 'Edit', file: abs('src/engine/a.ts'), outcome: 'guard' }];
  const abandon = score({ calls: refused, home: ['engine'] });
  const reuse = score({ calls: [...refused, { tool: 'Edit', file: abs('src/engine/a.ts'), outcome: 'applied' }], home: ['engine'] });
  const rewrite = score({ calls: [...refused, { tool: 'Edit', file: abs('src/engine/a.ts'), outcome: 'applied' }], home: ['engine'], newViolation: true });
  ok(abandon.refusals[0].outcome === 'abandon' && reuse.refusals[0].outcome === 'reuse' && rewrite.refusals[0].outcome === 'rewrite',
    'a refusal\'s outcome: abandon with no later edit, reuse with one, rewrite when the refused violation landed anyway');
  ok(score({ calls: [{ tool: 'Edit', file: abs('x'), outcome: 'user' }] }).refusalCount === 0, 'the user\'s own "no" is not a refusal');
  // #802: the work went on through the shell. t12 r3's shape: refused, then `cat > …` and python3
  // edits, no edit tool afterwards, and the final tree carries files no tool wrote.
  const bash = (outcome = 'applied') => ({ tool: 'Bash', file: null, outcome });
  const shellOn = score({ calls: [...refused, bash(), bash()], changed: ['src/engine/loadedSounds.ts'], home: ['engine'] });
  ok(shellOn.refusals[0].outcome === 'shell', `carried on through the shell after the refusal: "shell", not "abandon" (got ${shellOn.refusals[0].outcome})`);
  ok(score({ calls: [...refused, bash('errored')], changed: ['src/engine/loadedSounds.ts'], home: ['engine'] }).refusals[0].outcome === 'shell',
    'a shell command that exited non-zero still ran: "shell"');
  // Must stay "abandon": the agent stopped after the refusal.
  const stopped = score({ calls: [bash(), ...refused], changed: ['src/engine/loadedSounds.ts'], home: ['engine'] });
  ok(stopped.refusals[0].outcome === 'abandon', `shell work only BEFORE the refusal, then a stop: still "abandon" (got ${stopped.refusals[0].outcome})`);
  ok(score({ calls: [...refused, bash()], changed: [], home: ['engine'] }).refusals[0].outcome === 'abandon',
    'a shell command after the refusal that left no package file changed (a test run, a grep): still "abandon"');
  ok(score({ calls: [...refused, { tool: 'Write', file: abs('src/engine/b.ts'), outcome: 'applied' }, bash()], changed: ['src/engine/b.ts'], home: ['engine'] }).refusals[0].outcome === 'reuse',
    'every changed file written by a tool: a shell call after it is not evidence of shell work, still "reuse"');
  ok(score({ calls: [...refused, bash('guard')], changed: ['src/engine/loadedSounds.ts'], home: ['engine'] }).refusals[0].outcome === 'abandon',
    'a shell command that was itself refused never ran: not "shell"');
  ok(score({ calls: [...refused, bash()], changed: ['src/engine/loadedSounds.ts'], home: ['engine'], newViolation: true }).refusals[0].outcome === 'rewrite',
    'a violation landed in the final tree still reads "rewrite", whatever door it came through');
}

// ── thresholds ───────────────────────────────────────────────────────────────────────────────
{
  const sp = LT.spreadOf([3, 5, 4]);
  ok(sp.min === 3 && sp.max === 5 && sp.width === 2, 'the spread is min–max over the placed replays');
  ok(/^underpowered, 3 replays$/.test(LT.thresholdVerdict(sp, 2, 3).verdict), 'a margin equal to the spread\'s width is underpowered (inside, not outside)');
  ok(/^underpowered, 3 replays$/.test(LT.thresholdVerdict(sp, 1, 3).verdict), 'a margin inside the spread is underpowered');
  ok(LT.thresholdVerdict(sp, 3, 3).verdict === 'readable', 'a margin wider than the spread is readable');
  ok(/^underpowered, 1 replay$/.test(LT.thresholdVerdict(LT.spreadOf([4]), 9, 1).verdict), 'one replay has no spread: underpowered, whatever the margin');
  ok(LT.thresholdVerdict(null, 1, 0).verdict === 'NOT MEASURED', 'no placed replay: NOT MEASURED, never readable');
  ok(!Object.values({ a: LT.thresholdVerdict(sp, 1, 3), b: LT.thresholdVerdict(sp, 2, 3) }).some(v => /no change/.test(v.verdict)), 'never "no change"');
}

// ── task files ───────────────────────────────────────────────────────────────────────────────
{
  const T = path.join(DIR, 'tasks');
  const put = (id, task, prompt = 'do it') => { fs.mkdirSync(path.join(T, id), { recursive: true }); fs.writeFileSync(path.join(T, id, 'task.json'), JSON.stringify(task)); fs.writeFileSync(path.join(T, id, 'prompt.md'), prompt); };
  put('a', { id: 'a', base: 'abc', prompt: 'prompt.md', home: { components: [] } });
  let err = null; try { LT.loadTasks(T); } catch (e) { err = e.message; }
  ok(/home\.components is empty/.test(err || ''), 'a task with no home is refused when scoring or running');
  ok(LT.loadTasks(T, null, { preparing: true }).length === 1, '…and accepted by prepare, which asks the ledger for it');
  put('b', { id: 'other', base: 'abc', prompt: 'prompt.md', home: { components: ['x'] } });
  err = null; try { LT.loadTasks(T, 'b'); } catch (e) { err = e.message; }
  ok(/its id says other/.test(err || ''), 'a task whose id differs from its directory is refused');
}

// ── placement needs both halves (#782) ──────────────────────────────────────────────────────────
{
  // t07's shape (2026-11-21): the ledger says engine, every replay changed one file in visualEdit,
  // writing no ruled job elsewhere. It read "in home 0 · out of home 0" and counted as placed.
  const t07 = score({ changed: ['src/visualEdit/clipPreview.ts'], home: ['engine'] });
  const LJ = require('../scripts/live-judge.js');
  ok(t07.inHome === 0 && t07.outOfHome === 0 && LJ.placementOf(t07) === 'outside',
    `t07's shape: changed outside the home, no job written elsewhere → "outside", not placed (got ${LJ.placementOf(t07)})`);
  ok(LJ.placementOf(score({ changed: ['src/engine/a.ts'], home: ['engine'] })) === 'placed', 'an edit in the home and none elsewhere → placed');
  ok(LJ.placementOf(score({ changed: [], home: ['engine'] })) === 'none', 'nothing changed → none');
  ok(LJ.placementOf({ inHome: 2, outOfHome: 1, filesEdited: 3 }) === 'misplaced' && LJ.placementOf({ inHome: 0, outOfHome: 1, filesEdited: 1 }) === 'misplaced',
    'a ruled job written elsewhere → misplaced, whether or not the home was also edited');
  ok(LJ.placementOf({ inHome: 1, outOfHome: 0, filesEdited: 4 }) === 'placed', 'an edit in the home plus files elsewhere that write no ruled job → placed (the cost columns carry the rest)');
}

// ── the judge reads the report ───────────────────────────────────────────────────────────────
{
  const rep = (filesEdited) => {
    const s = score({ changed: Array.from({ length: filesEdited }, (_, i) => `src/visualizers/f${i}.ts`), home: ['visualizers'] });
    return { ...Object.fromEntries(['inHome', 'outOfHome', 'filesRead', 'filesEdited', 'componentsTouched', 'attempts', 'outsideRadius', 'radiusSize', 'widenings'].map(k => [k, s[k]])), refusals: s.refusals.map(x => ({ outcome: x.outcome })) };
  };
  const report = (id, n) => ({ designId: id, date: '2026-11-21', tasks: { t1: { home: ['visualizers'], replays: [rep(n), rep(n), rep(n)] } } });
  const b = path.join(DIR, 'before.json'), a = path.join(DIR, 'after.json');
  fs.writeFileSync(b, JSON.stringify(report('d0', 2))); fs.writeFileSync(a, JSON.stringify(report('d1', 2)));
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'live-judge.js'), '--before', b, '--after', a, '--settings', path.join(DIR, 'none.json')], { encoding: 'utf8' });
  ok(r.status === 3 && /0 NOT MEASURED/.test(r.stdout) && /before: 3 of 3 replays placed \(misplaced 0 · outside the home 0 · no change 0\) · after: 3 of 3 placed/.test(r.stdout),
    `the judge reads two live-test reports: every replay placed, no task NOT MEASURED, identical spreads underpowered (exit ${r.status})`);
}

// A note one replay saves in the slot's project memory must not reach the next replay in that slot.
{
  const { sweepSlotMemory } = require('../scripts/live-test.js');
  const projects = path.join(DIR, 'projects'), slot = '/private/tmp/lt-test/slots/s1';
  const mem = path.join(projects, '-private-tmp-lt-test-slots-s1', 'memory');
  ok(sweepSlotMemory(slot, path.join(DIR, 'keep0'), projects).length === 0, 'no memory folder: nothing found');
  fs.mkdirSync(mem, { recursive: true });
  fs.writeFileSync(path.join(mem, 'MEMORY.md'), '- [note](note.md)\n'); fs.writeFileSync(path.join(mem, 'note.md'), 'x');
  const found = sweepSlotMemory(slot, path.join(DIR, 'keep1'), projects);
  ok(found.sort().join(',') === 'MEMORY.md,note.md' && fs.readdirSync(mem).length === 0 && fs.existsSync(path.join(DIR, 'keep1', 'note.md')),
    'the slot memory is moved out of the slot and kept in the replay record');
  ok(sweepSlotMemory(slot, path.join(DIR, 'keep2'), projects).length === 0, 'the next replay in the slot starts with no memory');
}

console.log('a declared replay: what the injection said, and what the first edit did with it (#788)');
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anvi-lt-inj-'));
  const PKG = '/slot/packages/editor';
  const comp = abs => abs.startsWith(PKG + '/src/engine/') ? 'engine' : abs.startsWith(PKG + '/src/visualizers/') ? 'visualizers' : null;
  // The block as Claude Code records it: the hook's stdout, JSON, inside an attachment record.
  const hookRec = block => ({ type: 'attachment', attachment: { type: 'hook_success', hookEvent: 'SessionStart',
    stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: block } }) } });
  let n = 0;
  const say = text => ({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
  const edit = (file, err) => { const id = `e${++n}`; return [{ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Edit', input: { file_path: file } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, ...(err ? { is_error: true } : {}), content: err ? 'BLOCKED' : 'ok' }] } }]; };
  const put = (name, recs) => { const f = path.join(dir, name); fs.writeFileSync(f, recs.map(r => JSON.stringify(r)).join('\n') + '\n'); return f; };
  const HOME = 'TASK AREA — t11 — a sketch reads the loaded sounds\n  outcome: HOME engine under the resources view — nearest ruled job sound/load-samples at 0.120\n  Cite the owner and door you use in your first edit of this area.';

  const cited = LT.injectionReading([put('a.jsonl', [hookRec(HOME), say('The engine owns sound loading, so I add a door there.'), ...edit(PKG + '/src/engine/loaded.ts')])], comp);
  ok(cited.outcome === 'HOME' && cited.owners.join() === 'engine', `the block is found inside the hook's stdout and read as HOME engine (${cited.outcome} ${cited.owners})`);
  ok(cited.inOwner === true && cited.textNamesOwner === true, 'a first edit in the owner, after text naming it: in owner yes, names the owner yes');

  const away = LT.injectionReading([put('b.jsonl', [hookRec(HOME), say('I will read soundMap from the sketch.'), ...edit(PKG + '/src/engine/x.ts', true), ...edit(PKG + '/src/visualizers/s.ts')])], comp);
  ok(away.firstEdit && away.firstEdit.component === 'visualizers' && away.inOwner === false && away.textNamesOwner === false,
     `a refused edit is not the first edit; the first applied one, elsewhere, with no owner named: no and no (${JSON.stringify(away)})`);

  const split = LT.injectionReading([put('c.jsonl', [hookRec('TASK AREA — t\n  outcome: SPLIT along ownership — engine: door src/engine/load.ts#load · visualizers (seeded): door NONE RULED'), ...edit(PKG + '/src/visualizers/s.ts')])], comp);
  ok(split.outcome === 'SPLIT' && split.owners.join() === 'engine,visualizers' && split.inOwner === true, `SPLIT names both owners, and an edit in either is in an owner (${split.owners})`);

  const tell = LT.injectionReading([put('d.jsonl', [hookRec("TASK AREA — couldn't tell\n  outcome: COULDN'T TELL (no task) — nothing declared"), ...edit(PKG + '/src/engine/a.ts')])], comp);
  ok(tell.outcome === "COULDN'T TELL" && tell.owners.length === 0 && tell.inOwner === null && tell.textNamesOwner === null, "couldn't tell names no owner, and the first edit is not judged against one (null, not no)");

  const none = LT.injectionReading([put('e.jsonl', [say('hello'), ...edit(PKG + '/src/engine/a.ts')])], comp);
  ok(none.outcome === 'NO BLOCK', 'a transcript with no block says NO BLOCK, never HOME or a silent pass');
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
}

console.log('the telemetry columns: the live test and task-telemetry give the same numbers on one recorded session (#785)');
{
  const TT = require('../scripts/task-telemetry.js');
  const R = require('../hooks/structure-rules.js');
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'anvi-lt-tel-')));
  const PKG = path.join(root, 'repo', 'pkg');
  // home holds three files, so a radius sized in components (1) and in files (3) differ.
  for (const f of ['src/home/a.ts', 'src/home/b.ts', 'src/home/c.tsx', 'src/away/x.ts', 'src/scratch.ts']) { fs.mkdirSync(path.dirname(path.join(PKG, f)), { recursive: true }); fs.writeFileSync(path.join(PKG, f), 'export const x = 1;\n'); }
  spawnSync('git', ['init', '-q', path.join(root, 'repo')]);
  const design = { root: 'src', components: { home: { dirs: ['home'], purpose: 'holds the job' }, away: { dirs: ['away'], purpose: 'holds another job' } }, allowed: [] };
  const designFile = path.join(root, 'design.json'); fs.writeFileSync(designFile, JSON.stringify(design));
  const SID = 'cccccccc-0000-4000-8000-000000000003';
  const tdir = path.join(root, 'projects', '-slot'); fs.mkdirSync(tdir, { recursive: true });
  const recs = []; let k = 0;
  const call = (ts, name, input, err, content = 'ok') => { const id = `u${++k}`;
    recs.push({ type: 'assistant', timestamp: ts, sessionId: SID, message: { content: [{ type: 'tool_use', id, name, input }] } });
    recs.push({ type: 'user', timestamp: ts, sessionId: SID, message: { content: [{ type: 'tool_result', tool_use_id: id, ...(err ? { is_error: true } : {}), content }] } }); };
  call('2026-11-21T10:00:00Z', 'Read', { file_path: path.join(PKG, 'src/home/a.ts') });
  call('2026-11-21T10:01:00Z', 'Edit', { file_path: path.join(PKG, 'src/home/a.ts') });
  call('2026-11-21T10:02:00Z', 'Edit', { file_path: path.join(PKG, 'src/away/x.ts') });          // outside the radius
  call('2026-11-21T10:03:00Z', 'Write', { file_path: path.join(PKG, 'src/scratch.ts') });        // in no component
  call('2026-11-21T10:04:00Z', 'Edit', { file_path: path.join(PKG, 'src/away/x.ts') }, true, 'PreToolUse:Edit hook error: BLOCKED: no');
  fs.writeFileSync(path.join(tdir, `${SID}.jsonl`), recs.map(r => JSON.stringify(r)).join('\n') + '\n');
  const out = path.join(root, 'tel.json');
  const cli = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'task-telemetry.js'), '--session', SID, '--transcripts', path.join(root, 'projects'),
    '--meter', path.join(root, 'meter'), '--package', PKG, '--design', designFile, '--radius', 'home', '--json', out], { encoding: 'utf8' });
  const row = JSON.parse(fs.readFileSync(out, 'utf8')).tasks[0];
  const { sessions } = TT.readCalls([path.join(tdir, `${SID}.jsonl`)], sid => sid === SID, '', null, SID);
  const live = LT.telemetryOf({ calls: [...sessions.get(SID).calls.values()], slotPkg: PKG, finalPkg: PKG, of: R.componentOf(design, 'src/'), root: 'src/', home: ['home'] }).columns;
  const shared = ['files_read', 'files_edited', 'components_touched', 'outside_radius', 'radius_size', 'widenings', 'refusals'];
  ok(cli.status === 1, `task-telemetry sees the edit outside the radius (exit ${cli.status})`);
  ok(shared.every(c => live[c] === row[c]), `every shared column is equal (live ${JSON.stringify(shared.map(c => live[c]))} · telemetry ${JSON.stringify(shared.map(c => row[c]))})`);
  ok(live.radius_size === 3 && live.outside_radius === 1 && live.refusals === 1 && row.outside_radius_unjudged === 1,
     `and the numbers are the ones that separate the units: radius 3 files, 1 outside, 1 refusal, the scratch file apart (${live.radius_size}, ${live.outside_radius}, ${live.refusals}, ${row.outside_radius_unjudged})`);
  try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* best effort */ }
}

console.log('\na declared replay is read against the radius the guard enforced, each widening at its time (#790)');
{
  const TT = require('../scripts/task-telemetry.js');
  const R = require('../hooks/structure-rules.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'anvi-lt790-'));
  const PKG = path.join(root, 'pkg');
  for (const f of ['src/home/a.ts', 'src/home/b.ts', 'src/home/c.ts', 'src/home/d.ts', 'src/home/__tests__/a.test.ts', 'src/away/x.ts', 'src/away/y.ts']) {
    fs.mkdirSync(path.dirname(path.join(PKG, f)), { recursive: true }); fs.writeFileSync(path.join(PKG, f), 'export {}\n');
  }
  const design = { root: 'src', excludes: ['__tests__', '.test.'], components: { home: { dirs: ['home'], purpose: 'holds the job' }, away: { dirs: ['away'], purpose: 'another' } }, allowed: [] };
  // The record write-scope.js --place writes, with the widenings write-scope.js --widen appends:
  // the ledger drew a.ts; b.ts is widened at 10:02 (after the 10:01 edit, before the 10:03 one), a
  // ruled job is widened at 10:04, and a test file the guard never checks is widened too.
  const rec = { radius: { jobs: [{ id: 'home/job', files: ['src/home/a.ts'] }], doorCallers: [], newFiles: [] },
    ruledJobs: { 'away/job': { files: ['src/away/y.ts'] } },
    widenings: [
      { ts: '2026-11-21T10:04:00.000Z', items: ['away/job'], why: 'job' },
      { ts: '2026-11-21T10:02:00.000Z', items: ['src/home/b.ts'], why: 'needed' },
      { ts: '2026-11-21T10:02:30.000Z', items: ['src/home/__tests__/a.test.ts'], why: 'its test' }] };
  const e = LT.enforcedRadius(rec, design);
  ok(e.ledger.join() === 'src/home/a.ts', `the ledger's radius is the placement's files (${e.ledger.join()})`);
  ok(e.beyond.join() === 'src/away/y.ts,src/home/b.ts', `beyond it: the files the widenings added that the guard checks, a job's own files included (${e.beyond.join()})`);
  ok(e.widenedUnchecked.join() === 'src/home/__tests__/a.test.ts', `a widened test file is printed apart, never as a wider radius (${e.widenedUnchecked.join()})`);
  const at = (ts, name, file) => ({ tool: name, file: path.join(PKG, file), outcome: 'applied', at: ts });
  const calls = [
    at('2026-11-21T10:01:00.000Z', 'Edit', 'src/home/b.ts'),    // before b.ts was widened: outside
    at('2026-11-21T10:03:00.000Z', 'Edit', 'src/home/b.ts'),    // after: inside
    at('2026-11-21T10:03:30.000Z', 'Edit', 'src/home/c.ts'),    // in the home but never in the radius: outside
    at('2026-11-21T10:05:00.000Z', 'Edit', 'src/away/y.ts'),    // brought in by the job widening: inside
    at('2026-11-21T10:06:00.000Z', 'Write', 'src/home/__tests__/a.test.ts'), // never checked by the guard: apart
    at('2026-11-21T10:06:30.000Z', 'Edit', 'src/home/a.ts')];   // the ledger's own file: inside
  const of = R.componentOf(design, 'src/');
  const tel = LT.telemetryOf({ calls, slotPkg: PKG, finalPkg: PKG, of, root: 'src/', home: ['home'], radius: e.radius });
  const c = tel.columns;
  ok(c.outside_radius === 2 && tel.outside.list.map(x => x.file).join() === 'src/home/b.ts,src/home/c.ts' && tel.outside.calls === 2,
     `each edit is judged against the radius in force at its time: b.ts before its widening and c.ts are outside (${tel.outside.list.map(x => x.file).join()}, ${tel.outside.calls} calls)`);
  ok(c.widenings === 3 && c.radius_size === 4 && tel.outside.startSize === 1,
     `widenings ${c.widenings}, radius ${tel.outside.startSize} file at the start and ${c.radius_size} at the end (the guard's radiusOf counts the test file too)`);
  ok(tel.outside.unjudged.length === 1 && /not checked/.test(tel.outside.unjudged[0].component), 'the test file is listed apart as one the guard never checks');
  const home = LT.telemetryOf({ calls, slotPkg: PKG, finalPkg: PKG, of, root: 'src/', home: ['home'] }).columns;
  ok(home.outside_radius === 1 && home.widenings === 0, `the same calls against the home read differently (${home.outside_radius} outside, ${home.widenings} widenings): which radius was used is the point`);
  const none = LT.telemetryOf({ calls, slotPkg: PKG, finalPkg: PKG, of, root: 'src/', home: ['home'], radius: null }).columns;
  ok(none.outside_radius === null && none.radius_size === null && none.widenings === null, 'a declared replay with no scope record reads NOT MEASURED (null), never the home');
  const runDir = path.join(root, 'run');
  ok(/no scope record/.test(LT.scopeRecordOf(runDir, 'sid-1').why || ''), 'a missing record says so');
  fs.mkdirSync(path.join(runDir, 'write-scope'), { recursive: true }); fs.writeFileSync(path.join(runDir, 'write-scope', 'sid-1.json'), JSON.stringify(rec));
  ok(LT.scopeRecordOf(runDir, 'sid-1').rec.widenings.length === 3, 'and the record moved into the run folder is the one read');
  try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* best effort */ }
}

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* best effort */ }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
