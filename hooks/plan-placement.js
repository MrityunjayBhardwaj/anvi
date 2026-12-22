// plan-placement.js — the placement table of a plan, and its check against the code and the
// ledger (#648, ruled 2026-12-19: built against the ledger, not gated on the proposer's floor).
//
// WHY THIS EXISTS. An agent decides the shape of a solution before it has looked at the codebase:
// writing a new helper costs nothing and always works, finding the existing owner costs searching,
// and nothing rewards the search. The table makes the agent name each job's home before naming a
// file, and this check makes a wrong or unexplained home cost a refusal at plan time instead of a
// second home in the code. The command is ownership-index.js --plan <PLAN.md> (one index, one
// design, one report); this file holds the parsing and the judgement so they can be read and
// tested without a program.
//
// THE TABLE. Under a heading named "Placement" (any level), the first markdown table, with the
// columns job · verdict · home · touches · reason (any order, any case; other columns ignored):
//
//   | job                         | verdict | home                         | touches         | reason |
//   |-----------------------------|---------|------------------------------|-----------------|--------|
//   | serialise records of type X | reuse   | src/engine/rec.ts#serialise  |                 |        |
//   | write the file              | extend  | src/export/out.ts#writeOut   | fs              | the export path writes every file |
//   | expose the action           | new     | ui                           |                 | rejected src/ui/menu.ts#items (menus only); ... |
//
//   verdict  exactly one of extend (add to an existing symbol), reuse (call one), new (a new home)
//   home     extend / reuse: <file>#<name>, the file relative to the package, the name a top-level
//            function, export or module state of it. new: a component of the design (the area the
//            new home sits in)
//   touches  ledger resource ids the job touches (a library, a state <file>#<name>, a syntax row
//            <pkg>#<member>, a registry or door id), comma-separated; empty or "-" for none
//   reason   extend: why that symbol owns this job. new: the candidates rejected and why. reuse:
//            optional
//
// THE CHECK, per row. Each row reads exactly one of:
//   CONFIRMED    every check below held
//   REFUSED      a check failed; the line says which and what to write instead
//   NOT CHECKED  the home's file is not in the program, or the name is a member (A.b) the index
//                does not read: could not look, never "confirmed" and never "refused"
// The checks:
//   · one verdict, from the three
//   · extend / reuse: the file is in the program and defines the name (a top-level function, an
//     export, or a module state, read by the project's own type checker)
//   · new: the home is a component of the design
//   · extend and new carry a reason
//   · every touched id with a ledger row that has an owner: the home's component (the file's
//     component for extend / reuse — the declaring file's, when the file only re-exports the
//     name — and the named area for new) IS that owner. A contradiction is
//     refused, naming the owner. The home symbol itself counts as touched when it has a row.
//     A row with no owner, a framework (owned by no one) and an id with no row are printed and
//     confirm nothing; they are never refused.
// The plan passes only when every row is CONFIRMED. No table, or a table with no rows or missing a
// column, is refused with the table's shape printed as the remedy.
//
// CANDIDATES (the part that needs the proposer) are HELD while leave-one-out is below its ruled
// floor (#795): each row says HELD with k of n and the floor, never "no candidate". When the floor
// is met they come back on their own: the row's touched resources are placed (scripts/place.js)
// and the outcome printed beside the plan's own home. A candidate is a reading; it refuses nothing.
//
// THE PLAN IN FORCE (#649). `ownership-index.js --plan` records, per session, the plan it checked:
// its path, the package, and the placer's gate (k of n, the floor). The edit hook
// (structure-guard-hook.js) reads that record and re-reads the plan's table from the file on every
// edit, so adding a row turns the notice off at once; the record says which plan, never which rows.
// A session with no record has no plan in force, and the notice is silent. The hook says ONE line,
// never a refusal, for an export an edit adds that no row places:
//   placed by a row     extend / reuse naming <the file>#<the name>, or a new row whose component is
//                       the file's component (a new home names its area, not its file)
//   a new file          placed by any row whose home is in that file, or a new row in its component
'use strict';

const fs = require('fs');
const path = require('path');

const VERDICTS = ['extend', 'reuse', 'new'];
const COLUMNS = ['job', 'verdict', 'home', 'touches', 'reason'];
const SHAPE = [
  '## Placement',
  '',
  '| job | verdict | home | touches | reason |',
  '|-----|---------|------|---------|--------|',
  '| <a verb over the project\'s nouns> | extend / reuse / new | <file>#<name>, or the component for new | <ledger ids, comma-separated, or -> | why it owns the job (extend); the candidates rejected and why (new) |',
];

const clean = s => String(s).trim().replace(/^`+|`+$/g, '').trim();
const cellsOf = line => {
  let t = line.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|') && !t.endsWith('\\|')) t = t.slice(0, -1);
  return t.split(/(?<!\\)\|/).map(c => c.replace(/\\\|/g, '|').trim());
};
const isRule = line => /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(line);
const EMPTY = new Set(['', '-', '—', 'none', 'n/a']);

// The table under the first heading named Placement. Returns { rows, line } or { problem }.
function parseTable(text) {
  const lines = String(text).split(/\r?\n/);
  const h = lines.findIndex(l => /^\s{0,3}#{1,6}\s+placement\b/i.test(l));
  if (h < 0) return { problem: 'the plan has no heading named "Placement"' };
  let i = h + 1;
  while (i < lines.length && !/^\s{0,3}#{1,6}\s/.test(lines[i]) && !/^\s*\|/.test(lines[i])) i++;
  if (i >= lines.length || !/^\s*\|/.test(lines[i])) return { problem: `no table under the "Placement" heading (line ${h + 1})` };
  const head = cellsOf(lines[i]).map(c => clean(c).toLowerCase());
  if (!isRule(lines[i + 1] || '')) return { problem: `the table under "Placement" (line ${i + 1}) has no |---| line under its header` };
  const missing = COLUMNS.filter(c => !head.includes(c));
  if (missing.length) return { problem: `the placement table (line ${i + 1}) has no ${missing.map(c => `"${c}"`).join(', ')} column${missing.length === 1 ? '' : 's'}` };
  const col = Object.fromEntries(COLUMNS.map(c => [c, head.indexOf(c)]));
  const rows = [];
  for (let j = i + 2; j < lines.length && /^\s*\|/.test(lines[j]); j++) {
    const cs = cellsOf(lines[j]);
    const get = c => clean(cs[col[c]] === undefined ? '' : cs[col[c]]);
    const touchesRaw = get('touches');
    rows.push({ line: j + 1, job: get('job'), verdict: get('verdict'), home: get('home'),
      touches: EMPTY.has(touchesRaw.toLowerCase()) ? [] : touchesRaw.split(',').map(clean).filter(x => x && !EMPTY.has(x.toLowerCase())),
      reason: EMPTY.has(get('reason').toLowerCase()) ? '' : get('reason') });
  }
  if (!rows.length) return { problem: `the placement table (line ${i + 1}) has no rows: one row per job` };
  return { rows, line: i + 1 };
}

// One row judged. `look` reads the code: { inProgram(file), symbol(file, name) → { found, how, declaredIn },
// componentOf(file), rootRel(file) → the file relative to the design's root }. `design` gives the
// components and the ledger rows; `rowFor(resources, id)` is the guard's own row lookup (a package's
// row by name or pattern), and `touchAllowed(row, component, rootRel)` the guard's own scope test: a
// row with `within` is owned only inside those directories of its owner (#830), so the plan is judged
// by the predicate that refuses the edit, never a second copy of it.
function checkRow(row, { look, design, rowFor, touchAllowed }) {
  const refusals = [], notes = [], notChecked = [];
  const comps = design && design.components && typeof design.components === 'object' ? Object.keys(design.components).sort() : [];
  const res = design && design.resources && typeof design.resources === 'object' ? design.resources : {};
  const verdict = row.verdict.toLowerCase();
  let homeComponent = null, homeId = null, homeFile = null;

  if (!row.job) refusals.push('the job is empty: name the job as a verb over the project\'s nouns');
  if (!VERDICTS.includes(verdict)) {
    refusals.push(`the verdict is ${row.verdict ? JSON.stringify(row.verdict) : 'empty'}: write exactly one of extend, reuse, new`);
  } else if (verdict === 'new') {
    if (!comps.includes(row.home)) refusals.push(`the home ${row.home ? JSON.stringify(row.home) : '(empty)'} is not a component of the design: a new home names the area it sits in, one of ${comps.join(', ')}`);
    else homeComponent = row.home;
    if (!row.reason) refusals.push('a new home has no reason: name the candidates rejected and why');
  } else {
    const m = /^([^#\s]+)#([^#\s]+)$/.exec(row.home);
    if (!m) refusals.push(`the home ${row.home ? JSON.stringify(row.home) : '(empty)'} is not <file>#<name>: ${verdict} names the existing symbol`);
    else {
      const [, file, name] = m;
      homeId = `${file}#${name}`;
      if (!look.inProgram(file)) notChecked.push(`${file} is not in the program, so ${name} could not be looked for`);
      else {
        homeComponent = look.componentOf(file);
        homeFile = file;
        if (name.includes('.')) notChecked.push(`${name} is a member; the index reads top-level symbols only, so it could not be looked for`);
        else {
          const s = look.symbol(file, name);
          if (!s.found) refusals.push(`${file} defines no top-level function, export or module state named ${name}`);
          else if (s.declaredIn && s.declaredIn !== file && look.inProgram(s.declaredIn)) {
            // A re-export (a barrel): the job's home is where the name is declared, not the file that forwards it.
            homeComponent = look.componentOf(s.declaredIn);
            homeFile = s.declaredIn;
            notes.push(`${homeId} found (${s.how}); its home is ${s.declaredIn}, in ${homeComponent === '(unmapped)' ? 'code that belongs to no component of the design' : homeComponent}`);
          } else notes.push(`${homeId} found (${s.how}) in ${homeComponent === '(unmapped)' ? 'code that belongs to no component of the design' : homeComponent}`);
        }
      }
    }
    if (verdict === 'extend' && !row.reason) refusals.push('extend has no reason: say why that symbol owns this job');
  }

  // The ledger: every touched id with an owned row must be owned by the home's component.
  const touched = [...row.touches];
  if (homeId && res[homeId] && !touched.includes(homeId)) touched.push(homeId);
  const ledger = [];
  for (const id of touched) {
    const hit = rowFor(res, id);
    if (!hit) { ledger.push({ id, says: 'no ledger row' }); continue; }
    const r = hit.row;
    const via = hit.id !== id ? ` (row ${hit.id})` : '';
    if (r.kind === 'framework') { ledger.push({ id, says: `a framework${via}, owned by no one` }); continue; }
    if (!r.owner) { ledger.push({ id, says: `a ${r.kind || 'resource'} row with no owner${via}` }); continue; }
    if (homeComponent === null) { ledger.push({ id, says: `owned by ${r.owner}${via}; not compared — the home could not be placed in a component` }); continue; }
    const scope = Array.isArray(r.within) ? r.within.map(w => String(w).replace(/\/+$/, '')) : null;
    const where = scope ? `${r.owner} (only ${scope.join(', ')})` : r.owner;
    if (homeComponent !== r.owner) {
      ledger.push({ id, says: `owned by ${where}${via}, not ${homeComponent}` });
      refusals.push(`${id} is owned by ${where} in the ledger${via}, but the home sits in ${homeComponent}: place the job in ${scope ? `a file under ${scope.join(' or ')}` : r.owner} (extend or reuse its symbol), or ask the owner to rule the row again`);
      continue;
    }
    if (!scope) { ledger.push({ id, says: `owned by ${r.owner}${via}, the home's component` }); continue; }
    // A scoped row (#830): the owner holds it only inside `within`, as the guard reads it.
    if (verdict === 'new') {
      ledger.push({ id, says: `owned by ${where}${via}, the home's component — the new file must go under ${scope.join(' or ')}` });
      continue;
    }
    if (typeof touchAllowed !== 'function' || typeof look.rootRel !== 'function') {
      ledger.push({ id, says: `owned by ${where}${via}; the scope was not compared — no scope test was given` });
      notChecked.push(`${id} is owned by ${r.owner} only under ${scope.join(', ')}, and no scope test was given, so ${homeFile} could not be compared with it`);
      continue;
    }
    if (touchAllowed(r, homeComponent, look.rootRel(homeFile))) { ledger.push({ id, says: `owned by ${where}${via}; the home ${homeFile} is inside it` }); continue; }
    ledger.push({ id, says: `owned by ${where}${via}; the home ${homeFile} is outside it` });
    refusals.push(`${id} is owned by ${r.owner} only under ${scope.join(', ')} in the ledger${via}, but the home ${homeFile} is outside them: the guard would refuse the edit — place the job in a file under ${scope.join(' or ')}, or ask the owner to rule the row again`);
  }

  const status = refusals.length ? 'REFUSED' : notChecked.length ? 'NOT CHECKED' : 'CONFIRMED';
  return { ...row, verdict: VERDICTS.includes(verdict) ? verdict : row.verdict, status, homeComponent, refusals, notChecked, notes, ledger };
}

function checkPlan(text, ctx) {
  const t = parseTable(text);
  if (t.problem) return { status: 'REFUSED', problem: t.problem, remedy: SHAPE, rows: [] };
  const rows = t.rows.map(r => checkRow(r, ctx));
  const n = k => rows.filter(r => r.status === k).length;
  const status = n('REFUSED') ? 'REFUSED' : n('NOT CHECKED') ? 'NOT CHECKED' : 'CONFIRMED';
  return { status, line: t.line, rows, confirmed: n('CONFIRMED'), refused: n('REFUSED'), notChecked: n('NOT CHECKED') };
}

// The report lines. `candidates(row)` returns the line for a row's candidates (HELD, or a reading).
function planLines(res, { file, candidates }) {
  const out = [`PLAN — ${file}`];
  if (res.problem) {
    out.push(`  REFUSED — ${res.problem}. A plan names each job's home before it names a file; add the table:`);
    for (const l of res.remedy) out.push(`    ${l}`);
    return out;
  }
  out.push(`  placement table at line ${res.line}: ${res.rows.length} job${res.rows.length === 1 ? '' : 's'} · ${res.confirmed} confirmed · ${res.refused} refused · ${res.notChecked} not checked (could not look)`);
  for (const r of res.rows) {
    out.push(`  ${r.status} — ${r.job || '(no job)'} · ${r.verdict || '(no verdict)'} ${r.home || '(no home)'}${r.homeComponent ? ` (${r.homeComponent})` : ''} · line ${r.line}`);
    for (const x of r.refusals) out.push(`    refused: ${x}`);
    for (const x of r.notChecked) out.push(`    not checked: ${x}`);
    for (const x of r.notes) out.push(`    ${x}`);
    out.push(`    ledger: ${r.ledger.length ? r.ledger.map(l => `${l.id} — ${l.says}`).join(' · ') : 'touches no resource the row names'}`);
    if (r.reason) out.push(`    reason: ${r.reason}`);
    if (candidates) out.push(`    candidates: ${candidates(r)}`);
  }
  out.push(`  verdict: ${res.status === 'CONFIRMED' ? 'CONFIRMED — every job has one verdict and a home the code and the ledger agree with'
    : res.status === 'REFUSED' ? `REFUSED — ${res.refused} of ${res.rows.length} job${res.rows.length === 1 ? '' : 's'} refused; revise those rows and check again`
    : `NOT CHECKED — ${res.notChecked} of ${res.rows.length} could not be looked at (none refused); the plan is not confirmed`}`);
  return out;
}

// ── the plan in force for a session (#649) ──────────────────────────────────────────────────
const PLAN_DIR = 'placement-plans';
const planRecordPath = (stateDir, sid) => path.join(stateDir, PLAN_DIR, String(sid).replace(/[^A-Za-z0-9_.-]/g, '_') + '.json');
function recordPlan(stateDir, sid, rec) {
  const file = planRecordPath(stateDir, sid);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(rec, null, 1) + '\n');
  fs.renameSync(tmp, file);
  return file;
}
// null: no plan in force for the session. { record, rows } or { record, problem }: a plan is in
// force, and its table was read from the file now, or could not be (said, never silence).
function planInForce(stateDir, sid, readFile = f => fs.readFileSync(f, 'utf8')) {
  if (!sid) return null;
  let record;
  try { record = JSON.parse(readFile(planRecordPath(stateDir, sid))); } catch { return null; }
  if (!record || typeof record.plan !== 'string') return null;
  let text;
  try { text = readFile(record.plan); } catch (e) { return { record, problem: `the plan ${record.plan} cannot be read: ${e.message}` }; }
  const t = parseTable(text);
  return t.problem ? { record, problem: `${t.problem} (${record.plan})` } : { record, rows: t.rows };
}
// Which of the names an edit adds to `rel` no row places; `isNew` adds the file itself (name null)
// when no row places anything in it. `component` is the file's component (undefined: none).
function unplaced(rows, { rel, component, added, isNew }) {
  const live = rows.filter(r => VERDICTS.includes(String(r.verdict).toLowerCase()));
  const verdict = r => String(r.verdict).toLowerCase();
  const newHere = component !== undefined && live.some(r => verdict(r) === 'new' && r.home === component);
  const names = new Set(live.filter(r => verdict(r) !== 'new' && r.home.startsWith(rel + '#')).map(r => r.home.slice(rel.length + 1)));
  const out = added.filter(n => !newHere && !names.has(n)).map(name => ({ name }));
  if (isNew && !added.length && !newHere && !names.size) out.push({ name: null });
  return out;
}

// How "new" verdicts carried a reason in a checked plan, kept on the record so the report counts the
// plan as it was checked, not as the file reads later (#650 --placement).
function verdictCounts(res) {
  const rows = res.rows || [];
  const isNew = r => String(r.verdict).toLowerCase() === 'new';
  return { rows: rows.length, new: rows.filter(isNew).length, newWithReason: rows.filter(r => isNew(r) && String(r.reason || '').trim()).length };
}

// ── how far edits departed from plans (#650 --placement) ─────────────────────────────────────
// `records`: plan-in-force records ({ session, plan, package, checkedAt, status, verdicts? });
// `rows`: the guard's placement log rows ({ ts, kind: fired|seen|wrong, package, session, file,
// name, placed? }). Both are kept to the package `pkg` (compared through `real`, a realpath) and to
// `since` (an ISO time; a record by checkedAt, a log row by ts). Nothing here prints a rate whose
// denominator is zero: the caller prints the counts.
function placementSummary({ records, rows, pkg, since, real = p => p }) {
  const inWin = t => !since || (typeof t === 'string' && t >= since);
  const mine = p => typeof p === 'string' && real(p) === pkg;
  const recs = records.filter(r => mine(r.package) && inWin(r.checkedAt));
  const log = rows.filter(r => mine(r.package) && inWin(r.ts));
  const sessions = new Map();
  const at = sid => { const k = sid || '(no session)'; if (!sessions.has(k)) sessions.set(k, { session: k, plans: new Set(), fired: 0, firedFiles: 0, seen: 0, placed: 0 }); return sessions.get(k); };
  for (const r of recs) at(r.session).plans.add(r.plan);
  for (const r of log.filter(x => x.kind === 'fired')) { const s = at(r.session); s.fired++; if (r.name === null || r.name === undefined) s.firedFiles++; }
  // The first sighting per session, file and name; the hook writes one, a copied log may hold more.
  const first = new Map();
  for (const r of log.filter(x => x.kind === 'seen' && typeof x.name === 'string')) {
    const k = `${r.session}\u0000${r.file}\u0000${r.name}`;
    if (!first.has(k) || r.ts < first.get(k).ts) first.set(k, r);
  }
  for (const r of first.values()) { const s = at(r.session); s.seen++; if (r.placed === true) s.placed++; }
  const counted = recs.filter(r => r.verdicts && typeof r.verdicts.new === 'number');
  const sum = k => counted.reduce((n, r) => n + r.verdicts[k], 0);
  const statuses = {};
  for (const r of recs) statuses[r.status || '(none)'] = (statuses[r.status || '(none)'] || 0) + 1;
  const list = [...sessions.values()].map(s => ({ ...s, plans: [...s.plans].sort() })).sort((a, b) => a.session < b.session ? -1 : 1);
  return {
    records: recs.length, statuses, plans: [...new Set(recs.map(r => r.plan))].sort(), sessions: list,
    fired: list.reduce((n, s) => n + s.fired, 0), firedFiles: list.reduce((n, s) => n + s.firedFiles, 0),
    seen: first.size, placed: [...first.values()].filter(r => r.placed === true).length,
    wrong: log.filter(x => x.kind === 'wrong').length,
    verdicts: { counted: counted.length, uncounted: recs.length - counted.length, rows: sum('rows'), new: sum('new'), newWithReason: sum('newWithReason') },
  };
}

module.exports = { parseTable, checkRow, checkPlan, planLines, SHAPE, VERDICTS, COLUMNS, planRecordPath, recordPlan, planInForce, unplaced, verdictCounts, placementSummary, PLAN_DIR };
