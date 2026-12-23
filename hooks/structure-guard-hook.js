#!/usr/bin/env node
// structure-guard-hook.js — PreToolUse:Write|Edit (MultiEdit registered, not judged). Refuse an edit that adds an import eroding
// a registered package's declared structure, BEFORE the write lands (issue #443).
//
// ENFORCING: it may refuse a tool call. Everything below is shaped by what that costs.
//
// INERT UNLESS ASKED. Hooks on this machine are global — they run in every session, in every
// project. This one does nothing unless `~/.claude/structure-guard.json` — or the root-owned lock
// directory (#680, hooks/structure-lock.js) — names the package the edited file belongs to, and
// with no registry at all it exits before loading anything else.
// "Belongs to" includes the same package in any git worktree of the registered repository (#546):
// judged against the same design and baseline, with a graph cache of its own.
//
// WHAT IT REFUSES. The edited file's content is rebuilt as the edit proposes it — a Write's
// `content`, or an Edit's `old_string` → `new_string` applied to the file on disk — and the
// package's graph is rebuilt around it (`structure-graph.js`) and judged (`structure-rules.js`)
// against the package's stored baseline. Only a NEW violation whose edge STARTS in the edited
// file is refused: that is the edit that can fix it. A distant edge made redundant by this one
// is not this edit's to answer for. And NEW means added by this edit (#544): a violation already
// on disk that the baseline lacks — landed through Bash, a pull, a hand edit — is said once per
// session, never refused, because refusing it would refuse an edit that did not add it.
// A SECOND JUDGE (#600): a package may also register a check of its own, and set it to refuse.
// Then an edit adding a reach the project's exception list does not allow, or touching the check's
// own files without the user's go, is refused as well — see THE PROJECT'S OWN CHECK below.
//
// WHAT IT NEVER DOES: BLOCK ON ITS OWN IGNORANCE. An edit shape it does not recognise, an Edit
// whose `old_string` does not match exactly once (the tool will refuse that itself), a package
// with no TypeScript 5, a graph that reads as unmeasured, or a crash — each ALLOWS the edit. But
// allowing silently would make a guard that has stopped guarding look exactly like one with
// nothing to refuse, so each of those says so ONCE PER SESSION. The once is a marker file keyed
// by session, not a flag in memory: a hook is a new process per call, so in-process state would
// repeat the notice on every edit.
//
// WHAT IT CANNOT SEE. Only Write and Edit tool calls are judged (MultiEdit is said, not judged). A file changed through Bash (a
// heredoc, `sed -i`, `cp`, `git checkout`), by another program or by hand is never judged here;
// a shell write is judged right after it lands and said in the same turn by structure-bash-hook.js
// (#744), a merge carrying one is refused by structure-merge-hook.js (#667), and the report over the
// package counts what lands by a door no hook sees. A stated blind spot, not a bypass:
// the refusal tells the agent a deliberate edge is the user's decision.
//
// PAYLOAD, OBSERVED (Claude Code 2.1.270): Edit `tool_input` is `file_path`, `old_string`,
// `new_string`, `replace_all` (a boolean, present even when unset); Write is `file_path`,
// `content`. MultiEdit was not an offered tool on that version, nor on 2.1.282 (init record of
// a clean session, 2026-09-25) — so its shape has never been seen, and it is NOT judged (#533).
// It stays in the matcher because that matcher is shared with the injector (see the registrar);
// a MultiEdit in a registered package is reported NOT MEASURED, never passed as "not an edit".
//
// Registry: { "packages": [ { "dir": "<abs package dir>", "design": "<abs design.json>",
//                             "baseline": "<abs baseline.json>", "cache"?: "<abs path>",
//                             "extractor"?: "<abs module exporting create(pkgDir, entry)>",
//                             "designId"?: "<the design id it was armed under, #535>" } ] }

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const LOCK = require('./structure-lock.js');
// The user's registry. What the hook judges by is LOCK.registryInForce(): this, plus any package
// locked where only the owner can change it (#680).
const REGISTRY = LOCK.userRegistry();
const STATE_DIR = path.join(os.homedir(), '.claude', 'structure-guard-cache');
const LOG = path.join(STATE_DIR, 'errors.log');

// A path as the file system stores it: symlinks followed AND the stored letter case (#660). On a
// file system that ignores case (the macOS default) `fs.realpathSync` keeps the case it was given,
// so the same file reached as `packages/EDITOR/…` compared unequal to its registered directory —
// the edit belonged to "no registered package" and passed with no record — and a check's own file
// in another case was not recognised as one. The native call returns the stored name.
function stored(p) {
  try { return fs.realpathSync.native(p); } catch { return fs.realpathSync(p); }
}

// The existing part of a path, resolved through symlinks, with the rest re-attached — a Write
// may name a file (and directories) that do not exist yet.
function realNear(p) {
  let head = path.resolve(p);
  const tail = [];
  while (!fs.existsSync(head)) {
    const up = path.dirname(head);
    if (up === head) break;
    tail.unshift(path.basename(head));
    head = up;
  }
  try { head = stored(head); } catch { /* keep as resolved */ }
  return path.join(head, ...tail);
}

// WHICH REPOSITORY A CHECKOUT BELONGS TO is the shared resolver's question (#555), not this
// hook's: `anvi-paths.js` `repositoryOf` reads `.git` the way git's own setup does and also
// checks git's back-pointer, so a `.git` file that claims a worktree record git never made for
// that directory names no repository. This hook once had its own copy without that check, and
// it would have guarded — and could have refused edits in — a checkout git does not recognise.
// Loaded only when a path could be another checkout of an armed package: it costs about as much
// as this whole hook, and edits in unrelated projects never need it.
// Like every hook that loads the shared module, it adopts the session when it does, so anything
// the module says once is said once per session rather than once per edit.
let sharedPaths = null;
let sessionId = null;
function adoptSessionOf(payload) { sessionId = payload && payload.session_id; }
function repositoryOf(root) {
  if (!sharedPaths) {
    sharedPaths = require('./anvi-paths.js');
    sharedPaths.adoptSession(sessionId);
  }
  return sharedPaths.repositoryOf(root);
}

// The nearest ancestor of `dir` holding a `.git` — found without reading it. As in git, the
// nearest one decides: one that names no repository is not walked past to an outer one.
function gitRootOf(dir) {
  for (let d = dir; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    if (path.dirname(d) === d) return null;
  }
}

// The checkout containing `dir` and its repository (git's common directory), or null.
function checkoutOf(dir) {
  const root = gitRootOf(dir);
  const common = root && repositoryOf(root);
  return common ? { root, common } : null;
}

// Where a registered package's directory would sit in ANOTHER checkout of its repository (#546):
// the same path below the checkout's root. A git worktree is a different path on disk, so without
// this an armed package is guarded only in the one checkout it was registered from — and stave's
// work moved into a worktree the day it was armed. `gone: true` also accepts a checkout that no
// longer exists (a removed worktree, read from an old transcript), marked so, because the
// repository it belonged to can no longer be confirmed.
function checkoutMatch(target, dir, opts = {}) {
  if (target === dir || target.startsWith(dir + path.sep))
    return { dir, rel: path.relative(dir, target).split(path.sep).join('/'), checkout: 'registered' };
  const homeRoot = gitRootOf(dir);
  if (!homeRoot) return null;
  const inRepo = path.relative(homeRoot, dir);
  const tail = inRepo ? path.sep + inRepo + path.sep : null;
  // Each place the package's own path occurs in the target could be a checkout's root before it;
  // only the one that IS a checkout of the same repository counts.
  const roots = [];
  if (tail) for (let at = target.indexOf(tail); at > 0; at = target.indexOf(tail, at + 1)) roots.push(target.slice(0, at));
  else { const r = gitRootOf(path.dirname(target)); if (r) roots.push(r); }
  let home;
  for (const root of roots) {
    if (root === homeRoot) continue;
    const there = inRepo ? path.join(root, inRepo) : root;
    const rel = path.relative(there, target).split(path.sep).join('/');
    if (fs.existsSync(path.join(root, '.git'))) {
      if (home === undefined) home = repositoryOf(homeRoot);
      const repo = home && repositoryOf(root);
      if (repo && repo === home) return { dir: there, rel, checkout: 'worktree' };
      continue;
    }
    if (opts.gone && !fs.existsSync(root)) return { dir: there, rel, checkout: 'gone' };
  }
  return null;
}

// Which registered package owns this file? The deepest registered directory containing it — in
// the checkout it was registered from, or in another worktree of the same repository. A LOCKED
// entry that owns it wins over any user entry (#680): otherwise a user entry for a deeper
// directory, or for a worktree's copy, would take a locked package back out of the lock.
function packageFor(filePath, registry) {
  const target = realNear(filePath);
  const all = registry && Array.isArray(registry.packages) ? registry.packages : [];
  return deepest(target, all.filter(e => e && e[LOCK.LOCKED])) || deepest(target, all.filter(e => !(e && e[LOCK.LOCKED])));
}

function deepest(target, entries) {
  let best = null;
  for (const entry of entries) {
    if (!entry || typeof entry.dir !== 'string') continue;
    let dir;
    try { dir = stored(entry.dir); } catch { continue; }
    const hit = checkoutMatch(target, dir);
    if (!hit) continue;
    if (!best || hit.dir.length > best.dir.length) best = { entry, ...hit };
  }
  return best;
}

// The file as the edit would leave it, or null when this edit's shape cannot be judged.
// split/join, not String.replace: a replacement STRING expands `$&` and friends, and an edit
// that contains one would be judged against text the tool never writes.
function proposedContent(toolName, input, readFile) {
  if (!input || typeof input.file_path !== 'string') return null;
  if (toolName === 'Write') return typeof input.content === 'string' ? input.content : null;
  if (toolName !== 'Edit') return null;
  const { old_string: from, new_string: to } = input;
  if (typeof from !== 'string' || typeof to !== 'string' || from === '') return null;
  let current;
  try { current = readFile(input.file_path); } catch { return null; }
  if (input.replace_all === true) return current.includes(from) ? current.split(from).join(to) : null;
  const at = current.indexOf(from);
  if (at < 0 || current.indexOf(from, at + 1) >= 0) return null;
  return current.slice(0, at) + to + current.slice(at + from.length);
}

// The exact command that records this package's current graph as its baseline, built from the
// registry entry the hook judged against — so the remedy names the files that were actually used.
// Built beside the rules, shared with the report; required only on the paths that print it, so
// the no-registry fast path still loads nothing.
//
// ALWAYS THE REGISTERED CHECKOUT (#560), MEASURED AT THE DEFAULT BRANCH (#562). The command
// names the registered package, and the script measures that repository's default branch through
// `git archive` — never a working tree, whose branch and uncommitted files would otherwise be
// stored as the baseline. So every remedy that prints it says to run it after the merge.
function baselineCommand(pkgDir, entry, allowGrowth, worktree) {
  const cmd = require('./structure-rules.js').baselineCommand({
    script: '~/.claude/anvi/scripts/structure-guard.js', source: ['--package', pkgDir],
    design: entry.design, extractor: entry.extractor, baseline: entry.baseline, allowGrowth,
    lock: LOCK.lockDir(), real: p => { try { return fs.realpathSync(p); } catch { return p; } } });
  return worktreeNote(worktree) + `  ${cmd}`;
}

function worktreeNote(worktree) {
  return worktree
    ? `  (This edit is in a worktree, ${worktree}. The command measures the repository's default branch, not this ` +
      'branch, so run it only after the change has merged.)\n'
    : '';
}

// ORDER MATTERS in the last paragraph, observed: the baseline is written from the default branch
// (#562), so regenerating it while the edge is only proposed records nothing (and says "written"),
// and the same edit is refused again. A deliberate edge has to merge first — and landing it is not
// this edit's to do, because the only way past the refusal is around the guard.
//
// A DIVERGENCE HAS TWO REMEDIES (#554). The design is a model, and an edge it does not declare
// questions the model as much as the code: either the code should reach the component another
// way, or the design is missing an edge it should have. Offering only the first makes every
// refusal a request to work around the design, and a design nobody revises goes stale.
function refusalText(pkgName, rel, fresh, examined, pkgDir, entry, design, worktree) {
  const lines = fresh.map(f => `  · ${f.rule}: ${f.key}\n      ${f.detail}`);
  const pairs = [...new Set(fresh.filter(f => f.rule === 'divergence').map(f => f.pair))];
  const R = require('./structure-rules.js');
  const remedies = [];
  for (const pair of pairs) {
    const [from, to] = pair.split(' -> ');
    const may = R.allowedFrom(design, from);
    // Declaring the edge must itself be a design the guard accepts. When the design already leads
    // back from `to` to `from`, the new edge would close a cycle between components, and a design
    // with one is refused whole — so that remedy, followed literally, would stop all judging.
    const closes = R.designProblem({ ...design, allowed: [...(design.allowed || []), [from, to]] });
    const code = `  · divergence ${pair} — either change the code: ` + (may.length
      ? `${from} may import ${may.join(', ')}, so reach ${to} through one of those or move the code into a component that may depend on it;\n`
      : `${from} may import no other component, so move the code into a component that may depend on ${to};\n`);
    remedies.push(code + (closes
      ? `      or revise the design — but declaring ${pair} would close a cycle with the edges already declared (${closes.replace(/^.*form a cycle \(([^)]*)\).*$/, '$1')}). ` +
        'A cycle between components is a design question with three answers: invert one direction through a port or registry, ' +
        'extract what both need into a component of its own, or merge the two. That is the user\'s decision — ask them.'
      : `      or revise the design: if ${from} SHOULD depend on ${to}, add ["${from}", "${to}"] to "allowed" in ${entry.design}. ` +
        'That is the user\'s decision — ask them. It changes the design id, so the baseline is re-measured under it and the package re-armed.'));
  }
  if (fresh.some(f => f.rule === 'cycle')) remedies.push('  · cycle — break the loop; one of the two modules is doing the other\'s job');
  // A second toucher of an owned library (#710): the owner is named, and both remedies are given —
  // reach it through the owner, or the ledger is wrong and the owner changes. A grant is a ruling.
  for (const f of fresh.filter(x => x.rule === 'owner')) {
    const [from] = f.pair.split(' -> ');
    remedies.push(`  · owner ${f.package} — ${f.owner} owns it: either import what you need through ${f.owner}'s door ` +
      `(${from} ${R.allowedFrom(design, from).includes(f.owner) ? 'may already import' : 'would also need the design to allow it to import'} ${f.owner}), ` +
      `or revise the ledger: if ${from} should own ${f.package}, or it should have no single owner, change resources["${f.package}"] in ${entry.design}. ` +
      'That is the user\'s decision — ask them. It changes the design id, so the baseline is re-measured under it and the package re-armed.');
  }
  // Past a component's entrance (#695): through the entrance, or the entrance is wrong.
  for (const f of fresh.filter(x => x.rule === 'entrance')) {
    remedies.push(`  · entrance ${f.component} — import it through ${f.entrance.join(', ')}; if the name you need is not exported there, ` +
      `adding it is ${f.component}'s change to make. Or revise the design: if this file should be reachable from outside, ` +
      `change components["${f.component}"].entrance in ${entry.design}. That is the user's decision — ask them.`);
  }
  // A door or a tree's fields (#696): the owner does the work, or the ledger is wrong.
  for (const f of fresh.filter(x => x.rule === 'door' || x.rule === 'reads')) {
    remedies.push(`  · ${f.rule} ${f.row} — ${f.owner} owns it: ` + (f.rule === 'door'
      ? `the work that needs ${f.symbol} belongs in ${f.owner}; ask it for an operation that does it instead of reaching the door from here. `
      : `ask ${f.owner} for what you need instead of reading the field here; an existing count may only fall. `) +
      `Or revise the ledger: change resources["${f.row}"] in ${entry.design}. That is the user's decision — ask them.`);
  }
  // A read through a global (#801) is a reach, not an import: the file names no package.
  const what = fresh.every(f => f.rule === 'door' || f.rule === 'reads' || f.via) ? 'reach' : 'import';
  const plural = fresh.length === 1 ? what : what === 'reach' ? 'reaches' : 'imports';
  return `BLOCKED: this edit to ${rel} adds ${fresh.length} ${plural} that erode${fresh.length === 1 ? 's' : ''} ${pkgName}'s declared structure:\n` +
    lines.join('\n') + '\n' +
    // The design id is in the refusal itself (#536): refusals are counted per design version, and
    // the transcript is the only record a refusal leaves.
    `(judged under design ${R.designId(design)}, against its baseline over ${examined.modules} modules and ${examined.edges} edges)\n` +
    'Remedies:\n' + remedies.join('\n') + '\n' + exceptionText(fresh) + '\n' +
    baselineCommand(pkgDir, entry, true, worktree);
}

// THE ONE-IMPORT EXCEPTION, LAST (#558). Recording an import in the baseline keeps it while the
// design still says no, so it is not a third way of resolving the disagreement: it is a recorded
// exception to the design. It is listed after the two remedies that resolve it, and worded as what
// it is: narrower than declaring the arrow (one file-to-file import, not every file of one
// component reaching the other), which makes it the right tool for a deliberate, temporary
// exception such as a refactor in progress. For a file-level cycle the design has no arrow to
// declare, so there it is the only way to keep a deliberate one. A ledger finding (owner,
// entrance, door, reads) has no cycle in it and no arrow to compare against: its exception keeps
// one reach while the ledger still says no (#818). So the wording follows the rules actually in
// the refusal — the cycle sentence once followed every refusal without a divergence pair.
const LEDGER_RULES = ['owner', 'entrance', 'door', 'reads'];
function exceptionText(fresh) {
  const has = rule => fresh.some(f => f.rule === rule);
  const ledger = LEDGER_RULES.filter(has);
  const onlyReach = fresh.every(f => f.rule === 'door' || f.rule === 'reads');
  const noun = onlyReach ? 'reach' : 'import';
  const why = [];
  if (has('divergence'))
    why.push('Last, and narrower than revising the design: a ONE-IMPORT EXCEPTION. It keeps exactly this import, not the whole ' +
      'arrow, and records it in the baseline as a known exception while the design still says no.');
  else if (has('cycle'))
    why.push('If the cycle is deliberate, the only way to keep it is a ONE-IMPORT EXCEPTION: the design has no arrow to declare ' +
      'for a file-level cycle, so the import is recorded in the baseline as a known exception.');
  // An entrance lives in the design; the others in the ledger. A refusal with both names both.
  const entOnly = ledger.every(r => r === 'entrance'), entToo = ledger.includes('entrance') && !entOnly;
  const where = entOnly ? 'design' : entToo ? 'ledger or the design' : 'ledger';
  const whole = entOnly ? 'entrance' : entToo ? 'row or entrance' : 'row';
  if (ledger.length)
    why.push((why.length ? `For the ${ledger.join(', ')} finding${fresh.filter(f => ledger.includes(f.rule)).length === 1 ? '' : 's'}: ` : 'Last, ') +
      `narrower than revising the ${where}: a ONE-${noun.toUpperCase()} EXCEPTION. ` +
      `It keeps exactly this ${noun}, not the whole ${whole}, and records it in the baseline ` +
      `as a known exception while the ${where} still says no.`);
  return `${why.join(' ')} That is the user's decision — ask them. A baseline is measured from the repository's default branch, ` +
    `not the working tree, so running this before the ${noun} has merged there records nothing. Once the user has merged it, ` +
    'this records it (the growth is then recorded, not silent):';
}

// A repair the baseline still holds (#451). Said, never acted on: the baseline is a reviewed
// file, so the hook neither rewrites it nor refuses anything on its account. Without the
// notice, the violation coming back is grandfathered again and nobody is told.
function fixedText(pkgName, fixed, pkgDir, entry, worktree) {
  const one = fixed.length === 1;
  const shown = fixed.slice(0, 3).map(f => `${f.rule}: ${f.key}`).join('; ') + (fixed.length > 3 ? ` (+${fixed.length - 3} more)` : '');
  return `structure guard: ${fixed.length} violation${one ? '' : 's'} in ${pkgName} fixed since its baseline — ${shown}. ` +
    `The baseline still holds ${one ? 'it' : 'them'}, so if one comes back it is allowed in silence. Locking the repair in ` +
    'by regenerating the baseline is the user\'s decision — ask them. Once the repair has merged into the default branch, ' +
    'this does it:\n' +
    baselineCommand(pkgDir, entry, false, worktree);
}

// THE HOT-PATH NOTICE (#719). An edit whose file keeps or adds an import the design's manifest
// lists as measured hot. Never a refusal (ruling 3): the heat is a runtime fact, judged against
// its budget by the budget test at PR time; what the edit is told is the measured frequency, the
// budget and how to judge it. Once per session per edge — the condition its advice turns off is
// "this edge changed and nobody has judged it since", and that is the session's question, not
// each keystroke's. A reader who finds it wrong for the edit records that, so wrong fires are
// counted beside fires (`hot-paths.js wrong-fire`; the budget report prints both).
const HOT_TOOL = path.join(__dirname, '..', 'scripts', 'hot-paths.js');
function hotNoticeKind(h) {
  return 'hot-' + crypto.createHash('sha1').update(`${h.from} -> ${h.to}`).digest('hex').slice(0, 12);
}
function hotNoticeText(pkgName, h) {
  const heat = typeof h.frequency === 'number'
    ? `measured ${h.frequency} ${h.frequencyUnit} (${h.measured})`
    : `heat NOT YET MEASURED ("${h.measured}")`;
  const budget = typeof h.budget === 'number' ? `budget ${h.budget} ${h.unit}` : `budget not yet ruled (unit: ${h.unit})`;
  return `structure guard: HOT PATH (a notice, not a refusal) — ${pkgName}: ${h.from} -> ${h.to}, inside ${h.frame || 'a measured-hot path'}: ${heat}; ${budget}.`;
}
// What to do about it, said once per session beside the first hot notice: how the budget is
// judged, where the heat came from, and how to record a notice that was wrong for the edit.
function hotAdviceText(rows, pkgDir) {
  const h = rows[0];
  return `structure guard: about HOT PATH notices — the heat was measured by ${h.instrument}. Nothing here is judged by the shape of an import; ` +
    `the budget is judged at PR time against a profiler snapshot taken after the change: node ${HOT_TOOL} budget --design <design.json> --snapshot <snapshot.json> ` +
    `[--before <snapshot before the change>]. If a notice was wrong for the edit, record it so wrong fires are counted: node ${HOT_TOOL} wrong-fire --package ${pkgDir} ` +
    '--from <file> --to <file> --reason "<why>"';
}
// A fire, recorded beside the wrong fires readers record, so the report can print both. Apart
// from deciding: a log that cannot be written costs the count, never the edit.
function recordHotFires(stateDir, pkgDir, sessionId, rows) {
  if (!rows || !rows.length) return;
  const file = path.join(stateDir, 'hot-path-notices.jsonl');
  fs.mkdirSync(stateDir, { recursive: true });
  const ts = new Date().toISOString();
  fs.appendFileSync(file, rows.map(h => JSON.stringify({ ts, kind: 'fired', package: pkgDir, from: h.from, to: h.to, session: sessionId || null })).join('\n') + '\n');
}

// THE DUPLICATE NOTICE (#794, owner's ruling 2026-12-18). The refusal judges touches of owned
// resources; a copied function or a second registry imports nothing owned, so it is TOLD, never
// refused: a top-level name this edit adds that another component already defines, with its
// homes. The condition its advice turns off is the name being defined here: import it from its
// home, or name the different thing differently. Once per session per file and name. A reader who
// finds it wrong records that (`hot-paths.js wrong-fire --kind duplicate`), so wrong fires are
// counted beside fires.
function dupNoticeKind(rel, name) {
  return 'dup-' + crypto.createHash('sha1').update(`${rel}#${name}`).digest('hex').slice(0, 12);
}
// `shell` (#824): the after-shell pass says the same notice for a name a file gained on disk, which it
// cannot pin on one command; `worktree` names the checkout when it is not the registered one.
function dupNoticeText(pkgName, rel, d, pkgDir, { shell = false, worktree = null } = {}) {
  const homes = d.homes.slice(0, 3).map(h => `${h.file} (${h.component})`).join(', ') + (d.homes.length > 3 ? `, and ${d.homes.length - 3} more` : '');
  const where = `${rel}${d.component ? ` (${d.component})` : ''}`;
  const lead = shell
    ? `structure guard (after a shell command): DUPLICATE (a notice, not a refusal) — ${pkgName}${worktree ? ` (worktree ${worktree})` : ''}: ` +
      `${where} now defines ${d.name}, which it did not when the guard last read it (by this command, or by anything since)`
    : `structure guard: DUPLICATE (a notice, not a refusal) — ${pkgName}: this edit defines ${d.name} in ${where}`;
  return `${lead}, and ${d.homes.length === 1 ? 'it already has a home' : `${d.homes.length} other components already define it`}: ${homes}. ` +
    `If it is the same job, use it from its home instead of copying it; if it is a different thing, a different name keeps the two apart. ` +
    `If this notice is wrong for the edit, record it: node ${HOT_TOOL} wrong-fire --kind duplicate --package ${pkgDir} --file ${rel} --name ${d.name} --reason "<why>"`;
}
function recordDupFires(stateDir, pkgDir, sessionId, rel, dups) {
  if (!dups || !dups.length) return;
  const file = path.join(stateDir, 'duplicate-notices.jsonl');
  fs.mkdirSync(stateDir, { recursive: true });
  const ts = new Date().toISOString();
  fs.appendFileSync(file, dups.map(d => JSON.stringify({ ts, kind: 'fired', package: pkgDir, file: rel, name: d.name, homes: d.homes.map(h => h.file), session: sessionId || null })).join('\n') + '\n');
}

// AN EXPORT THE PLAN DID NOT PLACE (#649): told, never refused. The plan in force is the one the
// session last checked with `ownership-index.js --plan` (hooks/plan-placement.js); its table is
// re-read from the file on every edit, so adding the row turns the notice off at once. Silent with no
// plan in force. Once per session per file and name. Could not look (no exports in the graph, a table
// that cannot be read) is said once, never read as "placed". A reader who finds a notice wrong records
// it (`hot-paths.js wrong-fire --kind placement`), so wrong fires are counted beside fires.
const PLACEMENT_LOG = 'placement-notices.jsonl';
function placementNoticeKind(plan, rel, name) {
  return 'plan-' + crypto.createHash('sha1').update(`${plan}|${rel}#${name === null ? '(file)' : name}`).digest('hex').slice(0, 12);
}
function placementNoticeText(pkgName, rel, component, u, record, pkgDir) {
  const where = `${rel}${component ? ` (${component})` : ''}`;
  const g = record.gate || {};
  const candidate = g.open
    ? `the placer meets its floor (leave-one-out ${g.line}): ask it where this belongs with node ${path.join(__dirname, '..', 'scripts', 'ownership-index.js')} --plan … --task-files ${rel}`
    : `a candidate home is HELD — leave-one-out ${g.line || 'not recorded'}; none is offered until it meets the floor (#795)`;
  const what = u.name === null ? `this edit creates ${where}, and no row of the plan's placement table places anything in it`
    : `this edit adds the export ${u.name} to ${where}, and the plan's placement table does not place it`;
  return `structure guard: NOT IN THE PLAN (a notice, not a refusal) — ${pkgName}: ${what} (${record.plan}). ` +
    `Add it to the table with a reason, or move it into the home the table gives its job. ${candidate[0].toUpperCase()}${candidate.slice(1)}. ` +
    `If this notice is wrong for the edit, record it: node ${HOT_TOOL} wrong-fire --kind placement --package ${pkgDir} --file ${rel}${u.name === null ? '' : ` --name ${u.name}`} --reason "<why>"`;
}
function recordPlacementFires(stateDir, pkgDir, sessionId, rel, plan, items) {
  if (!items || !items.length) return;
  fs.mkdirSync(stateDir, { recursive: true });
  const ts = new Date().toISOString();
  fs.appendFileSync(path.join(stateDir, PLACEMENT_LOG), items.map(u => JSON.stringify({ ts, kind: 'fired', package: pkgDir, file: rel, name: u.name, plan, session: sessionId || null })).join('\n') + '\n');
}
// Every new export seen under a plan in force, placed or not, once per session per file and name
// (#650 --placement): the denominator of "the share of new symbols that were planned". The first
// sighting is what counts — an export written before its row was added reads as unplanned.
function placementSeenKind(plan, rel, name) {
  return 'plan-seen-' + crypto.createHash('sha1').update(`${plan}|${rel}#${name}`).digest('hex').slice(0, 12);
}
function recordPlacementSeen(stateDir, pkgDir, sessionId, rel, plan, seen) {
  if (!seen || !seen.length) return;
  fs.mkdirSync(stateDir, { recursive: true });
  const ts = new Date().toISOString();
  fs.appendFileSync(path.join(stateDir, PLACEMENT_LOG), seen.map(x => JSON.stringify({ ts, kind: 'seen', package: pkgDir, file: rel, name: x.name, placed: x.placed, plan, session: sessionId || null })).join('\n') + '\n');
}
// What the plan in force says about this edit: { notices, unplaced, plan } — empty when no plan is in
// force, or the plan is another package's.
function placementRead({ PP, stateDir, sessionId, owner, home, pkgName, design, graph, rel, readFile, R }) {
  const t0 = Date.now();
  const none = { notices: [], unplaced: [], plan: null, ms: 0 };
  const inForce = PP.planInForce(stateDir, sessionId, readFile);
  if (!inForce) return none;
  const real = p => { try { return fs.realpathSync(p); } catch { return p; } };
  const pkgs = new Set([real(owner.dir), real(owner.entry.dir)]);
  if (!pkgs.has(real(inForce.record.package))) return none;
  const plan = inForce.record.plan;
  const tag = 'plan-unread-' + crypto.createHash('sha1').update(`${plan}|${home}`).digest('hex').slice(0, 10);
  if (inForce.problem) return { ...none, plan, ms: Date.now() - t0, notices: [[tag, `structure guard: NOT MEASURED in ${pkgName} — the session's plan in force: ${inForce.problem}. An export the plan does not place is not being looked for; that is not "placed".`]] };
  if (!(graph.exported instanceof Map) || (!graph.proposedIsNew && !(graph.exportedBefore instanceof Set)))
    return { ...none, plan, ms: Date.now() - t0, notices: [[tag, `structure guard: NOT MEASURED in ${pkgName} — the graph carries no exports (an extractor that does not read them), so an export the plan does not place is not being looked for; that is not "placed".`]] };
  const before = graph.proposedIsNew ? new Set() : graph.exportedBefore;
  const added = [...(graph.exported.get(rel) || [])].filter(n => !before.has(n)).sort();
  const root = design.root ? String(design.root).replace(/\/+$/, '') + '/' : '';
  const component = R.componentOf(design, root)(rel);
  // The file is its component's declared entrance (#695): a re-export there is placed by the row that places the name (#834).
  const ent = component && design.components && design.components[component] && design.components[component].entrance;
  const entrance = !!(ent && Array.isArray(ent.files) && rel.startsWith(root) && ent.files.map(String).includes(rel.slice(root.length)));
  const unplaced = PP.unplaced(inForce.rows, { rel, component, added, isNew: !!graph.proposedIsNew, entrance });
  const out = new Set(unplaced.map(u => u.name));
  return { plan, unplaced, seen: added.map(name => ({ name, placed: !out.has(name) })), ms: Date.now() - t0,
    notices: unplaced.map(u => [placementNoticeKind(plan, rel, u.name), placementNoticeText(pkgName, rel, component, u, inForce.record, home)]) };
}

// Every tool in the registered matcher is in exactly one of these; a test derives the matcher
// from the registrar and asserts it, so the two lists cannot drift apart in silence (#533).
const JUDGED_TOOLS = ['Write', 'Edit'];
const UNJUDGED_TOOLS = {
  MultiEdit: 'MultiEdit is not judged — its edit shape has never been observed (the tool was not offered on Claude Code 2.1.270 or 2.1.282)',
};

// The whole decision, with every effect injected: { decision: 'allow'|'deny'|'unmeasured', ... }
// Where one checkout's graph cache lives. A cache is one checkout's: a worktree's tree differs, and
// sharing the registered checkout's file would make each rebuild the other's (#546). So a
// registry's `cache` names only its own. Shared with the after-Bash pass (#744), which reads this
// cache as "what the guard last saw" — two paths here would make it compare against the wrong one.
function cacheFor(owner, stateDir) {
  return (owner.checkout === 'registered' && owner.entry.cache) ||
    path.join(stateDir, crypto.createHash('sha1').update(owner.dir).digest('hex').slice(0, 16) + '.json');
}

function evaluate(payload, deps) {
  const { registry, readFile, rules: R, graph: S, stateDir } = deps;
  const tool = payload && payload.tool_name;
  const input = (payload && payload.tool_input) || {};
  const unjudged = Object.prototype.hasOwnProperty.call(UNJUDGED_TOOLS, tool) ? UNJUDGED_TOOLS[tool] : null;
  if (!JUDGED_TOOLS.includes(tool) && !unjudged) return { decision: 'allow', why: 'not an edit' };
  if (typeof input.file_path !== 'string') return { decision: 'allow', why: 'no file path' };
  const abs = path.isAbsolute(input.file_path) ? input.file_path : path.resolve(payload.cwd || process.cwd(), input.file_path);

  const owner = packageFor(abs, registry);
  if (!owner) return { decision: 'allow', why: 'not in a registered package' };
  const pkgName = path.basename(owner.dir);
  // Every printed command records the registered checkout, never a worktree's branch (#560).
  const home = owner.entry.dir;
  const worktree = owner.checkout === 'registered' ? null : owner.dir;
  // Said, not guessed: a guessed shape could refuse wrongly, and silence would read as approval.
  // Its own notice kind, so being told this never uses up a real NOT MEASURED for the package.
  if (unjudged) return { decision: 'unmeasured', why: `${pkgName}: ${unjudged}`, noticeKind: `tool-${tool}` };

  let design, baseline;
  try { design = JSON.parse(readFile(owner.entry.design)); baseline = JSON.parse(readFile(owner.entry.baseline)); }
  catch (e) { return { decision: 'unmeasured', why: `cannot read the design or baseline for ${pkgName}: ${e.message}` }; }
  const problem = R.designProblem(design);
  if (problem) return { decision: 'unmeasured', why: `the design for ${pkgName} cannot be judged against: ${problem}` };
  if (!baseline.rules) return { decision: 'unmeasured', why: `the baseline for ${pkgName} has no "rules" section` };
  // No verdict across two designs (#535): the baseline's keys, and the id the package was armed
  // under, must both belong to the design in force. A baseline naming no design, on a package
  // armed before designs were identified, is judged as given — it cannot be shown to disagree.
  const frame = R.designCheck(design, baseline, owner.entry.designId);
  if (frame.mismatch) return { decision: 'unmeasured', why: `${pkgName}: ${frame.mismatch}. Re-baselining under the design in force ` +
    `is the user's decision — ask them. This does it${owner.entry.designId ? ', then re-arm with --arm' : ''}:\n${baselineCommand(home, owner.entry, false, worktree)}` };

  if (!S.inCorpus(owner.rel, design)) return { decision: 'allow', why: 'outside the package corpus' };
  // A declaration file is judged (#726): `/// <reference types="…" />` in it imports a package.
  if (!S.extracts(owner.rel)) return { decision: 'allow', why: 'a file that is not a script carries no imports' };

  const content = proposedContent(tool, { ...input, file_path: abs }, readFile);
  if (content === null) return { decision: 'allow', why: 'edit shape not judged' };
  // A file no component claims: its edges to other components are never examined, so saying
  // nothing would read as "judged and allowed" (#554). Cycles are still judged — they are a
  // fact about the code, not the design. Said once per session per file.
  // Package-relative, like every graph key: the design's `root` is stripped as loadGraph strips it.
  const unmapped = R.componentOf(design, design.root ? String(design.root).replace(/\/+$/, '') + '/' : '')(owner.rel) === undefined
    ? `structure guard: ${owner.rel} belongs to no component of ${pkgName}'s design, so its imports to and from other ` +
      `components are not being judged (cycles still are). Mapping it is a design change — the user's decision; ` +
      `add it to a component's "dirs" or "files" in ${owner.entry.design}.`
    : null;

  const extractor = S.loadExtractor(owner.entry, owner.dir);
  const cachePath = cacheFor(owner, stateDir);
  const built = S.buildGraph({ pkgDir: owner.dir, design, extractor, cachePath, proposed: { rel: owner.rel, content } });
  if (built.notMeasured) return { decision: 'unmeasured', why: `${pkgName}: ${built.notMeasured}` };
  const why = R.notMeasured(built.graph);
  if (why) return { decision: 'unmeasured', why: `${pkgName}: ${why}` };

  // Who calls a door and who reads a tree's fields (#696): asked of the type checker about THIS file
  // only — the findings the hook may refuse all start in it — and only when the design names such a
  // row. Scoped, so the ratchet compares this file's baseline keys alone.
  const SY = deps.symbols || require('./structure-symbols.js');
  // Inside the hook's budget (#696): with too little left, the door check says NOT MEASURED instead of
  // running past the timeout, where the edit would go through with no record at all.
  const symbolsFor = (overlay, oldProgram) => SY.measure({ pkgDir: owner.dir, design, rels: [owner.rel], overlay, scoped: true, oldProgram,
    deadline: deps.deadline === undefined ? null : deps.deadline });
  const symbols = symbolsFor(new Map([[owner.rel, content]]), null);
  const ledger = R.ratchet(R.judge(built.graph, design, symbols), baseline);
  const prefix = `${owner.rel} -> `;
  const all = R.RULES.flatMap(rule => ledger[rule].fresh.map(f => ({ rule, ...f })));
  let fresh = all.filter(f => f.key.startsWith(prefix));
  // Found on a row nobody has ruled yet: reported, never refused (#695/#696).
  let proposed = R.RULES.flatMap(rule => (ledger[rule].proposed || []).map(f => ({ rule, ...f }))).filter(f => f.key.startsWith(prefix));
  // Not in the baseline is not the same as added by this edit (#544). A violation that landed
  // outside the hook — a Bash heredoc, a `git pull`, a hand edit — is on disk already, and
  // refusing the next ordinary edit of its file would refuse the wrong thing and say it was
  // added. So only when something here looks new, judge the graph as it stands on disk too
  // (from the cache, so cheap): what is already there is said, not refused.
  let onDisk = [];
  if (fresh.length || proposed.length) {
    const disk = S.buildGraph({ pkgDir: owner.dir, design, extractor, cachePath, proposed: null });
    if (disk.notMeasured) return { decision: 'unmeasured', why: `${pkgName}: ${disk.notMeasured}` };
    // The disk's version of the edited file, in a program that reuses every other file.
    const diskSymbols = [...fresh, ...proposed].some(f => f.rule === 'door' || f.rule === 'reads')
      ? symbolsFor(new Map(), symbols && symbols.program) : symbols;
    const judged = R.judge(disk.graph, design, diskSymbols);
    const present = new Set(R.RULES.flatMap(rule => judged[rule].found.map(f => `${rule}|${f.key}`)));
    onDisk = fresh.filter(f => present.has(`${f.rule}|${f.key}`));
    fresh = fresh.filter(f => !present.has(`${f.rule}|${f.key}`));
    proposed = proposed.filter(f => !present.has(`${f.rule}|${f.key}`));
  }
  // Counted, not refused: new violations this edit caused in OTHER files' edges.
  const elsewhere = all.length - fresh.length;
  const examined = { modules: built.graph.modules.size, edges: built.graph.edges.length, extracted: built.stats.extracted,
    symbolMs: symbols ? symbols.ms : 0, symbolFiles: symbols && symbols.door ? symbols.door.checked : 0 };
  // What the symbol rules could not look at, for this file: said once per session, never a pass.
  const blind = [];
  for (const rule of ['door', 'reads']) if (ledger[rule].notMeasured) blind.push(`${rule}: ${ledger[rule].notMeasured}`);
  const anyReceivers = symbols && symbols.door && symbols.door.couldNotTell ? symbols.door.couldNotTell : [];
  if (anyReceivers.length) blind.push(`door: ${anyReceivers.length} member access${anyReceivers.length === 1 ? '' : 'es'} in ${owner.rel} spelled like a door ` +
    `member cannot be resolved (${anyReceivers.slice(0, 3).map(c => `line ${c.line} .${c.member}`).join(', ')}${anyReceivers.length > 3 ? ', …' : ''}) — the receiver is typed any`);
  const symbolNotice = blind.length
    ? `structure guard: NOT MEASURED in ${pkgName} — ${blind.join('; ')}. Those reaches were not judged for this edit; that is not a pass.`
    : null;
  const proposedNotice = proposed.length
    ? `structure guard: this edit to ${owner.rel} adds ${proposed.length} reach${proposed.length === 1 ? '' : 'es'} the ledger would refuse once its row is ruled ` +
      `(the row is PROPOSED, so it is reported, not refused):\n` + proposed.map(f => `  · ${f.rule}: ${f.key}\n      ${f.detail}`).join('\n') +
      '\nRuling the row, or recording the reach as an exception, is the user\'s decision — ask them.'
    : null;
  // Only an ALLOWED edit reports repairs: a refused one never lands, so its graph is not the disk's.
  const fixed = R.RULES.flatMap(rule => ledger[rule].fixed.map(key => ({ rule, key })));
  // A rule the baseline predates found something it could not judge (#725): allowed, and SAID,
  // so "not judged" is never read as "nothing found".
  const unbaselined = R.RULES.filter(rule => ledger[rule].unbaselined && ledger[rule].total > 0).map(rule => ledger[rule].unbaselined);
  const unbaselinedNotice = unbaselined.length
    ? `structure guard: ${pkgName}: ${unbaselined.join('; ')}. Regenerating the baseline is the user's decision — ask them. This does it:\n` +
      baselineCommand(home, owner.entry, false, worktree)
    : null;
  // A hot edge this edit keeps or adds (#719): told, never refused. Only on an allowed edit — a
  // refused one never lands, and the refusal is the one answer a hook prints.
  const hot = R.hotPathsTouched ? R.hotPathsTouched(design, built.graph, owner.rel) : [];
  const hotNotices = hot.length ? [...hot.map(h => [hotNoticeKind(h), hotNoticeText(pkgName, h)]), ['hot-advice-' + crypto.createHash('sha1').update(home).digest('hex').slice(0, 8), hotAdviceText(hot, home)]] : [];
  // A name this edit adds that another component already defines (#794): told, never refused.
  // Could not look is said once per session per package, never read as "no copy".
  const dupRead = R.duplicateDefinitions ? R.duplicateDefinitions(built.graph, design, owner.rel) : { added: [], dups: [] };
  const dups = dupRead.dups || [];
  const dupNotices = dupRead.notMeasured
    ? [['dup-unread-' + crypto.createHash('sha1').update(home).digest('hex').slice(0, 8), `structure guard: NOT MEASURED in ${pkgName} — duplicate definitions: ${dupRead.notMeasured}. A copied function is not being looked for; that is not "no copy".`]]
    : dups.map(d => [dupNoticeKind(owner.rel, d.name), dupNoticeText(pkgName, owner.rel, d, home)]);
  // An export this edit adds that the plan in force does not place (#649): told, never refused.
  const placement = placementRead({ PP: deps.placement || require('./plan-placement.js'), stateDir, sessionId: payload.session_id, owner, home, pkgName, design,
    graph: built.graph, rel: owner.rel, readFile, R });
  if (!fresh.length) return { decision: 'allow', why: 'nothing new starts in this file', examined, elsewhere, fixed, onDisk, unbaselinedNotice, proposed, hot, hotNotices, hotPackage: home,
    dups, dupNotices, dupRel: owner.rel, placement,
    // Keyed by file, rule and member names — not by line, so an edit that only moves lines is not told again.
    symbolNotice, symbolKind: symbolNotice ? 'symbols-' + crypto.createHash('sha1').update([owner.rel,
      ...['door', 'reads'].filter(r => ledger[r].notMeasured), ...[...new Set(anyReceivers.map(c => c.member))].sort()].join('|')).digest('hex').slice(0, 12) : null,
    proposedNotice, proposedKind: proposedNotice ? 'proposed-' + crypto.createHash('sha1').update(proposed.map(f => f.key).join('|')).digest('hex').slice(0, 12) : null,
    notice: fixed.length ? fixedText(pkgName, fixed, home, owner.entry, worktree) : null,
    landedNotice: onDisk.length ? landedText(pkgName, owner.rel, onDisk, home, owner.entry, worktree) : null,
    unmappedNotice: unmapped, unmappedKind: unmapped ? unmappedKind(owner.rel) : null };
  // A refusal is the one answer this edit gets, so what it also adds on unruled rows goes with it.
  return { decision: 'deny', fresh, proposed, examined, elsewhere,
    reason: refusalText(pkgName, owner.rel, fresh, examined, home, owner.entry, design, worktree) + (proposedNotice ? `\n\n${proposedNotice}` : '') };
}

// THE PROJECT'S OWN CHECK (#600). What counts as a violation belongs to the codebase, as runnable
// code reviewed in its own history; this hook owns the moment, the record, the refusal and "not
// measured". A registry entry may name a check:
//   "check": { "adapter": "<abs program>", "root": "<repo root, relative to the package dir>",
//              "files": ["<repo-relative files of the check itself>"], "mode": "shadow" | "refuse",
//              "node"?: <the lowest Node major the adapter runs on> }
// The adapter is a program, run as a child of this Node: it reads { root, rel, before, after } as
// JSON on stdin (`before` null for a new file) and prints { examined, before, after, allowed,
// remedies? } — the reaches the project's check finds in each version of the file ({ rule, reach }),
// the reaches its exception list allows for that file, and for a reach it does not allow, what the
// project's check itself says about it ({ "<reach>": "<its sentence>" }). A child because a
// project's check is its own code, in its own module system (stave's is ES-module TypeScript), and
// a crash or a hang there must cost one measurement, not this hook.
//
// SHADOW REFUSES NOTHING AND PRINTS NOTHING. It records one row per edit, so that before the check
// may refuse anyone, every would-be refusal can be put to the owner as right or wrong (the gate
// ruled on #600). Every way it cannot look is a row of its own — "could not look" never reads as
// "nothing found".
//
// REFUSE DENIES TWO THINGS, AND SAYS WHEN IT COULD NOT LOOK. An edit that ADDS a reach the
// project's exception list does not allow is refused, with the project's own sentence for each
// reach — the remedy is the project's to word, so when the adapter gives none the refusal says so
// instead of inventing one. An edit to one of the check's own files is refused with the files
// named: it is a design change, never judged by the check it changes, and it goes through only on
// a go the user gave (`structure-guard.js --allow-check-edit`), which is a dated marker for that
// one file — or, for a LOCKED package, a marker only root can write (`sudo structure-lock.js go`). Every way the check cannot look — missing, crashing, too slow, a Node too old for it,
// an exception list it cannot read — is NOT MEASURED and SAID to the session: an edit a refusing
// check did not judge must never read as one it passed. A mode that is neither is not measured.
// ANVI_STRUCTURE_CHECK_TIMEOUT_MS raises it for a run that needs more — the suite on a heavily
// loaded machine, where Node's own startup can pass 3 s and a crashing check is then recorded
// as too slow instead of as the crash it is (#638). It never lifts the hook past its budget:
// the check still gets at most what HOOK_BUDGET_MS leaves.
const CHECK_TIMEOUT_MS = Number(process.env.ANVI_STRUCTURE_CHECK_TIMEOUT_MS) || 3000;
// THE SHADOW SPENDS ONLY WHAT IS LEFT (#607). It runs before the decision is printed, and a hook
// past its registered timeout is killed and the edit goes through — so a slow check after a cold
// graph build could lose a refusal the graph rule had already decided. It gets what remains of
// the registered budget (HOOK_BUDGET_MS, equal to the registrar's figure — a test holds them
// together) less EXIT_MARGIN_MS for printing and exiting; below CHECK_MIN_MS it does not start.
const HOOK_BUDGET_MS = 10000;
const EXIT_MARGIN_MS = 1500;
const CHECK_MIN_MS = 500;

const CHECK_MODES = ['shadow', 'refuse'];
// How long a go for one of the check's own files lasts. A hook cannot know whether the edit it
// allowed then landed, so a go cannot be spent by use; it runs out instead.
const GO_TTL_MS = 15 * 60 * 1000;

function packageId(entryDir) {
  let dir = entryDir;
  try { dir = fs.realpathSync(entryDir); } catch { /* the registered path as written */ }
  return crypto.createHash('sha1').update(dir).digest('hex').slice(0, 16);
}

// One log per registered package, whatever the mode: a refusing check's rows continue the
// shadow run's, so the reader sees one history.
function shadowLogPath(stateDir, entryDir) {
  return path.join(stateDir, 'shadow', packageId(entryDir) + '.jsonl');
}

// The marker a go leaves: one per registered package and file, so it holds in every checkout of
// the repository and for nothing else.
function goPath(stateDir, entryDir, rel) {
  return path.join(stateDir, 'check-go', `${packageId(entryDir)}-${crypto.createHash('sha1').update(rel).digest('hex').slice(0, 12)}`);
}

// When the live go for this file was given, or null. Anything but a readable, recent marker is no go.
function liveGo(stateDir, entryDir, rel, now = Date.now()) {
  try {
    const at = fs.statSync(goPath(stateDir, entryDir, rel)).mtimeMs;
    return now - at <= GO_TTL_MS && at <= now + 60000 ? new Date(at).toISOString() : null;
  } catch { return null; }
}

function recordGo(stateDir, entryDir, rel) {
  const f = goPath(stateDir, entryDir, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, `${new Date().toISOString()}\t${rel}\n`);
  return f;
}

// A locked package's go is written into the lock directory, which only root can write: the
// command is the owner's to run, with their password — on the lock's own node and the installed
// copy of the script (#682, #685). The user's node and the checkout's script are files the agent
// can replace, so when either locked one is missing no command is offered, only what is missing.
const goCommand = (entryDir, rel, locked) => {
  const q = require('./structure-rules.js').shellWord;
  if (!locked) return `  node ~/.claude/anvi/scripts/structure-guard.js --package ${q(entryDir)} --allow-check-edit ${q(rel)}`;
  const o = LOCK.ownerCommand('structure-lock.js', locked);
  return o.cmd ? `  ${o.cmd} go --package ${q(entryDir)} --file ${q(rel)}` : `  (no command can be given yet: ${o.why})`;
};

function checkFileRefusal(pkgName, rel, files, entryDir, locked) {
  return `BLOCKED by ${pkgName}'s own check: this edit to ${rel} changes the check itself. Its files are:\n` +
    files.map(f => `  · ${f}`).join('\n') + '\n' +
    'An edit to any of them is a design change, so it is never judged by the check it changes. That is the user\'s ' +
    `decision — ask them. With their explicit go, this allows edits to ${rel} for the next ${GO_TTL_MS / 60000} minutes, in any ` +
    'checkout of the repository, and records the go' +
    (locked ? ' — this package is locked, so only the owner can give it, with their password:\n' : ':\n') + goCommand(entryDir, rel, locked);
}

// The project's words, not this hook's: each reach carries the sentence the project's own check
// gives for it. A reach the adapter sent no sentence for says so — a remedy invented here would
// be anvi's opinion about a boundary it does not own.
function reachRefusal(pkgName, rel, chances, remedies, files) {
  const n = chances.length;
  return `BLOCKED by ${pkgName}'s own check: this edit to ${rel} adds ${n} reach${n === 1 ? '' : 'es'} its exception list does not allow:\n` +
    chances.map(c => `  · ${c.rule}: ${c.reach}\n      ` + (typeof remedies[c.reach] === 'string' && remedies[c.reach].trim()
      ? remedies[c.reach].trim()
      : '(the project\'s check gave no remedy for this reach — read the check\'s own files, below)')).join('\n') + '\n' +
    `The rule and the words above are ${pkgName}'s own. An exception is the project's to grant, not this edit's: its list ` +
    'changes only by the user\'s decision — ask them. The check\'s own files, which this guard also refuses edits to without a go:\n' +
    files.map(f => `  · ${f}`).join('\n');
}

// The row for one edit, or null when there is nothing to record (no registered check). In refuse
// mode a row may also carry what the hook must do with it: `refused` with its `reason`, or a
// `notice` with its `noticeKind`. Those three are for the hook, and are not written to the log.
function shadowCheck(payload, deps) {
  const { registry } = deps;
  const tool = payload && payload.tool_name;
  const input = (payload && payload.tool_input) || {};
  if (!JUDGED_TOOLS.includes(tool) && !Object.prototype.hasOwnProperty.call(UNJUDGED_TOOLS, tool)) return null;
  if (typeof input.file_path !== 'string') return null;
  const abs = path.isAbsolute(input.file_path) ? input.file_path : path.resolve(payload.cwd || process.cwd(), input.file_path);
  const owner = packageFor(abs, registry);
  if (!owner || !owner.entry.check) return null;
  const row = { package: owner.entry.dir, session: payload.session_id || null,
    checkout: owner.checkout === 'registered' ? 'registered' : owner.dir, tool };
  const unmeasured = why => ({ ...row, rel: row.rel || owner.rel, outcome: 'not-measured', why });
  // Once the package is known, a failure of its own is a row too — never a missing one.
  try { return judgeWithCheck(owner, abs, tool, input, row, unmeasured, deps); }
  catch (e) { return said(owner, unmeasured(`the shadow check failed: ${e && e.message}`)); }
}

// A refusing check that could not look says so (once per session per reason): the row alone is
// read by a person later, and until then the edit would look judged.
function said(owner, row) {
  const check = owner.entry.check;
  if (!check || check.mode !== 'refuse' || row.outcome !== 'not-measured') return row;
  return { ...row, noticeKind: 'check-' + crypto.createHash('sha1').update(row.why).digest('hex').slice(0, 12),
    notice: `structure guard: NOT MEASURED — ${path.basename(owner.dir)}'s own check could not judge the edit to ${row.rel}: ${row.why}. ` +
      'It is set to refuse, and this edit was NOT checked by it — that is not a pass.' };
}

// Which adapter judged a row (#665): the rules a row was judged by are the adapter's, and an
// adapter changes. A row names the one that ran, so a count never adds edits judged by different
// rules without saying so. The content's hash, not its path — the path stays while the rules move.
// One read of a small file this hook is about to run; null when it cannot be read, and the run
// that follows says why.
function checkVersion(adapter) {
  try { return crypto.createHash('sha1').update(fs.readFileSync(adapter)).digest('hex').slice(0, 12); } catch { return null; }
}

// Run the project's check on one version of one file, within `budgetMs` (#600; the after-shell pass,
// #771). Returns { out, adapter } with the adapter's answer, or { why, adapter? } when it could not
// look — every way it cannot is a sentence, never an empty answer. One function, so the edit hook
// and the after-shell pass cannot read the same adapter two ways.
function runCheck(check, root, rel, before, after, budgetMs, spawn) {
  const timeout = Math.min(CHECK_TIMEOUT_MS, Math.floor(budgetMs));
  if (!(timeout >= CHECK_MIN_MS)) return { why: `no time left in the hook's budget — ${Math.max(0, Math.floor(budgetMs))} ms remained, the check needs ${CHECK_MIN_MS}` };
  const adapter = checkVersion(check.adapter) || undefined;
  const r = spawn(process.execPath, [check.adapter], { input: JSON.stringify({ root, rel, before, after }),
    encoding: 'utf8', timeout, maxBuffer: 8 * 1024 * 1024 });
  if (r.error) return { adapter, why: r.error.code === 'ETIMEDOUT' ? `the check took longer than ${timeout} ms` : `the check could not run: ${r.error.message}` };
  if (r.status !== 0) {
    // Node ends an uncaught error with its own version line, so the last line says nothing: the
    // line naming the error does. And it BEGINS with the error's name — Node prints the source line
    // that threw first, and `throw new Error(...)` there would be quoted in place of the message.
    const lines = String(r.stderr || '').split('\n').map(l => l.trim()).filter(Boolean);
    const said = lines.find(l => /^(?:Uncaught )?[\w.]*Error\b/.test(l)) || lines.find(l => /\b\w*Error\b/.test(l)) ||
      lines.find(l => !/^Node\.js v/.test(l)) || 'no message';
    return { adapter, why: `the check exited ${r.status}${r.signal ? ` (${r.signal})` : ''}: ${said.slice(0, 300)}` };
  }
  let out;
  try { out = JSON.parse(r.stdout); } catch { return { adapter, why: 'the check printed no JSON' }; }
  const reaches = x => Array.isArray(x) && x.every(e => e && typeof e.reach === 'string' && typeof e.rule === 'string');
  const sentences = x => x === undefined || (x && typeof x === 'object' && !Array.isArray(x) && Object.values(x).every(v => typeof v === 'string'));
  if (!out || typeof out.examined !== 'number' || !reaches(out.before) || !reaches(out.after) || !Array.isArray(out.allowed) || !sentences(out.remedies))
    return { adapter, why: 'the check\'s answer has the wrong shape — its interface may have moved' };
  return { out, adapter };
}

function judgeWithCheck(owner, abs, tool, input, row, plainUnmeasured, { readFile, spawn, nodeMajor, budgetMs = CHECK_TIMEOUT_MS, stateDir = STATE_DIR, now = Date.now() }) {
  const check = owner.entry.check;
  const pkgName = path.basename(owner.dir);
  const unmeasured = why => said(owner, plainUnmeasured(why));

  if (!check || typeof check.adapter !== 'string' || typeof check.root !== 'string')
    return unmeasured('the registry entry\'s "check" needs "adapter" and "root"');
  const root = path.resolve(owner.dir, check.root);
  row.rel = path.relative(root, realNear(abs)).split(path.sep).join('/');
  if (row.rel.startsWith('..')) return unmeasured(`the edited file is outside the check's root ${root}`);
  if (!CHECK_MODES.includes(check.mode)) return unmeasured(`check mode ${JSON.stringify(check.mode)} is not supported — it is "shadow" or "refuse"`);
  row.mode = check.mode;
  const refusing = check.mode === 'refuse';
  const files = Array.isArray(check.files) ? check.files.filter(f => typeof f === 'string') : [];
  // A refusing check with no files named would judge edits to itself — by the thing they change.
  if (refusing && !files.length) return unmeasured('a check set to refuse needs "files" — the check\'s own files, so an edit to them is put to the user');
  // An edit to the check itself is a design change: never judged by the check it changes (#600).
  // Before the tool is asked about: naming the file needs no reading of the edit, so a tool whose
  // shape is not judged is still refused here.
  if (files.includes(row.rel)) {
    if (!refusing) return { ...row, outcome: 'check-file' };
    const go = liveGo(LOCK.goBase(owner.entry, stateDir), owner.entry.dir, row.rel, now);
    return go ? { ...row, outcome: 'check-file', go }
      : { ...row, outcome: 'check-file', refused: true, reason: checkFileRefusal(pkgName, row.rel, files, owner.entry.dir, owner.entry[LOCK.LOCKED] || null) };
  }
  if (!JUDGED_TOOLS.includes(tool)) return unmeasured(UNJUDGED_TOOLS[tool]);
  // The lowest Node is the CHECK's property, not this hook's: stave's is TypeScript loaded through
  // Node's type stripping (23+), a plain JavaScript check runs on any Node this hook runs on.
  if (check.node !== undefined && !(nodeMajor >= check.node))
    return unmeasured(`Node ${nodeMajor} cannot load the check — it needs Node ${check.node} or later`);

  const after = proposedContent(tool, { ...input, file_path: abs }, readFile);
  if (after === null) return { ...row, outcome: 'edit-shape' };
  let before = null;
  try { before = readFile(abs); } catch { /* a new file: nothing before */ }

  // From here the adapter runs, so every row below — judged, outside, or could not look — names it.
  const ran = runCheck(check, root, row.rel, before, after, budgetMs, spawn);
  if (ran.adapter) row.adapter = ran.adapter;
  if (ran.why) return unmeasured(ran.why);
  const out = ran.out;
  // Outside the check's population (a test, a file inside the area it guards): not a chance.
  if (out.examined === 0) return { ...row, outcome: 'outside' };
  const had = new Set(out.before.map(e => e.reach));
  const allowed = new Set(out.allowed);
  const added = out.after.filter(e => !had.has(e.reach)).map(e => ({ rule: e.rule, reach: e.reach, onList: allowed.has(e.reach) }));
  // On disk already and not on the list: landed outside any edit hook. Said apart, never this edit's.
  const landed = out.before.filter(e => !allowed.has(e.reach)).map(e => e.reach);
  const judged = { ...row, outcome: 'judged', added, landed };
  if (!refusing) return judged;
  const chances = added.filter(a => !a.onList);
  if (chances.length) return { ...judged, refused: true, reason: reachRefusal(pkgName, row.rel, chances, out.remedies || {}, files) };
  // Off the list and on disk before this edit: not this edit's, so not refused — and not passed
  // in silence either, which would grandfather it by neglect (the graph rule's #544, here).
  if (landed.length) return { ...judged, noticeKind: 'check-landed-' + crypto.createHash('sha1').update(row.rel).digest('hex').slice(0, 12),
    notice: `structure guard: ${row.rel} already carries ${landed.length} reach${landed.length === 1 ? '' : 'es'} that ${pkgName}'s own check does not allow — ` +
      `${landed.join(', ')}. ${landed.length === 1 ? 'It' : 'They'} landed outside the edit hook (a Bash command, a merge, a hand edit), so this edit is ` +
      'not refused for it. Removing it, or adding an exception to the project\'s list, is the user\'s decision — ask them.' };
  return judged;
}

function recordShadow(stateDir, entryDir, { reason, notice, noticeKind, ...row }) {
  const f = shadowLogPath(stateDir, entryDir);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.appendFileSync(f, JSON.stringify(row) + '\n');
}

// Each unmapped file is told once per session under its own marker, so being told about one
// never uses up being told about another.
function unmappedKind(rel) {
  return 'unmapped-' + crypto.createHash('sha1').update(rel).digest('hex').slice(0, 12);
}

// A violation on disk that the baseline does not hold, in the file being edited (#544). The edit
// did not add it, so it is not refused; but allowing it in silence would grandfather it by
// neglect, so it is said — once per session — with the command that records it if it is meant.
function landedText(pkgName, rel, onDisk, pkgDir, entry, worktree) {
  const one = onDisk.length === 1;
  const shown = onDisk.map(f => `${f.rule}: ${f.key} (${f.detail})`).join('; ');
  return `structure guard: ${rel} carries ${onDisk.length} violation${one ? '' : 's'} of ${pkgName}'s declared structure that ` +
    `${one ? 'is' : 'are'} already on disk but not in its baseline — ${shown}. ${one ? 'It' : 'They'} landed outside the hook ` +
    '(a Bash command, another program, or a hand edit), so this edit is not refused for it. Fixing it, or recording it as ' +
    'grandfathered, is the user\'s decision — ask them. If it is meant, this records it once it is on the default branch ' +
    '(the command measures that branch, not the working tree):\n' +
    baselineCommand(pkgDir, entry, true, worktree);
}

// State below grows only on the rare paths — a new notice, a crash — so it is trimmed there and
// nowhere else: an ordinary judged edit does no extra filesystem work (issue #452).
const NOTICE_TTL_MS = 24 * 60 * 60 * 1000;   // sessions do not live this long
const LOG_MAX_BYTES = 64 * 1024;

// Remove notice markers older than NOTICE_TTL_MS, except `keep`. Returns how many went. A marker
// pruned from a session still running only means that session is told again — louder, never quieter.
function pruneNotices(dir, keep, now = Date.now()) {
  let removed = 0;
  let names;
  try { names = fs.readdirSync(dir); } catch { return 0; }
  for (const name of names) {
    if (name === keep) continue;
    try {
      const f = path.join(dir, name);
      if (now - fs.lstatSync(f).mtimeMs > NOTICE_TTL_MS) { fs.unlinkSync(f); removed++; }
    } catch { /* another session pruned it first, or it cannot be removed — move on */ }
  }
  return removed;
}

// Append one line, holding the log under maxBytes by keeping the newest whole lines that fit in
// half of it. The rewrite goes through a rename so a reader never sees a half-written log.
function recordFailure(logPath, line, maxBytes = LOG_MAX_BYTES) {
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  let size = 0;
  try { size = fs.statSync(logPath).size; } catch { /* no log yet */ }
  if (size + Buffer.byteLength(line) <= maxBytes) { fs.appendFileSync(logPath, line); return; }
  let old = '';
  try { old = fs.readFileSync(logPath, 'utf8'); } catch { /* gone meanwhile */ }
  const lines = old.split('\n').filter(Boolean);
  const kept = [];
  let bytes = Buffer.byteLength(line);
  for (let i = lines.length - 1; i >= 0; i--) {
    const b = Buffer.byteLength(lines[i]) + 1;
    if (bytes + b > maxBytes / 2) break;
    kept.unshift(lines[i]);
    bytes += b;
  }
  const tmp = `${logPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, (kept.length ? kept.join('\n') + '\n' : '') + line);
  fs.renameSync(tmp, logPath);
}

// Once per session, by marker file — see the header for why not in memory. `kind` gives a notice
// its own marker, so being told one thing never uses up being told another. The dot cannot occur
// in a sanitised session id, so no session's plain marker can collide with another's kind.
function noticeOnce(sessionId, text, stateDir, kind) {
  return noticesOnce(sessionId, [[kind, text]], stateDir);
}

// Claim the once-per-session marker for `kind`: true when this call is the first to claim it. An
// unwritable marker claims anyway — the notice may repeat, louder, never quieter.
function claimOnce(sessionId, kind, stateDir) {
  const id = String(sessionId || 'no-session').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'no-session';
  const name = kind ? `${id}.${kind}` : id;
  const marker = path.join(stateDir, 'notices', name);
  try {
    if (fs.existsSync(marker)) return false;
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    fs.writeFileSync(marker, new Date().toISOString() + '\n');
    pruneNotices(path.dirname(marker), name);
  } catch { /* unwritable: claimed anyway */ }
  return true;
}

// Several notices, one output: a hook prints ONE JSON object, so two notices due on the same
// edit (a repair and a landed violation, #544) are joined rather than written one after another.
// `event` names the hook event the output answers (the after-Bash pass speaks for PostToolUse).
function noticesOnce(sessionId, notices, stateDir, event = 'PreToolUse') {
  const due = notices.filter(([kind]) => claimOnce(sessionId, kind, stateDir));
  if (!due.length) return false;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event,
    additionalContext: due.map(([, text]) => text).join('\n\n') } }));
  // Truthy as before; also names the kinds told, so a caller can tell which notices went out.
  return due.map(([kind]) => kind);
}

module.exports = { stored, gitRootOf, cacheFor, baselineCommand, claimOnce, realNear, checkoutOf, checkoutMatch, packageFor, proposedContent, refusalText, evaluate, unmappedKind, hotNoticeKind, hotNoticeText, hotAdviceText, recordHotFires, dupNoticeKind, dupNoticeText, recordDupFires, placementNoticeKind, placementNoticeText, recordPlacementFires, placementSeenKind, recordPlacementSeen, placementRead, PLACEMENT_LOG, JUDGED_TOOLS, UNJUDGED_TOOLS, noticeOnce, noticesOnce, pruneNotices, recordFailure,
  shadowCheck, shadowLogPath, recordShadow, checkVersion, runCheck, checkFileRefusal, reachRefusal, goPath, liveGo, recordGo, CHECK_MODES, GO_TTL_MS, REGISTRY, STATE_DIR,
  registryInForce: LOCK.registryInForce, LOCKED: LOCK.LOCKED, NOTICE_TTL_MS, LOG_MAX_BYTES, CHECK_TIMEOUT_MS, HOOK_BUDGET_MS, EXIT_MARGIN_MS, CHECK_MIN_MS };

if (require.main === module) {
  // What this run costs, one row per run (#527). Guarded like any shared module: a
  // missing meter on a skewed install must cost the measurement, never the hook.
  let meter = null;
  try { meter = require('./hook-meter.js'); meter.start('structure-guard-hook.js', 'PreToolUse'); } catch (_) { meter = null; }
  const started = Date.now();
  const stdinTimeout = setTimeout(() => process.exit(0), 9000);
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', d => { raw += d; });
  process.stdin.on('end', () => {
    clearTimeout(stdinTimeout);
    // Unreadable input is not an edit, and not the guard failing: silent, like every hook.
    let payload;
    try { payload = JSON.parse(raw || '{}'); } catch { process.exit(0); }
    adoptSessionOf(payload);
    if (meter) meter.session(payload.session_id);
    try {
      // The fast path: no registry, nothing to guard, nothing else loaded.
      const registry = LOCK.registryInForce();
      if (!registry) process.exit(0);
      // The graph rule's own failure is caught apart (fail open, recorded, said): the project's
      // check is a second judge, and one judge crashing must not send the other home.
      let result;
      try {
        result = evaluate(payload, {
          registry,
          deadline: started + HOOK_BUDGET_MS - EXIT_MARGIN_MS,
          readFile: f => fs.readFileSync(f, 'utf8'),
          rules: require('./structure-rules.js'),
          graph: require('./structure-graph.js'),
          stateDir: STATE_DIR,
        });
      } catch (e) { result = { decision: 'failed', error: e }; }
      // The project's own check (#600): after the graph decision, on what is left of the budget.
      // In shadow it cannot change the decision; set to refuse it is a second refusal beside the
      // graph rule's. Its own failures are a row (and, when refusing, a notice) — never thrown.
      let row = null;
      try {
        const t0 = Date.now();
        const budgetMs = HOOK_BUDGET_MS - (t0 - started) - EXIT_MARGIN_MS;
        row = shadowCheck(payload, { registry, readFile: f => fs.readFileSync(f, 'utf8'), spawn: require('child_process').spawnSync,
          nodeMajor: Number(process.versions.node.split('.')[0]), budgetMs, stateDir: STATE_DIR });
        if (row) row = { ts: new Date().toISOString(), ...row, ms: Date.now() - t0, budgetMs, graph: result.decision };
      } catch (e) {
        try { recordFailure(LOG, `${new Date().toISOString()}\tshadow check: ${e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e}\n`); } catch { /* nothing more to do */ }
      }
      // Recording is apart from deciding: a log that cannot be written must not lose a refusal.
      if (row) try { recordShadow(STATE_DIR, row.package, row); } catch (e) {
        try { recordFailure(LOG, `${new Date().toISOString()}\tshadow row not written: ${e && e.message}\n`); } catch { /* nothing more to do */ }
      }
      // Both judges refuse on their own (ruled on #600), in one answer: a hook prints one decision.
      const reasons = [result.decision === 'deny' ? result.reason : null, row && row.refused ? row.reason : null].filter(Boolean);
      if (reasons.length) {
        const reason = reasons.join('\n\n');
        process.stdout.write(JSON.stringify({ hookSpecificOutput: {
          hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
        process.stderr.write(reason + '\n');
        process.exit(2);
      }
      const notices = [];
      if (result.decision === 'failed') {
        const e = result.error;
        try { recordFailure(LOG, `${new Date().toISOString()}\t${e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e}\n`); } catch { /* nothing more to do */ }
        notices.push([undefined, `structure guard: FAILED and allowed the edit — ${e && e.message}. Details in ${LOG}.`]);
      }
      if (result.decision === 'unmeasured')
        notices.push([result.noticeKind, result.noticeKind
          ? `structure guard: NOT MEASURED — ${result.why}. Edits made with it are not being checked; Write and Edit still are.`
          : `structure guard: NOT MEASURED — ${result.why}. Edits there are not being checked this session.`]);
      if (result.decision === 'allow')
        notices.push(['fixed', result.notice], ['landed', result.landedNotice], [result.unmappedKind, result.unmappedNotice], ['unbaselined', result.unbaselinedNotice],
          [result.symbolKind, result.symbolNotice], [result.proposedKind, result.proposedNotice], ...(result.hotNotices || []), ...(result.dupNotices || []),
          ...((result.placement && result.placement.notices) || []));
      if (row && row.notice) notices.push([row.noticeKind, row.notice]);
      const due = noticesOnce(payload.session_id, notices.filter(([, t]) => t), STATE_DIR);
      // Only the hot rows actually told this time are fires: a marker already set means not told.
      if (result.decision === 'allow' && result.hot && result.hot.length && due) try {
        recordHotFires(STATE_DIR, result.hotPackage, payload.session_id, result.hot.filter(h => due.includes(hotNoticeKind(h))));
      } catch (e) { try { recordFailure(LOG, `${new Date().toISOString()}\thot-path fire not recorded: ${e && e.message}\n`); } catch { /* nothing more */ } }
      if (result.decision === 'allow' && result.dups && result.dups.length && due) try {
        recordDupFires(STATE_DIR, result.hotPackage, payload.session_id, result.dupRel, result.dups.filter(d => due.includes(dupNoticeKind(result.dupRel, d.name))));
      } catch (e) { try { recordFailure(LOG, `${new Date().toISOString()}\tduplicate fire not recorded: ${e && e.message}\n`); } catch { /* nothing more */ } }
      const pl = result.decision === 'allow' && result.placement;
      if (pl && pl.unplaced.length && due) try {
        recordPlacementFires(STATE_DIR, result.hotPackage, payload.session_id, result.dupRel, pl.plan, pl.unplaced.filter(u => due.includes(placementNoticeKind(pl.plan, result.dupRel, u.name))));
      } catch (e) { try { recordFailure(LOG, `${new Date().toISOString()}\tplacement fire not recorded: ${e && e.message}\n`); } catch { /* nothing more */ } }
      if (pl && pl.seen && pl.seen.length) try {
        recordPlacementSeen(STATE_DIR, result.hotPackage, payload.session_id, result.dupRel, pl.plan,
          pl.seen.filter(x => claimOnce(payload.session_id, placementSeenKind(pl.plan, result.dupRel, x.name), STATE_DIR)));
      } catch (e) { try { recordFailure(LOG, `${new Date().toISOString()}\tplacement sighting not recorded: ${e && e.message}\n`); } catch { /* nothing more */ } }
      process.exit(0);
    } catch (e) {
      // Fail open on its own bugs — and record it, because a crash and "nothing to refuse"
      // are otherwise the same observable.
      try { recordFailure(LOG, `${new Date().toISOString()}\t${e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e}\n`); } catch { /* nothing more to do */ }
      try { noticeOnce(payload.session_id, `structure guard: FAILED and allowed the edit — ${e && e.message}. Details in ${LOG}.`, STATE_DIR); } catch { /* fail open */ }
      process.exit(0);
    }
  });
}
