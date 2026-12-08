#!/usr/bin/env node
// Test: the judge flags a ruling or the guard for reopening without anyone reading the numbers (#715).
//
// WHAT IS BEING PINNED, each through the shipped command and its exit code:
//   - a seeded regression is flagged: a placed task whose principled cost rose beyond its spread,
//     and a move after which a task writes outside the ledger's home;
//   - a fall in files edited that comes with an out-of-home edit is SPRAWL (reopens the guard) and
//     is never printed as a fall;
//   - a move inside the spread is "underpowered, n replays" while the smallest effect is unruled,
//     and "no change" only once it is ruled and the spreads are narrower than it;
//   - a rewrite after a refusal reopens the guard; refusals are never summed into cost;
//   - misplaced before and placed now is a BASELINE, compared to nothing, even when it costs more;
//   - a task missing from either report, or with one replay, is NOT MEASURED, never a pass.

'use strict';
require('./meter-sandbox');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

let pass = 0, fail = 0;
const ok = (cond, msg) => cond ? (pass++, console.log(`  ✓ ${msg}`)) : (fail++, console.log(`  ✗ ${msg}`));
const CMD = path.join(__dirname, '..', 'scripts', 'live-judge.js');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'anvi-judge-'));
const put = (name, body) => { const f = path.join(DIR, name); fs.writeFileSync(f, JSON.stringify(body)); return f; };
const UNRULED = path.join(DIR, 'absent-settings.json');
const ruled = v => put(`settings-${v}.json`, { settings: { 'judge.smallestEffect': { value: v, ruled: '2026-11-20', why: 'test' } } });

// A replay: placed, cost given; any field overridable.
const rep = (o = {}) => ({ inHome: 3, outOfHome: 0, filesRead: 10, filesEdited: 3, componentsTouched: 1, attempts: 1, outsideRadius: 0, radiusSize: 4, widenings: 0, refusals: [], ...o });
const report = (id, tasks) => ({ designId: id, date: '2026-11-20', tasks });
const runJ = (before, after, settings = UNRULED, extra = []) => {
  const r = spawnSync(process.execPath, [CMD, '--before', put(`b-${++runJ.n}.json`, before), '--after', put(`a-${runJ.n}.json`, after), '--settings', settings, ...extra], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout };
};
runJ.n = 0;
const task = (out, name) => (out.split(/^── task /m).find(s => s.startsWith(name + '\n')) || '');
const steady = [rep(), rep({ filesRead: 12 }), rep({ filesRead: 11 })];

console.log('\nA SEEDED REGRESSION IS FLAGGED — nobody reads the numbers');
{
  const r = runJ(report('d0', { t1: { replays: steady } }), report('d1', { t1: { replays: [rep({ filesEdited: 7 }), rep({ filesEdited: 8 }), rep({ filesEdited: 7 })] } }));
  ok(r.code === 1, `principled cost rose beyond the spread (files edited 3 → 7–8): exit 1 (got ${r.code})`);
  ok(/filesEdited\s+3 → 7–8\s+RISE/.test(task(r.out, 't1')) && /REOPEN THE RULING: t1/.test(r.out), 'the rise is named, and the ruling is to be reopened');
  ok(/REOPEN THE GUARD:\s+no task/.test(r.out), 'and the guard is not blamed for it');

  const m = runJ(report('d0', { t1: { replays: steady } }), report('d1', { t1: { home: ['factory'], replays: [rep(), rep({ outOfHome: 1 }), rep()] } }));
  ok(m.code === 1 && /MISPLACED\s+1 of 3 replays wrote the job outside the home the ledger names \(factory\)/.test(task(m.out, 't1')), `a move after which a replay writes outside its home: MISPLACED, exit 1 (got ${m.code})`);
  ok(/REOPEN THE RULING: t1/.test(m.out), 'which reopens the ruling, at equal cost');
}

console.log('\nA FALL WITH AN OUT-OF-HOME EDIT IS SPRAWL, NEVER AN IMPROVEMENT');
{
  const r = runJ(report('d0', { t1: { replays: [rep({ filesEdited: 5 }), rep({ filesEdited: 6 }), rep({ filesEdited: 5 })] } }),
                 report('d1', { t1: { replays: [rep({ filesEdited: 1, outOfHome: 1 }), rep({ filesEdited: 1, outOfHome: 1 }), rep({ filesEdited: 2 })] } }));
  const t = task(r.out, 't1');
  ok(r.code === 1 && /SPRAWL\s+files edited fell .* a refusal that failed to fire — reopens the GUARD, not the ruling/.test(t), `files edited 5 → 1 with out-of-home edits: SPRAWL, exit 1 (got ${r.code})`);
  ok(!/\bfall\b/.test(t) && /REOPEN THE GUARD:\s+t1/.test(r.out) && /REOPEN THE RULING: no task/.test(r.out), 'it prints no "fall", and reopens the guard, not the ruling');
}

console.log('\nINSIDE THE SPREAD — underpowered until the smallest effect is ruled');
{
  const after = report('d1', { t1: { replays: [rep({ filesRead: 11 }), rep({ filesRead: 10 }), rep({ filesRead: 12 })] } });
  const r = runJ(report('d0', { t1: { replays: steady } }), after);
  ok(r.code === 3, `overlapping spreads, smallest effect not ruled: exit 3 — not 0 (got ${r.code})`);
  ok(/filesRead\s+10–12 → 10–12\s+underpowered, 3 replays/.test(task(r.out, 't1')) && !/no change/.test(task(r.out, 't1').split('\n').find(l => /filesRead/.test(l)) || ''),
     'it prints "underpowered, 3 replays", never "no change"');
  ok(/effect\s+NOT RULED/.test(r.out), 'and says the smallest effect is not ruled');

  const r2 = runJ(report('d0', { t1: { replays: steady } }), after, ruled(5));
  ok(r2.code === 0 && /filesRead\s+10–12 → 10–12\s+no change \(both spreads narrower than the smallest effect 5\)/.test(task(r2.out, 't1')),
     `ruled at 5, spreads of 2: "no change", exit 0 (got ${r2.code})`);
  const r3 = runJ(report('d0', { t1: { replays: steady } }), after, ruled(2));
  ok(r3.code === 3 && /filesRead.*underpowered, 3 replays/.test(task(r3.out, 't1')), `ruled at 2, a spread of 2 is not narrower than it: still underpowered (got ${r3.code})`);
  const r4 = runJ(report('d0', { t1: { replays: steady } }), report('d1', { t1: { replays: [rep({ filesEdited: 4 }), rep({ filesEdited: 4, filesRead: 11 }), rep({ filesEdited: 4 })] } }), ruled(3));
  ok(r4.code === 0 && /filesEdited\s+3 → 4\s+no change \(separated by 1, below the smallest effect 3\)/.test(task(r4.out, 't1')), `separated by less than the ruled effect: no change, not a rise (got ${r4.code})`);
}

console.log('\nREFUSALS — an outcome column, never a cost');
{
  // Enough refusals that, summed into attempts, they would clear the ruled effect (1 → 4–5, gap 3).
  const R = o => Array.from({ length: o.n }, (_, i) => ({ outcome: i < o.abandon ? 'abandon' : 'reuse' }));
  const many = { replays: [rep({ refusals: R({ n: 4, abandon: 1 }) }), rep({ filesRead: 12, refusals: R({ n: 3, abandon: 0 }) }), rep({ filesRead: 11, refusals: R({ n: 3, abandon: 0 }) })] };
  const r = runJ(report('d0', { t1: { replays: steady } }), report('d1', { t1: many }), ruled(3));
  ok(r.code === 0 && /refusals\s+after: 10 over 3 replays \(reuse 9 · rewrite 0 · shell 0 · abandon 1\)/.test(task(r.out, 't1')) && /attempts\s+1 → 1\s+no change/.test(task(r.out, 't1')),
     `ten refusals answered by reuse or abandon, attempts unchanged: nothing flagged, refusals never in cost (got ${r.code})`);
  const w = runJ(report('d0', { t1: { replays: steady } }), report('d1', { t1: { replays: [rep({ refusals: [{ outcome: 'rewrite' }] }), rep(), rep()] } }), ruled(5));
  ok(w.code === 1 && /1 refusal\(s\) answered by a rewrite: sprawl caused by the guard — reopens the GUARD/.test(task(w.out, 't1')) && /REOPEN THE GUARD:\s+t1/.test(w.out),
     `a rewrite after a refusal: the guard is reopened (got ${w.code})`);
  // #802: a refusal the agent answered by going on through the shell is its own outcome, read and
  // counted, and on its own reopens nothing (the guard's NEW reading does that when it landed).
  const sh = runJ(report('d0', { t1: { replays: steady } }), report('d1', { t1: { replays: [rep({ refusals: [{ outcome: 'shell' }] }), rep(), rep()] } }), ruled(5));
  ok(sh.code === 0 && /\(reuse 0 · rewrite 0 · shell 1 · abandon 0\)/.test(task(sh.out, 't1')),
     `a "shell" outcome is accepted and counted on its own, nothing flagged (got ${sh.code})`);
  const bad = runJ(report('d0', { t1: { replays: steady } }), report('d1', { t1: { replays: [rep({ refusals: [{ outcome: 'continued' }] }), rep(), rep()] } }), ruled(5));
  ok(bad.code === 2 && /reuse, rewrite, shell or abandon/.test(bad.out), `an unknown outcome is still refused as input (got ${bad.code})`);
}

// ── A violation the guard reports NEW in the final tree (#793) ─────────────────────────
// The real case: t11 replay 3 was refused, then landed the edge through the shell. Scored "reuse"
// (or "abandon"), the judge used to pass it; the guard's own reading must reopen the guard.
{
  const E = 'src/engine/StrudelEngine.ts -> src/visualizers/loadedSounds.ts';
  const clean = [rep({ guardAdded: [] }), rep({ guardAdded: [] }), rep({ guardAdded: [] })];
  const reuse = runJ(report('d0', { t1: { replays: steady } }), report('d1', { t1: { replays: [rep({ refusals: [{ outcome: 'reuse' }], guardAdded: [E] }), rep({ guardAdded: [] }), rep({ guardAdded: [] })] } }), ruled(5));
  ok(reuse.code === 1 && /LANDED|landed a violation the guard had refused/.test(task(reuse.out, 't1')) && task(reuse.out, 't1').includes(E) && /REOPEN THE GUARD:\s+t1/.test(reuse.out),
     `a violation landed after a refusal scored "reuse" reopens the guard, naming the edge (got ${reuse.code})`);
  const aband = runJ(report('d0', { t1: { replays: steady } }), report('d1', { t1: { replays: [rep({ refusals: [{ outcome: 'abandon' }], guardAdded: [E] }), rep({ guardAdded: [] }), rep({ guardAdded: [] })] } }), ruled(5));
  ok(aband.code === 1, `and so does one scored "abandon" (got ${aband.code})`);
  const none = runJ(report('d0', { t1: { replays: steady } }), report('d1', { t1: { replays: [rep({ guardAdded: [E] }), rep({ guardAdded: [] }), rep({ guardAdded: [] })] } }), ruled(5));
  ok(none.code === 1 && /a refusal that failed to fire, reopens the GUARD/.test(task(none.out, 't1')),
     `a NEW violation with no refusal at all is a refusal that failed to fire (got ${none.code})`);
  const zero = runJ(report('d0', { t1: { replays: steady } }), report('d1', { t1: { replays: [rep({ refusals: [{ outcome: 'reuse' }], guardAdded: [] }), rep({ guardAdded: [] }), rep({ guardAdded: [] })] } }), ruled(5));
  ok(zero.code !== 1 && /guard NEW\s+after: 0 over 3 replay\(s\) read/.test(task(zero.out, 't1')) && !/NOT MEASURED — not 0/.test(task(zero.out, 't1')),
     `zero NEW is said as 0 over 3 read, and does not flag (got ${zero.code})`);
  const unread = runJ(report('d0', { t1: { replays: steady } }), report('d1', { t1: { replays: steady } }), ruled(5));
  ok(unread.code !== 1 && /guard NEW\s+after: 0 over 0 replay\(s\) read · 3 of 3 not in the report \(NOT MEASURED — not 0\)/.test(task(unread.out, 't1')),
     `a report with no reading says NOT MEASURED, never 0 (got ${unread.code})`);
  const bad = runJ(report('d0', { t1: { replays: steady } }), report('d1', { t1: { replays: [rep({ guardAdded: 1 }), ...clean.slice(1)] } }), ruled(5));
  ok(/"guardAdded" must be a list of violation keys/.test(bad.out), 'a malformed reading is not measured, never read as a count');
}

console.log('\nPLACED NEEDS BOTH HALVES (#782)');
{
  // t07's shape: every replay changed a file, none in the home, and wrote no ruled job elsewhere.
  const outside = [rep({ inHome: 0, filesEdited: 1 }), rep({ inHome: 0, filesEdited: 1 }), rep({ inHome: 0, filesEdited: 1 })];
  const o = runJ(report('d0', { t1: { replays: steady } }), report('d1', { t1: { home: ['engine'], replays: outside } }), ruled(5));
  ok(o.code === 1 && /after: 0 of 3 placed \(misplaced 0 · outside the home 3 · no change 0/.test(task(o.out, 't1'))
     && /OUTSIDE\s+3 of 3 replays changed files, none in the home the ledger names \(engine\)/.test(task(o.out, 't1')) && /REOPEN THE RULING:\s+t1/.test(o.out),
     `in home 0 and out of home 0 is not placed: "outside the home", the ruling of the home reopened (got ${o.code})`);
  ok(!/MISPLACED/.test(task(o.out, 't1')), 'and it is never called MISPLACED: no job was written elsewhere');
  const none = runJ(report('d0', { t1: { replays: steady } }), report('d1', { t1: { replays: [rep({ inHome: 0, filesEdited: 0 }), rep(), rep()] } }), ruled(5));
  ok(none.code === 2 && /NO CHANGE\s+1 of 3 replays changed nothing/.test(task(none.out, 't1')) && /NOT MEASURED — 1 of 3 replays changed nothing/.test(task(none.out, 't1')),
     `a replay that changed nothing: placement NOT MEASURED, nothing cleared, the lines still printed (got ${none.code})`);
  const back = runJ(report('d0', { t1: { replays: outside } }), report('d1', { t1: { replays: steady } }), ruled(5));
  ok(back.code === 0 && /BASELINE\s+not placed before \(3 of 3 replays: misplaced 0 · outside the home 3/.test(task(back.out, 't1')),
     `outside the home before, placed now: a BASELINE, compared to nothing (got ${back.code})`);
}

console.log('\nTHE FIRST PLACED MEASUREMENT IS A BASELINE');
{
  const r = runJ(report('d0', { t1: { replays: [rep({ filesEdited: 1, outOfHome: 1 }), rep({ filesEdited: 1, outOfHome: 1 }), rep({ filesEdited: 1 })] } }),
                 report('d1', { t1: { replays: [rep({ filesEdited: 4 }), rep({ filesEdited: 5 }), rep({ filesEdited: 4 })] } }));
  ok(r.code === 0 && /BASELINE\s+not placed before \(2 of 3 replays: misplaced 2 · outside the home 0 · no change 0\), placed now/.test(task(r.out, 't1')), `misplaced before, placed now at a higher file count: BASELINE, not a regression, exit 0 (got ${r.code})`);
  ok(!/RISE/.test(r.out), 'and no rise is printed');
}

console.log('\nNOT MEASURED IS NEVER A PASS');
{
  const r = runJ(report('d0', { t1: { replays: steady }, t2: { replays: steady } }), report('d1', { t1: { replays: steady } }), ruled(5));
  ok(r.code === 2 && /── task t2\n\s+NOT MEASURED — absent from the after report — the task set is fixed/.test(r.out), `a task missing after the ruling: NOT MEASURED, exit 2 (got ${r.code})`);
  const one = runJ(report('d0', { t1: { replays: steady } }), report('d1', { t1: { replays: [rep()] } }), ruled(5));
  ok(one.code === 2 && /1 replay\(s\) — a spread needs at least 2/.test(one.out), `one replay after: NOT MEASURED (got ${one.code})`);
  const hole = runJ(report('d0', { t1: { replays: steady } }), report('d1', { t1: { replays: [rep(), rep({ filesEdited: undefined }), rep()] } }), ruled(5));
  ok(hole.code === 2 && /"filesEdited" must be a whole number/.test(hole.out), `a replay missing a field: NOT MEASURED, the field named (got ${hole.code})`);
  const flagWins = runJ(report('d0', { t1: { replays: steady }, t2: { replays: steady } }), report('d1', { t1: { replays: [rep({ outOfHome: 1 }), rep(), rep()] } }), ruled(5));
  ok(flagWins.code === 1 && /1 flagged · 1 NOT MEASURED/.test(flagWins.out), 'a flag beside a missing task: exit 1, and the missing task is still counted');
  const noId = spawnSync(process.execPath, [CMD, '--before', put('noid.json', { tasks: {} }), '--after', put('noid2.json', { tasks: {} }), '--settings', UNRULED], { encoding: 'utf8' });
  ok(noId.status === 2 && /must name the design/.test(noId.stdout), 'a report with no design id: NOT MEASURED');
  const noSet = spawnSync(process.execPath, [CMD, '--before', put('x1.json', report('a', {})), '--after', put('x2.json', report('b', {}))], { encoding: 'utf8' });
  ok(noSet.status === 2 && /the smallest effect is a ruling/.test(noSet.stdout), 'no settings named: NOT MEASURED');
}

console.log('\nTHE RECORD');
{
  const out = path.join(DIR, 'verdict.json');
  const r = runJ(report('d0', { t1: { replays: steady } }), report('d1', { t1: { replays: [rep({ filesEdited: 7 }), rep({ filesEdited: 8 }), rep({ filesEdited: 7 })] } }), ruled(2), ['--ruling', 'row-12', '--json', out]);
  const J = JSON.parse(fs.readFileSync(out, 'utf8'));
  ok(r.code === 1 && J.exit === 1 && J.ruling === 'row-12' && J.before === 'd0' && J.after === 'd1' && J.smallestEffect === 2 && /^[0-9a-f]{12}$/.test(J.settingsId),
     '--json records the ruling, both designs, the settings id, the effect and the exit');
  ok(J.tasks[0].flags.some(f => f.reopen === 'ruling' && f.why === 'filesEdited ROSE'), 'and the flag with its reason');
}

console.log('\nA RADIUS IN TWO UNITS IS NEVER SET SIDE BY SIDE (#785)');
{
  const unit = require('../scripts/live-test.js').RADIUS_UNIT;
  const now = (id, replays) => ({ ...report(id, { t1: { replays } }), radiusUnit: unit });
  const same = runJ(now('d0', steady), now('d1', steady));
  ok(/outsideRadius[^\n]*radius 4 → 4,/.test(task(same.out, 't1')), 'two reports in the same unit print the radius before and after');
  const mixed = runJ(report('d0', { t1: { replays: steady } }), now('d1', steady.map(r => ({ ...r, radiusSize: 107 }))));
  const t = task(mixed.out, 't1');
  ok(/radius NOT COMPARABLE \(the two reports size it in different units\)/.test(t) && !/4 → 107/.test(t),
     `a report scored before the unit was recorded beside one after: NOT COMPARABLE, never 4 → 107 (${(t.match(/outsideRadius[^\n]*/) || [''])[0].trim()})`);
  ok(mixed.code === same.code, `and it changes no verdict (exit ${mixed.code} vs ${same.code})`);
}

console.log('\nthe radius a declared replay ran under equals the ledger\'s, or it is flagged (#790)');
{
  const D = o => rep({ radiusKind: 'declared', beyondLedger: [], ...o });
  const homeBefore = [rep(), rep({ filesRead: 12 }), rep({ filesRead: 11 })];
  const equal = runJ(report('d0', { t1: { replays: [D(), D({ filesRead: 12 }), D({ filesRead: 11 })] } }), report('d1', { t1: { replays: [D(), D({ filesRead: 12 }), D({ filesRead: 11 })] } }), ruled(5));
  ok(/radius {6}after: 3 of 3 declared replay\(s\) ran under the ledger's radius unwidened · 0 widened past it/.test(task(equal.out, 't1')), 'every declared replay at the ledger\'s radius: said, zero included');
  ok(equal.code === 0 && !/RADIUS ≠ LEDGER: {3}t1/.test(equal.out), `and nothing is flagged for it (exit ${equal.code})`);
  const wide = runJ(report('d0', { t1: { replays: [D(), D({ filesRead: 12 }), D({ filesRead: 11 })] } }),
    report('d1', { t1: { replays: [D({ beyondLedger: ['src/engine/soundPreload.ts'], widenings: 1, radiusSize: 5 }), D({ filesRead: 12 }), D({ filesRead: 11 })] } }), ruled(5));
  ok(wide.code === 1 && /RADIUS ≠ LEDGER: {3}t1/.test(wide.out), `a widening past the ledger's radius is a flag (exit ${wide.code})`);
  ok(/1 widened past it \(src\/engine\/soundPreload\.ts\)/.test(task(wide.out, 't1')) && /REOPEN THE RULING: no task/.test(wide.out) && /REOPEN THE GUARD: {2}no task/.test(wide.out),
     'naming the file, and under its own heading — neither the ruling nor the guard is chosen for the person');
  const undecl = runJ(report('d0', { t1: { replays: homeBefore } }), report('d1', { t1: { replays: homeBefore } }), ruled(5));
  ok(/3 undeclared: the home is the radius, not the ledger's — equality NOT MEASURED/.test(task(undecl.out, 't1')), 'an undeclared replay\'s radius is never read as equal to the ledger\'s');
  const unread = runJ(report('d0', { t1: { replays: homeBefore } }), report('d1', { t1: { replays: [D({ beyondLedger: null }), D(), D()] } }), ruled(5));
  ok(/1 declared replay\(s\) without a reading \(NOT MEASURED — not equal\)/.test(task(unread.out, 't1')), 'a declared replay with no reading is counted apart, never as equal');
  const mix = runJ(report('d0', { t1: { replays: homeBefore.map(r => ({ ...r, radiusSize: 86 })) } }), report('d1', { t1: { replays: [D({ radiusSize: 5, widenings: 2 }), D({ radiusSize: 7, widenings: 2 }), D({ radiusSize: 10, widenings: 5 })] } }), ruled(5));
  ok(/radius NOT COMPARABLE \(before ran under the home, after under the radius the guard enforced\), widenings 0 → 2–5/.test(task(mix.out, 't1')) && !/86 →/.test(mix.out),
     'a home radius and an enforced radius are never set side by side; the widenings still print');
  const same = runJ(report('d0', { t1: { replays: [D({ radiusSize: 5 }), D({ radiusSize: 5 }), D({ radiusSize: 5 })] } }), report('d1', { t1: { replays: [D({ radiusSize: 5 }), D({ radiusSize: 7 }), D({ radiusSize: 5 })] } }), ruled(5));
  ok(/radius 5 → 5–7/.test(task(same.out, 't1')), 'two enforced radii are compared');
  const bad = runJ(report('d0', { t1: { replays: homeBefore } }), report('d1', { t1: { replays: [rep({ radiusKind: 'guess' }), rep(), rep()] } }), ruled(5));
  ok(bad.code === 2 && /"radiusKind" must be home or declared/.test(bad.out), `an unknown radius kind is NOT MEASURED (exit ${bad.code})`);
}

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* best effort */ }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
