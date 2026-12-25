#!/usr/bin/env node
// registration-check.test.js — the session-start banner says which of the registrar's hooks this
// machine registers (#836).
//
// The after-shell check was in scripts/register-hooks.cjs from 11-20 and registered on no real
// machine until 12-23: on a dev install a merge updates the hooks' code and VERSION, and nothing
// says a hook new since the last install is neither linked nor registered. So the banner states,
// every session, how many registrations are present, and names any that is missing or runs a file
// that is not there. Silence is allowed only where no anvi hook is in the user settings at all —
// no harness can have run the hook then.
//
// What is pinned:
//   - MISSING is exactly what registerAll would add: removing any one row is named, and the count
//     equals registerAll's own on the same settings (two readings of one list must agree).
//   - A hook admin settings run is never MISSING, though the user settings lack it.
//   - A user registration whose file is gone is named; one that runs a file from elsewhere is not judged.
//   - The banner: the count when complete, the names when not, NOT CHECKED when settings cannot be
//     parsed, and nothing at all for a HOME with no anvi registration (every other banner test).
'use strict';
require('./meter-sandbox');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

let pass = 0, fail = 0;
const ok = (c, m) => c ? (pass++, console.log(`  ✓ ${m}`)) : (fail++, console.log(`  ✗ ${m}`));
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`}`);

const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'anvi-regcheck-')));
// The registrar reads HOME when it loads, so the throwaway HOME is set before it is required.
const H = path.join(TMP, 'home');
fs.mkdirSync(path.join(H, '.claude', 'hooks'), { recursive: true });
process.env.HOME = H;
const RH = require('../scripts/register-hooks.cjs');
const HOOKS = path.join(H, '.claude', 'hooks');
const clone = o => JSON.parse(JSON.stringify(o));
const full = (managed = new Set()) => { const s = {}; RH.registerAll(s, managed); return s; };
const yes = () => true;
const label = ([event, matcher, file]) => `${file} (${event}${matcher ? ' ' + matcher : ''})`;

console.log('\na complete registration has nothing missing');
{
  const g = RH.registrationGaps(full(), new Set(), { exists: yes });
  eq(g.missing, [], 'nothing missing after registerAll');
  ok(g.viaUser === RH.REGISTRATIONS.length && g.viaAdmin === 0 && g.rows === RH.REGISTRATIONS.length,
    `every row counted in user settings: ${g.viaUser} of ${g.rows}`);
}

console.log('\nremoving any one row is named, and the count agrees with registerAll');
{
  let named = 0, agreed = 0;
  RH.REGISTRATIONS.forEach((row, i) => {
    const s = full();
    const [event, matcher, file] = row;
    const grp = s.hooks[event].find(x => RH.normMatcher(x.matcher) === RH.normMatcher(matcher));
    grp.hooks = grp.hooks.filter(h => !h.command.includes(file));
    const g = RH.registrationGaps(s, new Set(), { exists: yes });
    if (JSON.stringify(g.missing) === JSON.stringify([label(row)])) named++;
    else console.log(`    row ${i}: got ${JSON.stringify(g.missing)}`);
    if (RH.registerAll(clone(s)).added === g.missing.length) agreed++;
  });
  ok(named === RH.REGISTRATIONS.length, `each of the ${RH.REGISTRATIONS.length} rows, removed alone, is the one named (${named})`);
  ok(agreed === RH.REGISTRATIONS.length, `and registerAll would add exactly that many (${agreed})`);
  const empty = RH.registrationGaps({}, new Set(), { exists: yes });
  ok(empty.missing.length === RH.registerAll({}).added && empty.missing.length === RH.REGISTRATIONS.length,
    `empty settings: all ${empty.missing.length} missing, as registerAll adds`);
}

console.log('\na hook admin settings run is never missing');
{
  const managed = new Set(['structure-guard-hook.js', 'structure-bash-hook.js']);
  const s = full(managed);   // registerAll leaves the managed ones out of the user settings
  const g = RH.registrationGaps(s, managed, { exists: yes });
  const rowsManaged = RH.REGISTRATIONS.filter(r => managed.has(r[2])).length;
  eq(g.missing, [], 'nothing missing though the user settings lack both');
  ok(g.viaAdmin === rowsManaged && g.viaUser === RH.REGISTRATIONS.length - rowsManaged,
    `${g.viaAdmin} in admin settings, ${g.viaUser} in user settings`);
  // must speak: without the managed set, the same settings are missing exactly those rows
  const bare = RH.registrationGaps(s, new Set(), { exists: yes });
  eq(bare.missing, RH.REGISTRATIONS.filter(r => managed.has(r[2])).map(label), 'control: without admin settings, those rows are missing');
}

console.log('\na registration whose file is gone is named');
{
  const s = full();
  const gone = 'structure-bash-hook.js';
  const g = RH.registrationGaps(s, new Set(), { exists: f => path.basename(f) !== gone, hooksDir: HOOKS });
  eq(g.dangling, [gone], 'the missing file is named');
  eq(g.missing, [], 'and it is not also counted missing');
  const all = RH.registrationGaps(s, new Set(), { exists: yes, hooksDir: HOOKS });
  eq(all.dangling, [], 'control: every file there, none named');
  // A command that runs the file from somewhere else is not judged by the hooks directory.
  const t = clone(s);
  for (const list of Object.values(t.hooks)) for (const grp of list) for (const h of grp.hooks)
    if (h.command.includes(gone)) h.command = `node "/opt/elsewhere/${gone}"`;
  eq(RH.registrationGaps(t, new Set(), { exists: f => path.basename(f) !== gone, hooksDir: HOOKS }).dangling, [],
    'a command pointing elsewhere is not judged');
}

// ── the banner ─────────────────────────────────────────────────────────────────────────────
const HOOK = path.join(__dirname, '..', 'hooks', 'ground-truth-session-start.js');
const PROJ = path.join(TMP, 'proj');
fs.mkdirSync(path.join(PROJ, '.anvi'), { recursive: true });
fs.writeFileSync(path.join(PROJ, '.anvi', 'hetvabhasa.md'), '# H\n## H1: x\n**REF:** src/a.js\nbody\n');
const SETTINGS = path.join(H, '.claude', 'settings.json');
function banner() {
  const r = spawnSync('node', [HOOK], { cwd: PROJ, encoding: 'utf8', env: { ...process.env, HOME: H },
    input: JSON.stringify({ hook_event_name: 'SessionStart' }) });
  let ctx = '';
  try { ctx = JSON.parse(r.stdout).hookSpecificOutput.additionalContext || ''; } catch { ctx = ''; }
  const seg = ctx.split(' | ').find(x => x.startsWith('🪝 HOOKS')) || '';
  return { seg, ctx, exit: r.status };
}
// What admin settings run on THIS machine, read as the hook reads it: on CI none, here perhaps some.
const managed = RH.managedFiles().files;
const touchAll = s => { for (const list of Object.values(s.hooks)) for (const g of list) for (const h of g.hooks) {
  const m = /"([^"]+)"/.exec(h.command); if (m) fs.writeFileSync(m[1], ''); } };

console.log('\nthe banner');
{
  let r = banner();
  ok(r.seg === '' && r.ctx.includes('GROUNDING'), 'no settings: no hooks segment, the banner still emitted');

  const s = full(managed);
  touchAll(s);
  fs.writeFileSync(SETTINGS, JSON.stringify(s));
  r = banner();
  const n = RH.REGISTRATIONS.length, a = RH.REGISTRATIONS.filter(x => managed.has(x[2])).length;
  eq(r.seg, `🪝 HOOKS: ${n} of ${n} registrations present (${n - a} in user settings, ${a} in admin settings)`, 'complete: the count is said');

  // must speak: one row removed, one file deleted
  const row = RH.REGISTRATIONS.find(x => x[2] === 'provenance-guard.js' && x[1] === 'Artifact');
  const t = clone(s);
  const grp = t.hooks.PostToolUse.find(x => x.matcher === 'Artifact');
  grp.hooks = grp.hooks.filter(h => !h.command.includes('provenance-guard.js'));
  fs.writeFileSync(SETTINGS, JSON.stringify(t));
  fs.rmSync(path.join(HOOKS, 'anvideck-checkpoint.js'));
  r = banner();
  ok(r.seg.startsWith(`🪝 HOOKS: ${n - 1} of ${n} registrations present`), `one row gone: ${n - 1} of ${n}`);
  ok(r.seg.includes(`MISSING 1: ${label(row)}`), 'the missing row is named');
  ok(r.seg.includes('REGISTERED WITH NO FILE 1: anvideck-checkpoint.js'), 'the deleted file is named');
  ok(r.seg.endsWith('re-run the installer (./install.sh --sync in a dev checkout)'), 'and the remedy is given');

  fs.writeFileSync(SETTINGS, '{ not json');
  r = banner();
  ok(r.seg.startsWith('🪝 HOOKS: NOT CHECKED') && r.seg.includes('could not be parsed'), 'unparsable settings: NOT CHECKED, not silence');
  ok(r.exit === 0, 'and the hook exits 0');
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
