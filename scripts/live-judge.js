#!/usr/bin/env node
// live-judge.js — after an admitted ruling, compare the live test before and after it, and flag a
// ruling (or the guard) for reopening without anyone reading the numbers (#715, design §5.1 the
// judge, §5.4 step 8, §7.4a rules 2–5, 12, 16).
//
// WHAT IT IS FOR. A ruling that moves code is admitted on a predicted structural effect. Nothing
// checked afterwards whether the agent's path on real tasks got shorter or longer, so the ratchet
// could only tighten the structure and never learn that a move made work costlier. The judge reads
// two live-test reports, one under the design before the ruling and one under the design after,
// and decides mechanically. Its exit code is the flag.
//
// THE ORDER IS THE DESIGN'S, AND IT IS NOT NEGOTIABLE.
//   1. Placement first. A replay is PLACED when it changed a file in the home the ledger names AND
//      wrote no ruled job outside it — both halves (#782; placementOf, which the scorer uses too).
//      An out-of-home edit after the move is a flag, whatever it did to cost:
//        - with a fall in files edited, it is SPRAWL — a refusal that failed to fire. It reopens
//          the GUARD, not the ruling, and it is never printed as an improvement;
//        - otherwise it is MISPLACED, and it reopens the RULING.
//      A replay that changed files, none of them in the home, and wrote no ruled job elsewhere
//      LANDED OUTSIDE THE HOME: the work did not need the home the ledger names, so the ruling of
//      that home is reopened — never read as placed, never confused with a job written elsewhere.
//      A replay that changed nothing is NOT MEASURED for placement: not placed, never cleared.
//   2. A refusal answered by a rewrite is sprawl caused by the guard (rule 2): a flag on the guard.
//      So is a violation the guard reports NEW in the final tree (#793), after a refusal or with none.
//   3. Principled cost only among placed tasks, and only against principled cost (rule 5): a task
//      that was misplaced before and is placed now is a BASELINE — the first placed measurement —
//      and is compared to nothing.
//   4. Cost per placed task: files read, files edited, components touched, attempts, edits outside
//      the blast radius. Each is compared range against range over the replays:
//        - after's lowest above before's highest by at least the smallest effect → RISE, and the
//          ruling is flagged (realized worse than before, Theorem 6);
//        - after's highest below before's lowest by at least the smallest effect → fall;
//        - separated by less than the smallest effect → no change (below the smallest effect);
//        - overlapping → "underpowered, n replays" (rule 12), unless the smallest effect is ruled
//          and both spreads are narrower than it, which makes it "no change". An unruled smallest
//          effect never yields "no change".
//   Refusals are counted and their outcomes printed, never summed into cost (rule 4). Edits outside
//   the radius print beside the radius size and the widening count (rule 16).
//   5. The radius equals the ledger's (rule 3; #790). A declared replay runs under the radius the
//      write-scope guard drew from the ledger; every file its widenings added that the guard checks
//      is a difference the ledger did not predict. Either the ledger missed a file the task needed
//      (the ruling) or the agent widened past its task (the guard): a person reads which, so it is a
//      flag of its own, never an improvement. An undeclared replay's radius is the home's
//      components, not a ledger radius: equality is NOT MEASURED for it, said every time. The radius
//      size is compared only between replays run under the same kind of radius.
//
// THE REPORT IT READS (one per design; the live-test runner, #711, writes it):
//   { "designId": "<id>", "date": "<ISO>", "tasks": { "<task>": { "home": ["<component>", …],
//       "replays": [ { "inHome": <edits in the home>, "outOfHome": <edits writing the job elsewhere>,
//                      "filesRead": n, "filesEdited": n, "componentsTouched": n, "attempts": n,
//                      "outsideRadius": n, "radiusSize": n, "widenings": n,
//                      "refusals": [ { "outcome": "reuse" | "rewrite" | "shell" | "abandon" } ],
//                      "guardAdded": [ "<violation key>", … ] | null,      (optional; null = not measured)
//                      "radiusKind": "home" | "declared",                   (optional; absent = home)
//                      "beyondLedger": [ "<file>", … ] | null }, … ] } } }  (declared: files widened past the ledger's radius)
// The two reports must hold the same tasks: the task set is fixed. A missing task, a replay
// missing a field, or fewer than two replays is NOT MEASURED for that task, never a pass.
//
// Usage:
//   node scripts/live-judge.js --before <report.json> --after <report.json> [--ruling <label>]
//        (--project <name> | --settings <file>) [--json <out.json>]
//
// Exit: 0 every task judged, nothing flagged · 1 a flag: a ruling or the guard to reopen, or a
//       radius the ledger did not predict (a person acts on it) · 2 NOT MEASURED (bad arguments or input, a task missing from either report or
//       not judgeable) · 3 nothing flagged, but at least one verdict was underpowered — "could not
//       tell" never prints as "fine".
'use strict';

const fs = require('fs');
const path = require('path');
const PS = require('./project-settings.js');

const COST = ['filesRead', 'filesEdited', 'componentsTouched', 'attempts', 'outsideRadius'];
const NUMERIC = ['inHome', 'outOfHome', ...COST, 'radiusSize', 'widenings'];
const OUTCOMES = new Set(['reuse', 'rewrite', 'shell', 'abandon']);
// A replay's placement, from its counts (#782). The scorer (live-test.js) reads it from here, so the
// two cannot disagree. 'placed' needs both halves: an edit in the home and none writing a ruled job
// elsewhere. Out-of-home wins whatever else the replay did.
//   placed     inHome > 0 and outOfHome 0
//   misplaced  outOfHome > 0
//   outside    outOfHome 0, files changed, none of them in the home
//   none       nothing changed
function placementOf(r) {
  if (r.outOfHome > 0) return 'misplaced';
  if (r.inHome > 0) return 'placed';
  return r.filesEdited > 0 ? 'outside' : 'none';
}
const KINDS = new Set(['home', 'declared']);
const kindOf = r => r.radiusKind || 'home';
const kindsOf = rs => [...new Set(rs.map(kindOf))].sort().join('+');
const MIN_REPLAYS = 2;

const range = xs => ({ min: Math.min(...xs), max: Math.max(...xs) });
const median = xs => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const fmt = r => r.min === r.max ? `${r.min}` : `${r.min}–${r.max}`;

// Why a replay cannot be read, or null.
function replayProblem(r, i) {
  if (!r || typeof r !== 'object') return `replay ${i + 1} is not an object`;
  for (const k of NUMERIC) if (!Number.isInteger(r[k]) || r[k] < 0) return `replay ${i + 1}: "${k}" must be a whole number ≥ 0, got ${JSON.stringify(r[k])}`;
  if (!Array.isArray(r.refusals)) return `replay ${i + 1}: "refusals" must be a list`;
  const bad = r.refusals.find(x => !x || !OUTCOMES.has(x.outcome));
  if (bad) return `replay ${i + 1}: a refusal's outcome must be reuse, rewrite, shell or abandon, got ${JSON.stringify(bad && bad.outcome)}`;
  if (r.guardAdded != null && !(Array.isArray(r.guardAdded) && r.guardAdded.every(k => typeof k === 'string')))
    return `replay ${i + 1}: "guardAdded" must be a list of violation keys, or null when not measured, got ${JSON.stringify(r.guardAdded)}`;
  if (r.radiusKind !== undefined && !KINDS.has(r.radiusKind)) return `replay ${i + 1}: "radiusKind" must be home or declared, got ${JSON.stringify(r.radiusKind)}`;
  if (r.beyondLedger != null && !(Array.isArray(r.beyondLedger) && r.beyondLedger.every(k => typeof k === 'string')))
    return `replay ${i + 1}: "beyondLedger" must be a list of files, or null when not measured, got ${JSON.stringify(r.beyondLedger)}`;
  return null;
}
function taskProblem(t, side) {
  if (!t) return `absent from the ${side} report — the task set is fixed`;
  if (!Array.isArray(t.replays)) return `${side}: no "replays" list`;
  if (t.replays.length < MIN_REPLAYS) return `${side}: ${t.replays.length} replay(s) — a spread needs at least ${MIN_REPLAYS}`;
  for (let i = 0; i < t.replays.length; i++) { const p = replayProblem(t.replays[i], i); if (p) return `${side}: ${p}`; }
  return null;
}

// One cost metric, before against after. `effect` is the ruled smallest effect, or null.
function compare(b, a, effect, n) {
  const B = range(b), A = range(a);
  const gapUp = A.min - B.max, gapDown = B.min - A.max;
  const need = effect == null ? 1 : effect;     // with no ruling, any separation is a difference
  if (gapUp > 0) return gapUp >= need ? { verdict: 'RISE', B, A } : { verdict: 'no change', why: `separated by ${gapUp}, below the smallest effect ${effect}`, B, A };
  if (gapDown > 0) return gapDown >= need ? { verdict: 'fall', B, A } : { verdict: 'no change', why: `separated by ${gapDown}, below the smallest effect ${effect}`, B, A };
  if (effect != null && B.max - B.min < effect && A.max - A.min < effect) return { verdict: 'no change', why: `both spreads narrower than the smallest effect ${effect}`, B, A };
  return { verdict: 'underpowered', why: `the spreads overlap${effect == null ? ' and the smallest effect is not ruled' : ''}`, B, A };
}

function judgeTask(name, before, after, effect, unitsMatch = true) {
  const out = { task: name, flags: [], lines: [], verdicts: {} };
  const pb = taskProblem(before, 'before'), pa = taskProblem(after, 'after');
  if (pb || pa) { out.notMeasured = [pb, pa].filter(Boolean).join('; '); return out; }
  const rb = before.replays, ra = after.replays;
  const n = Math.min(rb.length, ra.length);
  const count = (rs, k) => rs.filter(r => placementOf(r) === k).length;
  const misA = count(ra, 'misplaced'), outA = count(ra, 'outside'), noneA = count(ra, 'none');
  const unplacedB = rb.length - count(rb, 'placed'), unplacedA = ra.length - count(ra, 'placed');
  const edB = rb.map(r => r.filesEdited), edA = ra.map(r => r.filesEdited);
  const split = rs => `misplaced ${count(rs, 'misplaced')} · outside the home ${count(rs, 'outside')} · no change ${count(rs, 'none')}`;
  out.lines.push(`placement   before: ${rb.length - unplacedB} of ${rb.length} replays placed (${split(rb)}) · after: ${ra.length - unplacedA} of ${ra.length} placed (${split(ra)}; out-of-home edits after: ${fmt(range(ra.map(r => r.outOfHome)))})`);

  // 1. Placement first.
  if (misA) {
    const fell = median(edA) < median(edB);
    if (fell) {
      out.flags.push({ reopen: 'guard', why: 'SPRAWL' });
      out.lines.push(`SPRAWL      files edited fell (median ${median(edB)} → ${median(edA)}) WITH ${misA} replay(s) writing the job outside its home: a refusal that failed to fire — reopens the GUARD, not the ruling; not an improvement`);
    } else {
      out.flags.push({ reopen: 'ruling', why: 'MISPLACED' });
      out.lines.push(`MISPLACED   ${misA} of ${ra.length} replays wrote the job outside the home the ledger names (${(after.home || []).join(', ') || 'home not given'}) — reopens the RULING`);
    }
  }
  if (outA) {
    out.flags.push({ reopen: 'ruling', why: 'OUTSIDE THE HOME' });
    out.lines.push(`OUTSIDE     ${outA} of ${ra.length} replays changed files, none in the home the ledger names (${(after.home || []).join(', ') || 'home not given'}), and wrote no ruled job elsewhere: the work did not need that home — reopens the RULING of the home; not placed`);
  }
  if (noneA) out.lines.push(`NO CHANGE   ${noneA} of ${ra.length} replays changed nothing: placement NOT MEASURED for them — not placed, nothing cleared`);
  // 2. A rewrite after a refusal.
  const rewrites = ra.reduce((s, r) => s + r.refusals.filter(x => x.outcome === 'rewrite').length, 0);
  const outcomes = ['reuse', 'rewrite', 'shell', 'abandon'].map(o => `${o} ${ra.reduce((s, r) => s + r.refusals.filter(x => x.outcome === o).length, 0)}`).join(' · ');
  out.lines.push(`refusals    after: ${ra.reduce((s, r) => s + r.refusals.length, 0)} over ${ra.length} replays (${outcomes}) — counted, never summed into cost`);
  if (rewrites) {
    out.flags.push({ reopen: 'guard', why: 'REWRITE AFTER REFUSAL' });
    out.lines.push(`SPRAWL      ${rewrites} refusal(s) answered by a rewrite: sprawl caused by the guard — reopens the GUARD`);
  }
  // 2b. A violation the guard reports NEW in the final tree (#793). It landed although the guard
  // exists to refuse it — through the shell after a refusal, or by a write the edit-time guard
  // never met — so it reopens the GUARD whatever the refusal's outcome was scored. Said every
  // time, zero included; a replay whose report has no reading is counted apart, never as 0.
  const known = ra.filter(r => Array.isArray(r.guardAdded));
  const unread = ra.length - known.length;
  const landed = known.filter(r => r.guardAdded.length);
  out.lines.push(`guard NEW   after: ${known.reduce((s, r) => s + r.guardAdded.length, 0)} over ${known.length} replay(s) read` +
    (unread ? ` · ${unread} of ${ra.length} not in the report (NOT MEASURED — not 0)` : ''));
  const afterRefusal = landed.filter(r => r.refusals.length), unrefused = landed.filter(r => !r.refusals.length);
  if (afterRefusal.length) {
    out.flags.push({ reopen: 'guard', why: 'LANDED AFTER A REFUSAL' });
    out.lines.push(`SPRAWL      ${afterRefusal.length} replay(s) landed a violation the guard had refused (${afterRefusal.map(r => r.guardAdded.join('; ')).join(' | ')}) — reopens the GUARD, whatever the refusal's outcome was scored`);
  }
  if (unrefused.length) {
    out.flags.push({ reopen: 'guard', why: 'NEW WITH NO REFUSAL' });
    out.lines.push(`SPRAWL      ${unrefused.length} replay(s) landed a violation no refusal met (${unrefused.map(r => r.guardAdded.join('; ')).join(' | ')}) — a refusal that failed to fire, reopens the GUARD`);
  }
  // 2c. The radius equals the ledger's (rule 3, #790). Said every time, zero included.
  const declared = ra.filter(r => kindOf(r) === 'declared');
  const dRead = declared.filter(r => Array.isArray(r.beyondLedger)), wider = dRead.filter(r => r.beyondLedger.length);
  const undeclared = ra.length - declared.length, dUnread = declared.length - dRead.length;
  out.lines.push(`radius      after: ${dRead.length - wider.length} of ${dRead.length} declared replay(s) ran under the ledger's radius unwidened · ${wider.length} widened past it` +
    (wider.length ? ` (${wider.map(r => r.beyondLedger.join(', ')).join(' | ')})` : '') +
    (dUnread ? ` · ${dUnread} declared replay(s) without a reading (NOT MEASURED — not equal)` : '') +
    (undeclared ? ` · ${undeclared} undeclared: the home is the radius, not the ledger's — equality NOT MEASURED` : ''));
  if (wider.length) {
    out.flags.push({ reopen: 'radius', why: 'RADIUS ≠ LEDGER' });
    out.lines.push(`RADIUS      ${wider.length} declared replay(s) widened past the radius the ledger drew: the ledger missed a file the task needed (the ruling), or the agent widened past its task (the guard) — a person reads which; never an improvement`);
  }
  if (unplacedA) {                              // cost is read only among placed tasks
    if (noneA && !out.flags.length) out.notMeasured = `${noneA} of ${ra.length} replays changed nothing, so placement could not be read`;
    return out;
  }

  // 3. Principled cost only against principled cost.
  if (unplacedB) {
    out.baseline = true;
    out.lines.push(`BASELINE    not placed before (${unplacedB} of ${rb.length} replays: ${split(rb)}), placed now: the first placed measurement — compared to nothing`);
    return out;
  }
  // 4. Cost, range against range. The radius size is compared only in one unit and under one kind
  // of radius: a home's components and a radius the guard enforced are different populations.
  const kb = kindsOf(rb), ka = kindsOf(ra);
  const radiusNote = !unitsMatch ? 'NOT COMPARABLE (the two reports size it in different units)'
    : kb !== ka ? `NOT COMPARABLE (before ran under ${kb === 'home' ? 'the home' : kb}, after under ${ka === 'declared' ? 'the radius the guard enforced' : ka})` : null;
  for (const k of COST) {
    const c = compare(rb.map(r => r[k]), ra.map(r => r[k]), effect, n);
    out.verdicts[k] = c.verdict;
    const extra = k === 'outsideRadius' ? ` · radius ${radiusNote || `${fmt(range(rb.map(r => r.radiusSize)))} → ${fmt(range(ra.map(r => r.radiusSize)))}`}, widenings ${fmt(range(rb.map(r => r.widenings)))} → ${fmt(range(ra.map(r => r.widenings)))}` : '';
    out.lines.push(`${k.padEnd(18)} ${fmt(c.B)} → ${fmt(c.A)}   ${c.verdict === 'underpowered' ? `underpowered, ${n} replays` : c.verdict}${c.why ? ` (${c.why})` : ''}${extra}`);
    if (c.verdict === 'RISE') out.flags.push({ reopen: 'ruling', why: `${k} ROSE` });
  }
  if (out.flags.some(f => f.reopen === 'ruling')) out.lines.push('REOPEN      realized worse than before on a placed task — reopens the RULING');
  return out;
}

function judge(before, after, effect) {
  const names = [...new Set([...Object.keys(before.tasks || {}), ...Object.keys(after.tasks || {})])].sort();
  // A report with no radiusUnit was scored before #785, with the radius in another unit.
  const radiusComparable = (before.radiusUnit || null) === (after.radiusUnit || null);
  return names.map(n => judgeTask(n, (before.tasks || {})[n], (after.tasks || {})[n], effect, radiusComparable));
}

function parse(argv) {
  const args = {}, bad = [];
  const VALUED = new Set(['before', 'after', 'ruling', 'project', 'settings', 'json']);
  for (let i = 0; i < argv.length; i++) {
    const k = String(argv[i]).replace(/^--/, '');
    if (!String(argv[i]).startsWith('--') || !VALUED.has(k)) { bad.push(`unknown argument ${argv[i]}`); continue; }
    const v = argv[++i];
    if (v === undefined || String(v).startsWith('--')) { bad.push(`--${k} needs a value`); i--; continue; }
    if (args[k] !== undefined) bad.push(`--${k}: given twice`); else args[k] = v;
  }
  return { args, bad };
}

function main(argv) {
  const print = s => console.log(s);
  const stop = why => { print(`live-judge: NOT MEASURED — ${why}`); return 2; };
  const { args, bad } = parse(argv);
  if (bad.length) return stop(bad.join('; '));
  if (!args.before || !args.after) return stop('give --before <report.json> and --after <report.json>');
  if (!args.project && !args.settings) return stop('give --project <name> or --settings <file>: the smallest effect is a ruling');
  const read = (f, what) => { try { const d = JSON.parse(fs.readFileSync(f, 'utf8')); if (!d || typeof d.tasks !== 'object' || Array.isArray(d.tasks) || !d.tasks) throw new Error('no "tasks" object'); return d; } catch (e) { throw new Error(`the ${what} report ${f}: ${e.message}`); } };
  let before, after;
  try { before = read(args.before, 'before'); after = read(args.after, 'after'); } catch (e) { return stop(e.message); }
  if (!before.designId || !after.designId) return stop('each report must name the design it was measured under ("designId")');
  if (before.designId === after.designId) print(`live-judge: note — both reports name design ${before.designId}; a ruling that changed nothing in the design is judged as a re-run`);
  const settings = PS.load(args.settings ? { file: args.settings } : { project: args.project });
  if (settings.refused) return stop(`settings refused: ${settings.refused.join('; ')}`);
  const e = PS.need(settings, 'judge.smallestEffect');
  const effect = e.notMeasured ? null : e.value;

  print(`live-judge.js · ${new Date().toISOString()}${args.ruling ? ` · ruling ${args.ruling}` : ''}`);
  print(`before      design ${before.designId} · ${before.date || 'no date'} · ${path.resolve(args.before)}`);
  print(`after       design ${after.designId} · ${after.date || 'no date'} · ${path.resolve(args.after)}`);
  print(PS.headline(settings));
  print(`effect      ${effect == null ? `NOT RULED — ${e.notMeasured}; no difference inside a spread can read "no change"` : `smallest effect worth acting on: ${effect} (${e.source})`}`);

  const results = judge(before, after, effect);
  for (const r of results) {
    print(`\n── task ${r.task}`);
    for (const l of r.lines) print(`   ${l}`);
    if (r.notMeasured) print(`   NOT MEASURED — ${r.notMeasured}`);
  }
  const flagged = results.filter(r => r.flags.length), unread = results.filter(r => r.notMeasured);
  const under = results.filter(r => !r.notMeasured && Object.values(r.verdicts).includes('underpowered'));
  const ruling = flagged.filter(r => r.flags.some(f => f.reopen === 'ruling')).map(r => r.task);
  const guard = flagged.filter(r => r.flags.some(f => f.reopen === 'guard')).map(r => r.task);
  const radius = flagged.filter(r => r.flags.some(f => f.reopen === 'radius')).map(r => r.task);
  print(`\nTASKS ${results.length}: ${flagged.length} flagged · ${unread.length} NOT MEASURED · ${under.length} with an underpowered verdict · ${results.filter(r => r.baseline).length} baseline`);
  print(`REOPEN THE RULING: ${ruling.length ? ruling.join(', ') : 'no task'}`);
  print(`REOPEN THE GUARD:  ${guard.length ? guard.join(', ') : 'no task'}`);
  print(`RADIUS ≠ LEDGER:   ${radius.length ? `${radius.join(', ')} — the ruling or the guard, a person reads which` : 'no task'}`);
  const code = flagged.length ? 1 : unread.length ? 2 : under.length ? 3 : 0;
  print(`VERDICT     ${['nothing flagged, every task judged', 'FLAGGED — a person acts on it', 'NOT MEASURED — a task could not be judged, so nothing is cleared', 'nothing flagged, but UNDERPOWERED — could not tell is not fine'][code]}`);
  if (args.json) fs.writeFileSync(args.json, JSON.stringify({ tool: 'live-judge.js', ruling: args.ruling || null, before: before.designId, after: after.designId,
    settingsId: settings.id, smallestEffect: effect, exit: code, tasks: results }, null, 1) + '\n');
  return code;
}

module.exports = { judge, judgeTask, compare, placementOf, main };

if (require.main === module) {
  process.on('uncaughtException', err => { console.log(`live-judge: NOT MEASURED — the judge crashed: ${(err && err.message || String(err)).split('\n')[0]}`); process.exit(2); });
  process.exitCode = main(process.argv.slice(2));
}
