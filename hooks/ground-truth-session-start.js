#!/usr/bin/env node
// ground-truth-session-start: SessionStart hook
//
// On session start, checks Ground Truth grounding status for the current project:
// 1. Counts grounded vs ungrounded catalogue entries
// 2. Lists Ground Truth docs with age
// 3. Flags MISALIGNED / NOT YET IMPLEMENTED invariants
// 4. Reports any boundaries without Ground Truth docs
//
// Injects a brief status summary so every session starts with grounding awareness.

const fs = require('fs');
const path = require('path');
const os = require('os');
const { resolveDirForRead, adoptSession, worktreeLinkNotice } = require('./anvi-paths.js');
// A linked worktree that skipped its links resolves nothing, which must not read as a project
// without knowledge (#553). Guarded like adoptSession: an older resolver lacks it.
const linkNotice = (dir) => (typeof worktreeLinkNotice === 'function' ? worktreeLinkNotice(dir) : null);
// The one catalogue reader. Required here for the same reason the injector requires
// it: the grammar of an entry and of its fields is one rule, and a second reader of
// either judges a different corpus while printing the same finding name.
const { parseEntries } = require('./currency.js');
const { formatPct } = require('./rate.js');
// The store checkpoint's failure record. Required defensively for the reason
// test/hook-install-imports.test.js exists: an install predating this module has no
// copy, and a hard require would take the whole banner down rather than lose one
// segment. A symlinked (dev) install resolves it out of the repo and is unaffected.
let readCheckpointFailure = null;
try { ({ readCheckpointFailure } = require('./anvi-harvest-lease.js')); } catch { /* older install: segment off */ }
// Where a session's start-of-session drift reading lives (#530). Guarded the same way.
let driftMarks = null;
try { driftMarks = require('./drift-mark.js'); } catch { /* older install: segment off */ }

// A REF field DECLARING that the entry is knowingly unanchored, as opposed to a body
// that MENTIONS the word. Case-sensitive and word-bounded; see the note at its use.
const DECLARES_UNGROUNDED = /\bUNGROUNDED\b/;

// One writer for this hook's only output channel, so the refusal path and the
// status path cannot drift into different shapes.
function emit(message) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: message },
  }));
}

// Size-triggered compaction threshold, in BYTES (anvi #139).
//
// ⚠ IT USED TO COUNT NEWLINES, and a newline count is not a size. Measured across
// the 60 catalogues in the store, density spans 42 to 423 bytes per line — a 10x
// range set purely by authoring style, since an entry written as one long prose
// line per field costs one line and an entry written as wrapped prose costs
// twenty. The two orderings genuinely cross, so no line threshold and no byte
// threshold can ever agree: anvi's own vyapti (281KB, 836 lines) is TWICE the
// size of struCode's krama (139KB, 1739 lines), and only the smaller one flagged.
// The framework project's most-read catalogue was the one the trigger could not
// see, which is the shape this fixes.
//
// THE VALUE IS CALIBRATED ON THE STORE, NOT DERIVED — like SNAPSHOT_CADENCE_DAYS
// below, it is a starting point to revisit. 200KB keeps the flagged population the
// same size as the old line trigger (22 of 60 catalogues) while correcting which
// 22: anvi's and sonicPiWeb's vyapti start flagging, struCode's krama and
// FilmPipeline's vyapti stop.
const COMPACTION_THRESHOLD_BYTES = 200 * 1024;

// ⚠ Bytes, not `String.length`. These catalogues carry emoji and Devanagari, so
// UTF-16 code units under-report the cost of reading the file by however much
// multi-byte text it contains — which is exactly the class of error this
// threshold was changed to stop making.
// Measure exactly, report roundly. Comparing a ROUNDED KB figure against the
// threshold would make the predicate fuzzy by up to half a KB in both directions,
// which is a smaller version of the same mistake: the number you display and the
// number you decide on are not the same number.
const sizeBytes = content => Buffer.byteLength(content, 'utf8');

// How long the catalogue-health series may go without a new snapshot before the
// banner says so. A STARTING GUESS, not a measurement (anvi #318): revisit it
// once there are enough snapshots to judge from.
const SNAPSHOT_CADENCE_DAYS = 7;

// Where the series lives. It measures every project in the store, so it is filed
// under the store's own project rather than under whichever project this session
// happens to be in — which is why this is not resolved through the per-project
// resolver. `scripts/catalogue-health.js` writes here; the two are asserted to
// agree by test/health-snapshot-banner.test.js, because a reader and a writer
// that each compute a path are a pair that can drift apart in silence.
function snapshotDir() {
  return path.join(os.homedir(), '.anvideck', 'projects', 'anvi', 'instances');
}

/**
 * The state of the snapshot series, as FOUR outcomes that must never be folded
 * together (anvi #318) — the same discipline the Compaction Log states above.
 *
 *   'current'    — a snapshot younger than the cadence. Say NOTHING: silence
 *                  while healthy is the whole design. A line that appears every
 *                  session reporting that things are fine is the standing count
 *                  this subsystem exists to avoid.
 *   'stale'      — the newest snapshot is older than the cadence. The one state
 *                  worth interrupting for, and one command clears it.
 *   'none'       — the directory is readable and holds no usable snapshot. The
 *                  series has not started.
 *   'unreadable' — the directory exists and could not be read. NOT the same as
 *                  empty: one says no snapshot was taken, the other says we
 *                  cannot tell. It must never render as "0 days" or as healthy.
 *
 * A fifth case renders as silence on purpose: with no store on this machine
 * there is no fleet to measure, so "no snapshot yet" would be a nag about a
 * feature the reader is not using rather than a gap they can close.
 *
 * ⚠ AGE COMES FROM THE FILENAME, NOT mtime. The series is kept in a git
 * repository, and a clone or a checkout stamps every file with the time it was
 * written locally — so mtime would report a freshly cloned store as current no
 * matter how old the series actually is. The date in the name is the identity
 * the series is built on and the only thing that survives being copied.
 */
// Midnight UTC for a `YYYY-MM-DD` string. Built from parts rather than by
// appending a time literal: the whole series is named and compared in UTC, and
// an appended `Z` timestamp reads as a catalogue index key to the source-hygiene
// guard, which is a check worth keeping un-widened for the sake of one string.
function utcDay(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function snapshotState(dir, today) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (err) {
    // A store that was never created is not a stale series — see above.
    if (err.code === 'ENOENT') {
      try { fs.readdirSync(path.join(os.homedir(), '.anvideck', 'projects')); }
      catch { return { kind: 'silent' }; }
      return { kind: 'none' };
    }
    return { kind: 'unreadable', code: err.code || 'unknown' };
  }
  const dates = names
    .map(n => /^health-(\d{4}-\d{2}-\d{2})\.json$/.exec(n))
    .filter(Boolean)
    .map(m => m[1])
    .sort();
  if (!dates.length) return { kind: 'none' };
  const newest = dates[dates.length - 1];
  const days = Math.floor((utcDay(today) - utcDay(newest)) / 86400000);
  if (days < SNAPSHOT_CADENCE_DAYS) return { kind: 'current', newest, days };
  return { kind: 'stale', newest, days };
}

// The series line, or '' while it is healthy. Silent while the series is healthy:
// the only states that speak are the ones a reader can act on, or the one where
// we cannot tell. MACHINE-WIDE, like the checkpoint banner — so it is computed
// before any per-project exit, not after one (anvi #516).
function healthSnapshotText() {
  const snap = snapshotState(snapshotDir(), new Date().toISOString().slice(0, 10));
  if (snap.kind === 'stale') {
    return `📅 HEALTH: newest catalogue-health snapshot is ${snap.days}d old` +
      ` (${snap.newest}, cadence ${SNAPSHOT_CADENCE_DAYS}d) — /anvi:currency --fleet`;
  }
  if (snap.kind === 'none') return '📅 HEALTH: no catalogue-health snapshot yet — /anvi:currency --fleet starts the series';
  if (snap.kind === 'unreadable') {
    return `📅 HEALTH: the snapshot directory could not be read (${snap.code})` +
      ' — whether the series is current is UNKNOWN, not fine';
  }
  return '';
}

/**
 * What a catalogue's Compaction Log actually says, as FOUR outcomes that must
 * never be folded together (anvi #313):
 *
 *   'no log section'   — the heading is absent, so nothing could ever have been
 *                        recorded here. 46 of the 57 catalogues in the store are
 *                        in this state, and reading their silence as "no pass has
 *                        run" is how a filed issue came to report zero recorded
 *                        compactions while two are recorded in full.
 *   'no pass recorded' — a log exists and is empty. THIS is the state that means
 *                        nobody has compacted, and it is worth distinguishing
 *                        from the one above precisely because they look alike.
 *   'last pass <date>' — at least one pass is recorded.
 *   'log unreadable'   — the heading is there and no row could be read from it.
 *                        Not emptiness: one says nothing happened, the other says
 *                        we cannot tell.
 *
 * ⚠ THE SECTION MUST BE BOUNDED BY THE NEXT HEADING. The log is documented as
 * living at the bottom of the file, and in 8 of the 11 catalogues that have one
 * it does not — entries were appended after it. Slicing from the log heading to
 * end-of-file would swallow those entries and match the dates inside them, so a
 * catalogue with no recorded pass would report one.
 */
function compactionState(content) {
  const m = /^## Compaction Log\b/m.exec(content);
  if (!m) return 'no log section';
  const rest = content.slice(m.index + m[0].length);
  const next = /^## /m.exec(rest);
  const section = next ? rest.slice(0, next.index) : rest;

  // A recorded pass is dated, either as a `### YYYY-MM-DD` heading or as the
  // first cell of a table row. Both forms occur in the store.
  const dates = (section.match(/^\s*(?:###\s*|\|\s*)(\d{4}-\d{2}-\d{2})/gm) || [])
    .map(l => (l.match(/\d{4}-\d{2}-\d{2}/) || [])[0])
    .filter(Boolean)
    .sort();
  if (dates.length) return `last pass ${dates[dates.length - 1]}`;
  if (/\(none yet\)/.test(section)) return 'no pass recorded';
  return 'log unreadable';
}

// The store checkpoint's failure as one banner segment, or null while the backstop is
// healthy. The Stop hook that discovers the failure has no channel into its own session —
// nothing it emits reaches the transcript the model reads — so this is the read side of
// that write, and without it the record is a file nobody opens.
//
// ⚠ IT DESCRIBES THE MACHINE, NOT THE PROJECT. The checkpoint commits the whole store, so
// the answer cannot depend on which directory the session opened in. It is read BEFORE the
// handler's project-shaped early exits (a refused binding, a catalogue with no entries yet)
// for that reason: behind them, a fresh or unbound project — where the store is least
// likely to be healthy — was exactly where nothing was said (anvi #428).
function checkpointFailureText() {
  if (!readCheckpointFailure) return null;
  const f = readCheckpointFailure();
  if (!f) return null;
  const mins = Math.max(1, Math.round((Date.now() - f.lastAt) / 60000));
  // "Since" is the first failure and "last" is the most recent, and both are printed: one
  // failure an hour ago and forty over three days are different situations that a single
  // timestamp reports identically.
  const ago = mins >= 1440 ? `${Math.floor(mins / 1440)}d ago` : mins >= 60 ? `${Math.floor(mins / 60)}h ago` : `${mins}m ago`;
  return `⛔ STORE CHECKPOINT FAILING: ${f.count}× since ${new Date(f.firstAt).toISOString().slice(0, 16).replace('T', ' ')}Z, last ${ago}` +
         ` — the durability backstop is not committing${f.detail ? `: ${f.detail}` : ''}`;
}

// The drift reading the wrap compares against (#530): each session ends with fewer drifted
// entries than it started with. The report takes about a minute on a large catalogue, so it
// is STARTED here, detached, and this hook only says which state the reading is in. A
// resumed or compacted session already has one, and keeps the reading it started with.
function driftGateScript() {
  for (const c of [path.join(__dirname, '..', 'scripts', 'drift-gate.js'),
                   path.join(os.homedir(), '.claude', 'anvi', 'scripts', 'drift-gate.js')])
    if (fs.existsSync(c)) return c;
  return null;
}
// The guard's installed copy (#682), named once per session so "what is running" is one read
// away. Silent where none is installed — every machine that never opted in — and machine-wide,
// like the health line, so it is said in every project. A copy anyone but root can write is
// said as such: it holds nothing against the agent.
function guardText() {
  let L;
  try { L = require('./structure-lock.js'); } catch { return ''; }
  const v = L.installedGuard();
  if (!v || typeof v.commit !== 'string') return '';
  let note = '';
  try {
    const st = fs.statSync(L.guardDir());
    if (st.uid !== 0) note = ' — NOT root-owned, so it holds nothing';
  } catch { /* read above; gone since */ }
  // The node it runs on (#685): a guard on a node the user can replace holds nothing either.
  const node = L.notRootOwned(L.lockedNode()) ? 'NO root-owned node of its own, so the owner\'s commands cannot run' : `on node ${L.lockedNodeVersion() || '(version unrecorded)'}`;
  return `🔒 GUARD: installed copy ${v.commit.slice(0, 12)} (${String(v.installed).slice(0, 10)})${note} · ${node}`;
}

// Which of the registrar's hooks this machine actually registers (#836). A hook added to the list
// reaches a machine only when the installer runs again, and on a dev install a merge changes
// nothing else that would say so — the after-shell check went unregistered for a month. Said in
// every session, the count included when nothing is missing, so a clean line reads as checked.
// Silent only where no anvi hook is in the user settings at all: then no harness ran this hook,
// since this hook is one of them, and it was run by hand (as every banner test does).
function registrarScript() {
  for (const c of [path.join(__dirname, '..', 'scripts', 'register-hooks.cjs'),
                   path.join(os.homedir(), '.claude', 'anvi', 'scripts', 'register-hooks.cjs')])
    if (fs.existsSync(c)) return c;
  return null;
}
function hooksText() {
  const script = registrarScript();
  if (!script) return '🪝 HOOKS: NOT CHECKED — register-hooks.cjs not found beside this hook or in ~/.claude/anvi/scripts';
  let RH, settings;
  try { RH = require(script); } catch (e) { return `🪝 HOOKS: NOT CHECKED — the registrar could not load (${e.message})`; }
  try { settings = RH.load(); } catch (e) { return `🪝 HOOKS: NOT CHECKED — ${RH.SETTINGS} could not be parsed (${e.message})`; }
  let managed;
  try { managed = RH.managedFiles(); } catch (e) { return `🪝 HOOKS: NOT CHECKED — admin settings could not be read (${e.message})`; }
  const g = RH.registrationGaps(settings, managed.files);
  if (g.viaUser === 0) return '';
  const present = g.viaUser + g.viaAdmin;
  let t = `🪝 HOOKS: ${present} of ${g.rows} registrations present (${g.viaUser} in user settings, ${g.viaAdmin} in admin settings)`;
  if (g.missing.length) t += ` — MISSING ${g.missing.length}: ${g.missing.join(', ')}`;
  if (g.dangling.length) t += ` — REGISTERED WITH NO FILE ${g.dangling.length}: ${g.dangling.join(', ')}`;
  if (g.missing.length || g.dangling.length) t += ' — re-run the installer (./install.sh --sync in a dev checkout)';
  return t;
}

function driftStartText(session, cwd) {
  if (!driftMarks) return null;
  const got = driftMarks.readMark(session);
  if (got.error) return `DRIFT at start: NOT RECORDED — ${got.error}`;
  if (got.mark) {
    const m = got.mark;
    if (m.state === 'measured') return `DRIFT at start: ${m.drifted} of ${m.primaries} primary entries drifted — the wrap must end below it`;
    if (m.state === 'unmeasured') return `DRIFT at start: NOT MEASURED — ${m.reason}`;
    return `DRIFT at start: still being read (since ${String(m.started).slice(11, 16)}Z)`;
  }
  const gate = driftGateScript();
  if (!gate) return 'DRIFT at start: NOT RECORDED — drift-gate.js not found beside this hook or in ~/.claude/anvi/scripts';
  try {
    const { spawn } = require('child_process');
    const child = spawn(process.execPath, [gate, '--mark', session, cwd], { cwd, detached: true, stdio: 'ignore' });
    // A spawn that fails does so as an EVENT, after this returns; unheard, it throws and takes
    // the whole banner down. The wrap then finds no reading and says so.
    child.on('error', () => {});
    child.unref();
  } catch (e) {
    return `DRIFT at start: NOT RECORDED — the reading could not be started (${e.message})`;
  }
  return 'DRIFT at start: being read in the background — the wrap compares against it';
}

// What this run costs, one row per run (#527). Guarded like any shared module: a
// missing meter on a skewed install must cost the measurement, never the hook.
let meter = null;
try { meter = require('./hook-meter.js'); meter.start('ground-truth-session-start.js', 'SessionStart'); } catch (_) { meter = null; }
const stdinTimeout = setTimeout(() => process.exit(0), 5000);

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => input += chunk);
process.stdin.on('end', () => {
  clearTimeout(stdinTimeout);
  try {
    const data = JSON.parse(input);
    // A hook is a process per event, so the resolver dedupes its explanations
    // against a Set that is always empty unless it knows the session. Guarded:
    // an install whose resolver predates this export must degrade to
    // per-process, not die silently inside a hook — the catch below exits 0
    // either way, which would read as a hook with nothing to say.
    if (adoptSession) adoptSession(data.session_id);
    if (meter) meter.session(data.session_id);
    const cwd = data.cwd || process.cwd();
    // Before any exit below — see checkpointFailureText. The health series is
    // machine-wide for the same reason, so it is read here too (anvi #516, #522).
    const failing = checkpointFailureText();
    const health = [healthSnapshotText(), guardText(), hooksText()].filter(Boolean).join(' | ');

    // Find .anvi/ directory — shared resolver spans both layouts
    const anvi = resolveDirForRead(cwd, '.anvi');
    const anviDir = anvi.dir;
    if (!anviDir) {
      // Exiting silently is right for "not an anvi project" and WRONG for a
      // refusal. Both used to arrive as the same null, so a project whose
      // knowledge is being withheld looked, in the transcript, exactly like a
      // project that never had any — and the one signal that would prompt
      // someone to fix the binding was the signal that disappeared.
      //
      // A directory that is not an anvi project stays silent even while the store is
      // failing: this hook says nothing outside anvi projects, and a repository that
      // never opted in is not where to start.
      if (anvi.refused) {
        const news = [failing, health].filter(Boolean).map(t => ` | ${t}`).join('');
        emit(`ANVI: catalogues are NOT being served here — ${anvi.notice}${news}`);
      } else {
        const links = linkNotice(cwd);
        if (links) emit([links, failing, health].filter(Boolean).join('\n'));
      }
      process.exit(0);
    }

    // Count grounded vs ungrounded entries across all catalogues
    let grounded = 0;
    let ungrounded = 0;
    const ungroundedList = [];
    const oversized = []; // catalogues past the byte threshold, each with its log state

    for (const cat of ['hetvabhasa.md', 'vyapti.md', 'krama.md']) {
      const catPath = path.join(anviDir, cat);
      if (!fs.existsSync(catPath)) continue;
      const content = fs.readFileSync(catPath, 'utf8');

      const bytes = sizeBytes(content);
      if (bytes > COMPACTION_THRESHOLD_BYTES) {
        const kb = Math.round(bytes / 1024);
        oversized.push(`${cat.replace('.md', '')} (${kb}KB, ${compactionState(content)})`);
      }

      // ⚠ ONE PARSER, AND IT IS NOT THIS ONE. Splitting on `/^## ([A-Z]+\d+)/m` was a
      // third reader of a grammar `hooks/currency.js` already owns: it saw only
      // level-2 headings, so a level-3 entry or a slash-joined id was invisible to
      // the count while being live everywhere else.
      for (const entry of parseEntries(content)) {
        // Skip universal entries (U1, UV1, UK1 etc)
        if (/^U[A-Z]?\d+$/.test(entry.id)) continue;
        // AN ADDENDUM IS NOT A SECOND ENTRY. A later occurrence of an id is a dated
        // continuation of the first: it inherits the primary's evidence and normally
        // does not repeat the REF. Counting it separately would both inflate the
        // denominator and report the parent's own citation as missing — this very
        // defect, one level along. This project's own krama carries the live
        // instance: a level-3 ADDENDUM under a level-2 primary that cites three files.
        if (entry.occurrence > 1) continue;
        // ⚠ ASK THE FIELD, NOT THE DOCUMENT (anvi #393). `body.includes('UNGROUNDED')`
        // read a QUOTATION of the declaration as the declaration, so the entry whose
        // subject IS this predicate was reported as having no citation while carrying
        // one. The word is a field value, so it is read off the field. The companion
        // half, `body.includes('**REF:**')`, asked a field question by scanning prose
        // and counted an empty `**REF:**` as a citation; `refField` is undefined for
        // both "no field" and "field with no value", which is the honest answer.
        //
        // Case-SENSITIVE, word-bounded, and deliberately NOT anchored to the start of
        // the field. Both halves are measured over the store's 60 catalogues rather
        // than chosen: of 870 REF fields naming the word, 827 open with it and 43
        // close with it ("… turbo.json build outputs. UNGROUNDED."), so anchoring
        // would silently re-grade 43 authors' declarations as grounded — and all 870
        // are declarations, while the prose that caused this bug ("the grounded/
        // ungrounded predicate") is lowercase and lives in the body, not the field.
        //
        // The residue, stated rather than hidden: a REF that QUOTED the word in
        // uppercase would still be misread. None exists among the 4,064 fields that
        // carry a value, and narrowing further would cost the trailing form above.
        const ref = entry.refField;
        if (ref && !DECLARES_UNGROUNDED.test(ref)) {
          grounded++;
        } else {
          ungrounded++;
          if (entry.title) ungroundedList.push(`${entry.id}: ${entry.title.trim().substring(0, 50)}`);
        }
      }
    }

    const total = grounded + ungrounded;
    // No project-specific entries yet: nothing to measure, but machine-wide news is still news.
    if (total === 0) {
      const news = [failing, health].filter(Boolean).join(' | ');
      if (news) emit(news);
      process.exit(0);
    }

    // Find Ground Truth docs — shared resolver spans both layouts.
    // Reachable while the catalogues above ARE served: a project-local `.anvi`
    // resolves without touching the store, and its reference area still lands
    // there. So this kind gets its own verdict, not the previous one's.
    const ref = resolveDirForRead(cwd, 'ref');
    const refDir = ref.dir;
    let gtDocs = [];
    if (refDir) {
      gtDocs = fs.readdirSync(refDir)
        .filter(f => f.startsWith('GROUND_TRUTH_') && f.endsWith('.md') && f !== 'GROUND_TRUTH_META_PROMPT.md')
        .map(f => {
          const stat = fs.statSync(path.join(refDir, f));
          const ageMs = Date.now() - stat.mtimeMs;
          const ageDays = Math.floor(ageMs / (1000 * 60 * 60 * 24));
          return { name: f, ageDays };
        });
    }

    // Check for MISALIGNED / NOT YET IMPLEMENTED invariants
    const vyaptiPath = path.join(anviDir, 'vyapti.md');
    const gaps = [];
    if (fs.existsSync(vyaptiPath)) {
      const vyapti = fs.readFileSync(vyaptiPath, 'utf8');
      const misaligned = vyapti.match(/## (SV\d+:[^\n]*(?:MISALIGNED|NOT YET IMPLEMENTED))/g);
      if (misaligned) {
        for (const m of misaligned) {
          gaps.push(m.replace(/^## /, ''));
        }
      }
    }

    // Build message
    // 100% is reserved for an actual 100%: this same line names the exception when
    // there is one, and `294/295 … (100%)` beside a named ungrounded entry is the
    // banner contradicting itself. Shared rule, because two other reports rounded the
    // same failure away in two other ways — see hooks/rate.js.
    const pct = formatPct(grounded, total, { absent: 'no denominator' });
    let message = `GROUNDING: ${grounded}/${total} entries grounded (${pct})`;

    // FIRST after the headline, because it is the only segment that reports something
    // BROKEN rather than something measured — the store's durability backstop has
    // stopped committing and nothing else in the session will say so.
    if (failing) message += ` | ${failing}`;

    if (gtDocs.length > 0) {
      message += ` | GT docs: ${gtDocs.map(d => `${d.name.replace('GROUND_TRUTH_', '').replace('.md', '')}${d.ageDays > 7 ? ' ('+d.ageDays+'d old)' : ''}`).join(', ')}`;
    } else if (ref.refused) {
      // NOT "none found". /anvi:ground creates ref/sources/ under the store
      // project addressed by this directory's name — the exact write this
      // refusal exists to prevent. Naming it as a remedy here would route the
      // reader around the guard.
      message += ` | Ground Truth docs NOT SERVED — ${ref.notice}`;
    } else {
      // In a worktree that did not link its main checkout's `ref`, /anvi:ground would create a
      // reference area under a store project named after the WORKTREE — the link is the remedy.
      const links = linkNotice(cwd);
      message += links ? ` | ${links}` : ' | NO Ground Truth docs — consider /anvi:ground';
    }

    if (gaps.length > 0) {
      message += ` | Gaps: ${gaps.join('; ')}`;
    }

    if (oversized.length > 0) {
      // Names a command rather than a section. The previous text sent the reader to
      // the Compaction Log, which does not exist in 46 of the 57 catalogues in the
      // store — a banner that fires every session and points at nothing is how a
      // banner stops being read. Every recorded pass so far — MoGraph-DSL 2026-07-30
      // and anvi 2026-09-03, four catalogue records between them — concluded the
      // threshold had fired on live grounded knowledge and that the real finding was
      // reference drift, so drift is what this points at. Removal stays human-invoked.
      //
      // ⚠ THE WORDING DELIBERATELY CARRIES NO TALLY (anvi #375). It used to say "the one
      // recorded pass", which was true when written and was falsified by the act of
      // taking the advice: recording a second pass made the sentence wrong while making
      // the advice it gives BETTER supported. A message that counts instances expires
      // whenever an instance is added, and the thing that adds one is usually the thing
      // the message asked for.
      message += ` | 🗜️ COMPACT: ${oversized.join(', ')} past ${COMPACTION_THRESHOLD_BYTES / 1024}KB` +
        ` — run /anvi:currency first (every recorded pass so far found drift, not bloat); removal stays human-invoked`;
    }

    const drift = driftStartText(data.session_id, cwd);
    if (drift) message += ` | ${drift}`;

    if (health) message += ` | ${health}`;

    if (ungrounded > 0 && ungroundedList.length <= 3) {
      message += ` | Ungrounded: ${ungroundedList.join('; ')}`;
    } else if (ungrounded > 0) {
      message += ` | ${ungrounded} ungrounded entries`;
    }

    emit(message);
  } catch (e) {
    process.exit(0);
  }
});
