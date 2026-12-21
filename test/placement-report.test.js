#!/usr/bin/env node
// Test: how far edits departed from plans — `ownership-index.js --placement [--since]` (#650).
//
// The report reads two things the guard and the plan check leave in the state dir: the plans in
// force (placement-plans/<session>.json, written by `--plan`) and the guard's placement log
// (fired / seen / wrong rows, written by the edit hook and `hot-paths.js wrong-fire`). The log the
// REAL hook writes is read end to end in test/placement-notice.test.js; here the rows are built by
// hand, so every population and window edge is pinned: another package's rows, rows outside the
// window, a second sighting of the same export, an unreadable line, a record that predates the
// verdict counts, and the all-zero state, which must print zeros and no share.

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
const H = require(path.join(ROOT, 'hooks', 'structure-guard-hook.js'));
const TOOL = path.join(ROOT, 'scripts', 'ownership-index.js');

const DIR = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'anvi-placement-report-')));
const PKG = path.join(DIR, 'pkg'); const OTHER = path.join(DIR, 'other');
fs.mkdirSync(PKG); fs.mkdirSync(OTHER);
fs.symlinkSync(PKG, path.join(DIR, 'pkg-link'));
const STATE = path.join(DIR, 'state');
const run = (...args) => { const r = spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', timeout: 30000, env: { ...process.env, HOME: path.join(DIR, 'home') } }); return { exit: r.status, out: r.stdout + r.stderr }; };

const rec = (session, extra) => ({ version: 1, session, plan: path.join(DIR, 'PLAN.md'), package: PKG, checkedAt: '2026-12-20T10:00:00.000Z', status: 'CONFIRMED', ...extra });
const row = (kind, extra) => ({ ts: '2026-12-20T11:00:00.000Z', kind, package: PKG, file: 'src/a.ts', plan: path.join(DIR, 'PLAN.md'), ...extra });

console.log('\nTHE SUMMARY — pure:');
{
  const real = p => { try { return fs.realpathSync(p); } catch { return p; } };
  const records = [
    rec('s1', { verdicts: { rows: 4, new: 2, newWithReason: 1 } }),
    rec('s2', { checkedAt: '2026-12-01T00:00:00.000Z', status: 'REFUSED', verdicts: { rows: 2, new: 1, newWithReason: 0 } }),
    rec('s3', {}), // recorded before verdicts were kept
    rec('s9', { package: OTHER, verdicts: { rows: 1, new: 1, newWithReason: 0 } }),
  ];
  const rows = [
    row('seen', { session: 's1', name: 'f', placed: false }),
    row('seen', { session: 's1', name: 'f', placed: true, ts: '2026-12-20T12:00:00.000Z' }), // a later sighting: not the first
    row('seen', { session: 's1', name: 'g', placed: true }),
    row('seen', { session: 's1', name: 'g', placed: true, file: 'src/b.ts' }),              // same name, another file: its own export
    row('fired', { session: 's1', name: 'f' }),
    row('fired', { session: 's1', name: null, file: 'src/new.ts' }),
    row('seen', { session: 's2', name: 'h', placed: false, ts: '2026-12-01T01:00:00.000Z' }),
    row('fired', { session: 's2', name: 'h', ts: '2026-12-01T01:00:00.000Z' }),
    row('wrong', { name: 'f', package: path.join(DIR, 'pkg-link'), reason: 'x' }),         // the package by another path
    row('seen', { session: 's9', name: 'q', placed: false, package: OTHER }),
    row('fired', { session: 's9', name: 'q', package: OTHER }),
  ];
  const all = PP.placementSummary({ records, rows, pkg: real(PKG), since: null, real });
  ok(all.records === 3 && all.sessions.map(s => s.session).join() === 's1,s2,s3', `population: this package's 3 plan checks, 3 sessions; another package's are out (${all.sessions.map(s => s.session).join()})`);
  ok(all.seen === 4 && all.placed === 2, `new exports: the FIRST sighting per session, file and name — f unplaced (a later placed row ignored), g twice in two files, h (${all.placed} of ${all.seen})`);
  ok(all.fired === 3 && all.firedFiles === 1 && all.wrong === 1, `notices 3 (one for a new file), wrong 1 — a wrong row written by another path to the package still counts (${all.fired}/${all.firedFiles}/${all.wrong})`);
  const s3 = all.sessions.find(s => s.session === 's3');
  ok(s3 && s3.fired === 0 && s3.seen === 0, 'a session with a plan and no edits is listed with zero, not dropped');
  ok(all.verdicts.counted === 2 && all.verdicts.uncounted === 1 && all.verdicts.new === 3 && all.verdicts.newWithReason === 1 && all.verdicts.rows === 6,
    `"new" verdicts: 1 of 3 with a reason over 2 counted checks; the record without counts is named, not read as zero (${JSON.stringify(all.verdicts)})`);
  ok(all.statuses.CONFIRMED === 2 && all.statuses.REFUSED === 1, 'statuses are counted per check');
  const win = PP.placementSummary({ records, rows, pkg: real(PKG), since: '2026-12-15T00:00:00.000Z', real });
  ok(win.records === 2 && win.seen === 3 && win.fired === 2 && !win.sessions.some(s => s.session === 's2'), `--since keeps a check by checkedAt and a row by ts: s2 (12-01) is out (${win.records} checks, ${win.seen} seen, ${win.fired} fired)`);
  const empty = PP.placementSummary({ records: [], rows: [], pkg: real(PKG), since: null, real });
  ok(empty.records === 0 && empty.seen === 0 && empty.fired === 0 && empty.sessions.length === 0 && empty.verdicts.new === 0, 'nothing recorded: every count is zero');
  ok(JSON.stringify(PP.verdictCounts({ rows: [{ verdict: 'new', reason: 'r' }, { verdict: 'NEW', reason: '  ' }, { verdict: 'extend', reason: 'r' }] })) === '{"rows":3,"new":2,"newWithReason":1}'
    && JSON.stringify(PP.verdictCounts({ rows: [] })) === '{"rows":0,"new":0,"newWithReason":0}', 'verdictCounts: "new" in any case; a blank reason is no reason');
}

console.log('\nTHE REPORT — the shipped command:');
{
  const zero = run('--placement', '--package', PKG, '--state-dir', STATE);
  ok(zero.exit === 0 && /population  0 plan checks recorded for this package in the window \(none\), 0 distinct plans, 0 sessions/.test(zero.out)
    && /placed by the plan when first written: 0 of 0 \(no share: nothing to count\) · not placed: 0/.test(zero.out)
    && /with a reason: 0 of 0 \(no share: nothing to count\)/.test(zero.out) && /total: 0 notices · 0 recorded as wrong/.test(zero.out) && /window      all time \(no --since\)/.test(zero.out),
    `an empty state dir prints the population, the window and zeros, no share (exit ${zero.exit})`);
  fs.mkdirSync(path.join(STATE, PP.PLAN_DIR), { recursive: true });
  fs.writeFileSync(path.join(STATE, PP.PLAN_DIR, 's1.json'), JSON.stringify(rec('s1', { verdicts: { rows: 3, new: 1, newWithReason: 1 } })));
  fs.writeFileSync(path.join(STATE, PP.PLAN_DIR, 'broken.json'), '{ not json');
  fs.writeFileSync(path.join(STATE, H.PLACEMENT_LOG), [row('seen', { session: 's1', name: 'f', placed: false }), row('seen', { session: 's1', name: 'g', placed: true }), row('fired', { session: 's1', name: 'f' })].map(r => JSON.stringify(r)).join('\n') + '\nnot json\n');
  const r = run('--placement', '--package', path.join(DIR, 'pkg-link'), '--state-dir', STATE, '--json', path.join(DIR, 'out.json'));
  ok(r.exit === 0 && /2 plan-in-force records .* \(1 unreadable, not counted\) · 4 log rows .* \(1 unreadable, not counted\)/.test(r.out),
    `unreadable records and log lines are counted and said, never dropped in silence (exit ${r.exit})`);
  ok(/s1: 1 notice · new exports placed by the plan: 1 of 2 \(50%\) · plan /.test(r.out) && /placed by the plan when first written: 1 of 2 \(50%\) · not placed: 1/.test(r.out) && /with a reason: 1 of 1 \(100%\) · over 3 rows in 1 plan check/.test(r.out),
    'per session, the planned share and the reason share print with their denominators; the package is matched through a symlink');
  const j = JSON.parse(fs.readFileSync(path.join(DIR, 'out.json'), 'utf8'));
  ok(j.placement && j.placement.seen === 2 && j.placement.placed === 1 && j.placement.badRows === 1 && j.placement.package === fs.realpathSync(PKG), '--json writes the same counts');
  const w = run('--placement', '--package', PKG, '--state-dir', STATE, '--since', '2026-12-21');
  ok(w.exit === 0 && /window      from 2026-12-21T00:00:00\.000Z/.test(w.out) && /0 plan checks recorded/.test(w.out) && /0 of 0/.test(w.out), '--since after every row: the window is printed and every count is zero');
  const bad = run('--placement', '--package', PKG, '--since', 'yesterday-ish');
  ok(bad.exit === 2 && /NOT MEASURED — --since "yesterday-ish" is not a time/.test(bad.out), `an unreadable --since is NOT MEASURED (exit ${bad.exit})`);
  const lone = run('--since', '2026-12-01', '--package', PKG);
  ok(lone.exit === 2 && /--since goes with --placement/.test(lone.out), '--since without --placement is refused');
  const nopkg = run('--placement');
  ok(nopkg.exit === 2 && /usage: --placement --package/.test(nopkg.out), '--placement without --package is refused');
  fs.chmodSync(path.join(STATE, H.PLACEMENT_LOG), 0o000);
  const blind = run('--placement', '--package', PKG, '--state-dir', STATE);
  fs.chmodSync(path.join(STATE, H.PLACEMENT_LOG), 0o644);
  ok(process.getuid && process.getuid() === 0 ? true : (blind.exit === 2 && /NOT MEASURED — cannot read .*placement-notices\.jsonl/.test(blind.out)),
    `a log that exists but cannot be read is NOT MEASURED, never zero (exit ${blind.exit})`);
}

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* best effort */ }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
