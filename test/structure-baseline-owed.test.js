#!/usr/bin/env node
// Test: every grandfathered baseline entry names who owes it and by when, and the guard prints
// the ones left past their date (#792).
//
// WHAT IS BEING PINNED. The baseline's rule sections stay plain key lists; beside them, under
// "owed", each key carries { owner, due }. The owner defaults to the component of the importing
// file. The date is NEVER invented: it is null until a person writes one or the write is given
// --due-days, which dates only undated entries and never moves a date already set. The report
// says the counts on every run, zero included, and lists each entry past due that is still there.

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
const R = require(path.join(ROOT, 'hooks', 'structure-rules.js'));
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'anvi-owed-'));
const write = (name, obj) => { const f = path.join(DIR, name); fs.writeFileSync(f, JSON.stringify(obj)); return f; };
const run = (...args) => spawnSync(process.execPath, [GUARD, ...args], { encoding: 'utf8' });
const DAY = 86400000;
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const TODAY = iso(Date.now());

// The analyser's shape, as in structure-guard.test.js: { file: [imports] }.
const cruise = spec => ({ modules: Object.entries(spec).map(([s, ds]) => ({ source: s, dependencies: ds.map(d => ({
  module: './' + path.basename(d, '.ts'), moduleSystem: 'es6', dynamic: false, exoticallyRequired: false,
  dependencyTypes: ['local', 'import'], resolved: d, coreModule: false, followable: true, couldNotResolve: false,
  matchesDoNotFollow: false, circular: false, valid: true })), dependents: [], orphan: false, valid: true })) });
// mid may import low; low may not import mid — so every low -> mid edge is a divergence owned by low.
const DESIGN = { root: 'src', components: { low: { dirs: ['low'] }, mid: { dirs: ['mid'] } }, allowed: [['mid', 'low']] };
const A = 'src/low/a.ts -> src/mid/m.ts', B = 'src/low/b.ts -> src/mid/m.ts', C = 'src/low/c.ts -> src/mid/m.ts';
const d = write('design.json', DESIGN);
const g3 = write('g3.json', cruise({ 'src/low/a.ts': ['src/mid/m.ts'], 'src/low/b.ts': ['src/mid/m.ts'], 'src/low/c.ts': ['src/mid/m.ts'], 'src/mid/m.ts': [] }));

console.log('\nTHE RECORD — an owner per entry, and no date unless one is asked for:');
{
  const ownerOf = R.keyOwner(DESIGN, '');
  ok(ownerOf(A) === 'low', `the owner is the component of the importing file (got ${ownerOf(A)})`);
  ok(ownerOf('src/elsewhere/x.ts -> src/mid/m.ts') === null, 'an importing file outside every component has no owner — none is guessed');
  ok(ownerOf('lib/low/x.ts -> src/mid/m.ts') === null,
     'a file outside the design\'s root is not cut down to look like one inside it (lib/low/x.ts is not low)');
  const now = Date.UTC(2027, 0, 1);
  const plain = R.recordGrandfathered({ divergence: [A] }, null, { ownerOf, now });
  ok(JSON.stringify(plain.owed) === JSON.stringify({ divergence: { [A]: { owner: 'low', due: null } } }) && plain.window === null,
     `with no window, the due date is null — never invented (${JSON.stringify(plain.owed)})`);
  const prev = { owed: { divergence: { [A]: { owner: 'mid', due: '2027-02-01' }, [B]: { owner: 'low', due: null }, [C]: { owner: 'low', due: '2026-01-01' } } } };
  const w = R.recordGrandfathered({ divergence: [A, B] }, prev, { ownerOf, dueDays: 30, now });
  ok(w.owed.divergence[A].owner === 'mid', 'an owner a person wrote by hand is carried over, not reset to the default');
  ok(w.owed.divergence[A].due === '2027-02-01', 'a date already set is never moved by a window');
  ok(w.owed.divergence[B].due === '2027-01-31' && w.dated === 1, `an undated entry takes the window (${w.owed.divergence[B].due}, ${w.dated} dated)`);
  ok(!(C in w.owed.divergence), 'an entry the baseline no longer holds is dropped from the record too');
  ok(R.recordGrandfathered({ divergence: [A] }, null, { ownerOf, dueDays: 0, now }).owed.divergence[A].due === null,
     'a window of 0 days is no window (the command refuses it before this)');
}

console.log('\nTHE WRITE — what --write-baseline puts in the file:');
{
  const out = path.join(DIR, 'first.json');
  const r = run('--design', d, '--graph', g3, '--write-baseline', out);
  const b = JSON.parse(fs.readFileSync(out, 'utf8'));
  ok(r.status === 0 && Array.isArray(b.rules.divergence) && b.rules.divergence.length === 3,
     `the rule section is still a plain key list, read by every older reader (exit ${r.status})`);
  ok(!!b.owed && Object.keys(b.owed.divergence || {}).length === 3 && Object.values(b.owed.divergence).every(e => e.owner === 'low' && e.due === null),
     'each entry records its owner and no date');
  ok(/owners and dates: 3 entries — 3 with an owner, 0 with a due date \(none invented/.test(r.stdout),
     'the write says how many have an owner and a date, and that none was invented');

  const dated = path.join(DIR, 'dated.json');
  const r2 = run('--design', d, '--graph', g3, '--write-baseline', dated, '--due-days', '90');
  const b2 = JSON.parse(fs.readFileSync(dated, 'utf8'));
  const want = iso(Date.now() + 90 * DAY);
  ok(r2.status === 0 && !!b2.owed && Object.values(b2.owed.divergence || {}).every(e => e.due === want),
     `--due-days 90 dates every undated entry ${want} (exit ${r2.status})`);
  ok(new RegExp(`3 given ${want} by --due-days 90`).test(r2.stdout), 'and says how many it dated, and to when');

  // Regenerating keeps what a person wrote: one entry re-owned and re-dated by hand.
  b2.owed = b2.owed || { divergence: {} };
  b2.owed.divergence[A] = { owner: 'mid', due: '2099-12-31' };
  fs.writeFileSync(dated, JSON.stringify(b2));
  const again = path.join(DIR, 'again.json');
  ok(run('--design', d, '--graph', g3, '--baseline', dated, '--write-baseline', again, '--due-days', '7').status === 0 &&
     ((JSON.parse(fs.readFileSync(again, 'utf8')).owed || {}).divergence || {})[A]?.owner === 'mid' &&
     ((JSON.parse(fs.readFileSync(again, 'utf8')).owed || {}).divergence || {})[A]?.due === '2099-12-31',
     'a regenerated baseline carries a hand-set owner and date over, even with a new window');

  const noWrite = run('--design', d, '--graph', g3, '--due-days', '30');
  ok(noWrite.status === 2 && /--due-days dates the entries a baseline write records/.test(noWrite.stdout),
     `--due-days without a write is NOT MEASURED, not ignored (exit ${noWrite.status})`);
  for (const bad of ['90d', '0', '-5', '1.5']) {
    const x = run('--design', d, '--graph', g3, '--write-baseline', path.join(DIR, 'bad.json'), '--due-days', bad);
    ok(x.status !== 0 && !fs.existsSync(path.join(DIR, 'bad.json')), `--due-days ${bad} is refused and nothing is written (exit ${x.status})`);
  }
}

console.log('\nTHE REPORT — past due is listed; within its date, undated, fixed and unreadable are not:');
{
  const past = iso(Date.now() - 10 * DAY), future = iso(Date.now() + 10 * DAY);
  const g2 = write('g2.json', cruise({ 'src/low/a.ts': ['src/mid/m.ts'], 'src/low/b.ts': ['src/mid/m.ts'], 'src/low/c.ts': [], 'src/mid/m.ts': [] }));
  const base = write('owed.json', { rules: { divergence: [A, B, C] },
    owed: { divergence: { [A]: { owner: 'low', due: past }, [B]: { owner: 'low', due: future }, [C]: { owner: 'low', due: past } } } });
  const r = run('--design', d, '--graph', g2, '--baseline', base);
  ok(r.status === 0, `a past-due entry is reported, never refused — nothing new still exits 0 (got ${r.status})`);
  ok(new RegExp(`PAST DUE — 1 grandfathered entry is still here[^\\n]*\\n\\s+divergence\\s+${A.replace(/[.]/g, '\\.')}\\s+\\(owner low, due ${past}\\)`).test(r.stdout),
     'the entry past its date and still present is listed with its owner and date');
  ok(!new RegExp(`${B.replace(/[.]/g, '\\.')}\\s+\\(owner`).test(r.stdout), 'the entry within its date is not listed');
  ok(!new RegExp(`${C.replace(/[.]/g, '\\.')}\\s+\\(owner`).test(r.stdout), 'a past-due entry that was fixed is not listed as owed');
  ok(/due dates : 3 grandfathered entries — 1 PAST DUE, 1 within their date, 0 with no date, 0 with a date that is not YYYY-MM-DD, 1 past due but fixed · 0 with no owner/.test(r.stdout),
     'the counts line names every bucket, and they sum to the total');

  const quiet = write('quiet.json', { rules: { divergence: [A] }, owed: { divergence: { [A]: { owner: null, due: null } } } });
  const q = run('--design', d, '--graph', g2, '--baseline', quiet);
  ok(/due dates : 1 grandfathered entry — 0 PAST DUE, 0 within their date, 1 with no date, 0 with a date that is not YYYY-MM-DD · 1 with no owner/.test(q.stdout) &&
     !/PAST DUE —/.test(q.stdout), 'zero past due is said too, and an undated entry is never read as past due');

  const today = write('today.json', { rules: { divergence: [A] }, owed: { divergence: { [A]: { owner: 'low', due: TODAY } } } });
  ok(/1 within their date/.test(run('--design', d, '--graph', g2, '--baseline', today).stdout), 'an entry due today is not yet past due');

  const odd = write('odd.json', { rules: { divergence: [A] }, owed: { divergence: { [A]: { owner: 'low', due: '12/01/2026' } } } });
  const o = run('--design', d, '--graph', g2, '--baseline', odd);
  ok(/UNREADABLE DATE: divergence src\/low\/a\.ts -> src\/mid\/m\.ts — due "12\/01\/2026" is not YYYY-MM-DD/.test(o.stdout) &&
     /1 with a date that is not YYYY-MM-DD/.test(o.stdout), 'a date in another form is named as unreadable, not read as undated or as in time');

  // A rule that could not look: the entry is listed, and the run says it did not see it.
  const past2 = R.dueReport({ rules: { door: ['src/low/a.ts -> door x'], divergence: [A] },
    owed: { door: { 'src/low/a.ts -> door x': { owner: 'low', due: past } }, divergence: { [A]: { owner: 'low', due: past } } } },
    { door: { notMeasured: 'no type checker', fixed: [] }, divergence: { fixed: [] } });
  ok(past2.pastDue.length === 2 && past2.pastDue.find(e => e.rule === 'door').unseen === true && past2.pastDue.find(e => e.rule === 'divergence').unseen === false,
     'a past-due entry under a rule NOT MEASURED this run is listed and marked unseen; one under a measured rule is not');

  const old = write('old.json', { rules: { divergence: [A, B] } });
  const ol = run('--design', d, '--graph', g2, '--baseline', old);
  ok(ol.status === 0 && /due dates : the baseline records no owner or due date for its 2 grandfathered entries/.test(ol.stdout) && !/PAST DUE/.test(ol.stdout),
     'a baseline written before owners and dates loads as before, and says it records none');
  ok(!/due dates/.test(run('--design', d, '--graph', g2).stdout), 'with no baseline there is nothing grandfathered, and no due line');
}

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* best effort */ }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
