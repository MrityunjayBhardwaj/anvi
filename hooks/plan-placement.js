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
//            function, export or module state of it; for extend, a file the design declares a
//            component's entrance may be named alone (#834). new: a component of the design (the
//            area the new home sits in), best with its file: <component> (<file>) or
//            <component> (<file>#<name>) (#834)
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
//   · new: the home is a component of the design; a named file sits in that component, and a
//     named name is not one the file already defines (that is extend or reuse)
//   · a file named without its symbol: refused with what to write instead (its one symbol, the
//     symbols it has, or `new <component> (<file>)`); a declared entrance: confirmed, extend only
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
//   placed by a row     a row naming <the file>#<the name> (a new row's name too); a new row naming
//                       <the file> alone; a new row naming only the file's component (that places
//                       every export in the component — the reason a new row should name its file)
//   at an entrance      also by any row that places the name, and by an extend row naming the
//                       entrance alone (#834). Re-exports with a specifier (export { x } from './y')
//                       are not read as exports (exportsOf), so a barrel of them is never told
//   a new file          placed by any row whose home is in that file, or a new row naming only its
//                       component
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
  '| <a verb over the project\'s nouns> | extend / reuse / new | <file>#<name>; for new, <component> (<file>) | <ledger ids, comma-separated, or -> | why it owns the job (extend); the candidates rejected and why (new) |',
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

// What a row's home names (#834). new: `<component>`, or `<component> (<file>)`, or
// `<component> (<file>#<name>)` — the area, and where in it the new home goes. extend / reuse:
// `<file>#<name>`, or `<file>` alone (accepted for extend only when the design declares that file a
// component's entrance). { form: 'component' | 'file' | 'symbol' | 'bad', component?, file?, name? }
function homeParts(row) {
  const home = String(row.home || '').trim();
  if (String(row.verdict || '').toLowerCase() === 'new') {
    const m = /^([^\s()#`]+)\s*\(\s*`?([^\s()#`]+)(?:#([^\s()#`]+))?`?\s*\)$/.exec(home);
    return m ? { form: 'file', component: m[1], file: m[2], name: m[3] || null } : { form: 'component', component: home, file: null, name: null };
  }
  const m = /^([^#\s]+)#([^#\s]+)$/.exec(home);
  if (m) return { form: 'symbol', file: m[1], name: m[2] };
  if (/^[^#\s()]+\.[A-Za-z0-9]+$/.test(home)) return { form: 'file', file: home, name: null };
  return { form: 'bad', file: null, name: null };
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
  let homeComponent = null, homeId = null, homeFile = null, newFile = false;
  // The component whose declared entrance (design `entrance.files`, relative to the root) is `file`.
  const entranceOf = file => {
    if (typeof look.rootRel !== 'function' || !look.inProgram(file)) return null;
    const c = look.componentOf(file), e = design && design.components && design.components[c] && design.components[c].entrance;
    return e && Array.isArray(e.files) && e.files.map(String).includes(look.rootRel(file)) ? c : null;
  };
  // What to write instead, for a file named without a symbol (or with one it lacks).
  const suggest = (file, verdict) => {
    const out = [];
    const ent = entranceOf(file);
    // An entrance is answered with its own shape alone: its symbols are re-exports, never the job's home.
    if (ent && verdict === 'extend') return ` — ${file} is ${ent}'s entrance in the design: name the file alone, extend ${file}`;
    const names = look.inProgram(file) && typeof look.symbolsOf === 'function' ? look.symbolsOf(file) : [];
    if (names.length === 1) out.push(`it defines one top-level symbol: write ${file}#${names[0]}`);
    else if (names.length > 1) out.push(`name one of its top-level symbols: ${names.slice(0, 6).join(', ')}${names.length > 6 ? `, … (${names.length})` : ''}`);
    const c = look.inProgram(file) ? look.componentOf(file) : null;
    if (c && c !== '(unmapped)') out.push(`to add a new symbol to it, write new ${c} (${file})`);
    return out.length ? ` — ${out.join('; ')}` : '';
  };

  if (!row.job) refusals.push('the job is empty: name the job as a verb over the project\'s nouns');
  if (!VERDICTS.includes(verdict)) {
    refusals.push(`the verdict is ${row.verdict ? JSON.stringify(row.verdict) : 'empty'}: write exactly one of extend, reuse, new`);
  } else if (verdict === 'new') {
    const h = homeParts(row);
    if (!comps.includes(h.component)) refusals.push(`the home ${row.home ? JSON.stringify(row.home) : '(empty)'} is not a component of the design: a new home names the area it sits in, one of ${comps.join(', ')} — optionally with its file, as <component> (<file>) or <component> (<file>#<name>)`);
    else if (h.form === 'component') {
      homeComponent = h.component;
      notes.push(`names no file: at edit time this row places every export added anywhere in ${h.component}; write ${h.component} (<file>) to place only that file`);
    } else {
      const fileComp = look.componentOf(h.file);
      if (fileComp !== h.component) refusals.push(`the new home's file ${h.file} sits in ${fileComp === '(unmapped)' || fileComp == null ? 'no component of the design' : fileComp}, not ${h.component}: name a file under ${h.component}, or the component ${fileComp && fileComp !== '(unmapped)' ? fileComp : 'the file belongs to'}`);
      else {
        homeComponent = h.component; homeFile = h.file; newFile = true;
        if (h.name && look.inProgram(h.file)) {
          const s = look.symbol(h.file, h.name);
          if (s.found) refusals.push(`${h.file} already defines ${h.name} (${s.how}): a new home is a name the code does not have — write extend or reuse ${h.file}#${h.name}`);
        }
        notes.push(`the new home goes in ${h.file}${h.name ? `, as ${h.name}` : ''}${look.inProgram(h.file) ? ' (the file exists)' : ' (a new file)'}`);
      }
    }
    if (!row.reason) refusals.push('a new home has no reason: name the candidates rejected and why');
  } else {
    const h = homeParts(row);
    const ent = h.file ? entranceOf(h.file) : null;
    if (h.form === 'file' && verdict === 'extend' && ent) {
      // An entrance the design declares (#695, #834): the file is the job's home; the names it
      // re-exports are placed by the rows that place them, so it names no symbol of its own.
      homeComponent = ent; homeFile = h.file;
      notes.push(`${h.file} is ${ent}'s entrance in the design: a re-export added there is placed by the row that places that name`);
    } else if (h.form !== 'symbol') refusals.push(`the home ${row.home ? JSON.stringify(row.home) : '(empty)'} is not <file>#<name>: ${verdict} names the existing symbol${h.form === 'file' ? suggest(h.file, verdict) : ''}`);
    else {
      const { file, name } = h;
      homeId = `${file}#${name}`;
      if (!look.inProgram(file)) notChecked.push(`${file} is not in the program, so ${name} could not be looked for`);
      else {
        homeComponent = look.componentOf(file);
        homeFile = file;
        if (name.includes('.')) notChecked.push(`${name} is a member; the index reads top-level symbols only, so it could not be looked for`);
        else {
          const s = look.symbol(file, name);
          if (!s.found) refusals.push(`${file} defines no top-level function, export or module state named ${name}${suggest(file, verdict)}`);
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
    if (verdict === 'new' && !newFile) {
      ledger.push({ id, says: `owned by ${where}${via}; the scope was not compared — the row names no file` });
      notChecked.push(`${id} is owned by ${r.owner} only under ${scope.join(', ')}, and the row names no file to compare: write ${homeComponent} (<a file under ${scope.join(' or ')}>)`);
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
    out.push(`  ${r.status} — ${r.job || '(no job)'} · ${r.verdict || '(no verdict)'} ${r.home || '(no home)'}${r.homeComponent && r.homeComponent !== r.home ? ` — in ${r.homeComponent}` : ''} · line ${r.line}`);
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
// `entrance`: the file is its component's declared entrance, so a name re-exported there is placed
// by any row that places that name (#834).
function unplaced(rows, { rel, component, added, isNew, entrance = false }) {
  const live = rows.filter(r => VERDICTS.includes(String(r.verdict).toLowerCase())).map(r => ({ v: String(r.verdict).toLowerCase(), h: homeParts(r) }));
  const whole = component !== undefined && live.some(x => x.v === 'new' && x.h.form === 'component' && x.h.component === component);
  const file = live.some(x => x.h.file === rel && !x.h.name && (x.v === 'new' || (x.v === 'extend' && entrance)));
  const names = new Set(live.filter(x => x.h.file === rel && x.h.name).map(x => x.h.name));
  const anywhere = new Set(entrance ? live.filter(x => x.h.name).map(x => x.h.name) : []);
  const out = added.filter(n => !whole && !file && !names.has(n) && !anywhere.has(n)).map(name => ({ name }));
  if (isNew && !added.length && !whole && !file && !names.size) out.push({ name: null });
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

module.exports = { parseTable, homeParts, checkRow, checkPlan, planLines, SHAPE, VERDICTS, COLUMNS, planRecordPath, recordPlan, planInForce, unplaced, verdictCounts, placementSummary, PLAN_DIR };
