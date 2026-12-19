#!/usr/bin/env node
// structure-bash-hook.js — PostToolUse:Bash. After a shell command, judge what it left on disk in a
// registered package, and say any new violation of the package's declared structure in the same
// turn (#744).
//
// WHY. The edit-time guard (structure-guard-hook.js) judges Write and Edit only. Observed under
// bypass-permissions mode on Claude Code 2.1.318: the guard refused a Write adding a forbidden
// import, and the same session then wrote the same content with a heredoc and `sed -i`, and no hook
// said anything. Every edit-time refusal stood beside an open door.
//
// WHY AFTER, NOT BEFORE (the owner's choice on #744). Reading a command's text to predict what it
// writes is a guess: a heredoc, `sed -i`, `cp`, `node -e`, a script and `git checkout` all write, and
// every shape the guess misses would pass in silence. After the command, the disk says what landed,
// however it was written. The price: this pass cannot undo anything. It REPORTS — the refusal stays
// with the merge check at `gh pr merge` (structure-merge-hook.js, #667).
//
// WHAT "CHANGED" MEANS. The guard's graph cache holds, per file, the size and mtime of the version
// it last extracted. A corpus file whose size or mtime differs from that entry, or that the cache
// does not hold, has changed since the guard last read it — by this command, or by anything since
// (another program, a hand edit, a Write the edit-time guard already judged). Nothing changed: the
// pass ends after one directory walk and loads no extractor. Judging rebuilds the graph through the
// same cache, so the next pass compares against what this one saw.
//
// WHAT IS SAID. The violations the baseline does not hold whose edge starts in a changed file: the
// file that can fix it, the same attribution the edit-time guard uses. Each once per session per
// violation, so a repeated command does not repeat it. With no cache at all (a checkout the guard
// has never read), nothing can be told apart, so every violation the baseline lacks is said once,
// as already on disk. Violations that start elsewhere are counted, not listed.
//
// THE PROJECT'S OWN CHECK (#600, ruled on #771). When the package registers a check set to refuse,
// the check runs on each changed file, in report mode, while the hook's budget lasts: a reach in a
// changed file that its exception list does not allow is said, with the project's own sentence for
// it. The file's version before the command is not known here (the cache keeps sizes, not text), so
// the check is handed the file as it is now: what is said is what the file CARRIES, not only what the
// command added. A file the budget does not reach is NOT MEASURED, by name. A change to one of the
// check's own files is said as a change to the check itself, unless the user's go for that file was
// given after the pass last looked (the go an Edit of it needs), or the file is back to its committed content. What "changed" means for those files
// is their content against the last pass's record — against the last commit when there is none yet.
//
// THE SYMBOL RULES (door, reads; ruled on #771). Measured over the changed files only, with what the
// graph rules and the own check leave of the budget. Out of time, or no type checker: NOT MEASURED,
// said once per session, never a pass.
//
// A COPIED FUNCTION (#824). The edit-time guard tells a Write or Edit that adds a top-level name another
// component already defines (#794). Here the same notice, with the same once-per-session key and the
// same fire log: a name a changed file defines now and did not when the guard last read it — the
// "before" is the file's entry in the graph cache, read before the graph is rebuilt; a file the cache
// does not hold is new and defined nothing. A file whose entry predates definitions being read is NOT
// MEASURED, by name. A first look (no cache) cannot tell what any file gained, so it looks for none.
//
// WHICH CHECKOUTS (ruled on #771). The one the command ran in, a registered checkout the command's
// text names by path, and — when the command ran inside any checkout of a registered repository — that
// repository's other checkouts the guard has already read (it holds a cache for them), so a
// `cd ../other-worktree && sed -i …` is seen. Not every repository on the machine: the cache is shared
// by every session, and a command in an unrelated session would take another session's "changed".
//
// WHAT IT CANNOT SEE, SAID WHERE IT APPLIES:
//   - a script that writes into ANOTHER repository's checkout without naming its path, and a checkout
//     of the same repository the guard has never read, are not walked.
//   - a command the harness reports as failed may not reach PostToolUse.
// Like every hook it never blocks on its own ignorance: a design or baseline it cannot read, an
// extractor that cannot run, or its own crash is SAID once per session, never passed in silence.

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const LOCK = require('./structure-lock.js');

const HOOK_BUDGET_MS = 10000;   // the registration's timeout (scripts/register-hooks.cjs)
const LIST_MAX = 10;            // violations listed per package; the rest are counted
const EXIT_MARGIN_MS = 1500;    // kept back for printing and exiting, as the edit-time guard keeps it

const sha = s => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 12);
const statOf = p => { try { const s = fs.statSync(p); return { mtimeMs: s.mtimeMs, size: s.size }; } catch { return null; } };

// Every checkout git lists for a repository, or null when it cannot list them.
function worktreesOf(root) {
  const r = require('child_process').spawnSync('git', ['-C', root, 'worktree', 'list', '--porcelain'], { encoding: 'utf8', timeout: 2000 });
  if (r.error || r.status !== 0) return null;
  return r.stdout.split('\n').filter(l => l.startsWith('worktree ')).map(l => l.slice('worktree '.length));
}

// The checkouts a shell command could have written into, as a COST BOUND, not a judgement: the
// package's checkout the command ran in (the registered one, or another worktree of the same
// repository), a registered package whose checkout the command's text names by path, and, when the
// command ran inside a checkout of the package's repository, that repository's other checkouts the
// guard has already read (#771). A command run in one project does not walk every registered package
// on the machine. Locked entries come first in the registry in force, so a locked package keeps its
// entry. `unlisted` names a repository whose checkouts git could not list: said, never skipped quietly.
function checkoutsFor(registry, cwd, H, command = '', stateDir = H.STATE_DIR, list = worktreesOf) {
  const out = new Map();
  const unlisted = [];
  const all = registry && Array.isArray(registry.packages) ? registry.packages : [];
  let cwdRoot = null;
  if (typeof cwd === 'string' && cwd) { try { cwdRoot = H.gitRootOf(H.realNear(cwd)); } catch { cwdRoot = null; } }
  const text = typeof command === 'string' ? command : '';
  const worktreeAt = (root, entry, dir, homeRoot) => {
    const there = path.join(root, path.relative(homeRoot, dir));
    if (!fs.existsSync(there)) return null;
    // The same test the edit-time guard uses: a checkout of the SAME repository, never a lookalike.
    const hit = H.checkoutMatch(path.join(there, '.probe'), dir);
    return hit && hit.checkout === 'worktree' ? { entry, dir: hit.dir, checkout: 'worktree' } : null;
  };
  for (const entry of all) {
    if (!entry || typeof entry.dir !== 'string') continue;
    let dir;
    try { dir = H.stored(entry.dir); } catch { continue; }
    const homeRoot = H.gitRootOf(dir);
    const named = [entry.dir, dir, homeRoot].some(p => p && text.includes(p));
    let inside = !!(cwdRoot && cwdRoot === homeRoot);
    if ((named || inside) && !out.has(dir)) out.set(dir, { entry, dir, checkout: 'registered' });
    if (cwdRoot && homeRoot && cwdRoot !== homeRoot) {
      const here = worktreeAt(cwdRoot, entry, dir, homeRoot);
      if (here) { inside = true; if (!out.has(here.dir)) out.set(here.dir, here); }
    }
    if (!inside || !homeRoot) continue;
    const roots = list(homeRoot);
    if (!roots) { unlisted.push(homeRoot); continue; }
    for (const root of roots) {
      const co = root === homeRoot ? { entry, dir, checkout: 'registered' } : worktreeAt(root, entry, dir, homeRoot);
      if (!co || out.has(co.dir)) continue;
      // Only one the guard has read: a cold one would cost a full build and say everything as new.
      if (fs.existsSync(H.cacheFor(co, stateDir))) out.set(co.dir, { ...co, sibling: true });
    }
  }
  const found = [...out.values()];
  found.unlisted = unlisted;
  return found;
}

// Which corpus files differ from the guard's cache. `first` when there is no cache to compare with.
function changedFiles(pkgDir, design, cache, S) {
  const files = S.listCorpus(pkgDir, design).filter(rel => S.extracts(rel));
  if (!cache || !cache.files || typeof cache.files !== 'object') return { first: true, changed: files, examined: files.length };
  const changed = files.filter(rel => {
    const hit = cache.files[rel], st = statOf(path.join(pkgDir, rel));
    return !hit || !st || hit.mtimeMs !== st.mtimeMs || hit.size !== st.size;
  });
  return { first: false, changed, examined: files.length };
}

// The project's check, when it is set to refuse: the only mode that speaks (shadow records rows for an
// edit and prints nothing, and this pass has no edit to record).
const refusingCheck = co => co.entry && co.entry.check && co.entry.check.mode === 'refuse' ? co.entry.check : null;
const checkFilesOf = check => Array.isArray(check.files) ? check.files.filter(f => typeof f === 'string') : [];
const recordPath = (stateDir, dir) => path.join(stateDir, 'check-files', sha(dir) + '.json');

// Which of the check's own files changed since the last pass looked, and was not covered by a go
// (#771). Returns null when the package has no refusing check, { why } when it could not tell, or
// { changed: [{ rel, hash }] }. The content of each file is recorded every time, so a change is said
// once, in the pass that first sees it. With no record yet, a file differing from the last commit is
// the change.
function checkFileEdits(co, deps) {
  const check = refusingCheck(co);
  if (!check) return null;
  const files = checkFilesOf(check);
  if (typeof check.root !== 'string' || !files.length)
    return { why: 'its check is set to refuse but the registry entry does not name its "root" and "files"' };
  const { stateDir, H, now = Date.now } = deps;
  const root = path.resolve(co.dir, check.root);
  const current = Object.fromEntries(files.map(rel => {
    try { return [rel, crypto.createHash('sha1').update(fs.readFileSync(path.join(root, rel))).digest('hex')]; }
    catch { return [rel, null]; }
  }));
  const at = recordPath(stateDir, co.dir);
  // The record file's own mtime is the last look: a go marker is a file too, so the two are compared
  // on one clock (a millisecond Date.now() against a finer mtime once read a same-millisecond go as later).
  let record = null, lookedAt = null;
  try { record = JSON.parse(fs.readFileSync(at, 'utf8')); lookedAt = fs.statSync(at).mtimeMs; } catch { record = null; }
  let changed;
  if (record && record.files && lookedAt !== null) changed = files.filter(rel => record.files[rel] !== current[rel]);
  else {
    const r = require('child_process').spawnSync('git', ['-C', root, 'diff', '--name-only', '--relative', 'HEAD', '--', ...files],
      { encoding: 'utf8', timeout: 2000 });
    if (r.error || r.status !== 0) return { why: `could not compare its check's files with the last commit: ${(r.error && r.error.message) || String(r.stderr).trim().slice(0, 200)}` };
    const differ = new Set(r.stdout.split('\n').filter(Boolean));
    changed = files.filter(rel => differ.has(rel));
  }
  fs.mkdirSync(path.dirname(at), { recursive: true });
  const tmp = `${at}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ dir: co.dir, files: current }));
  fs.renameSync(tmp, at);
  // Back to the last commit's content is a revert, not a design change: not said (observed on stave's
  // copy, 2026-12-11 — restoring the exception list was told as a change to the check).
  const asCommitted = rel => {
    const r = require('child_process').spawnSync('git', ['-C', root, 'show', `HEAD:./${rel}`], { encoding: 'buffer', timeout: 2000 });
    if (r.error || r.status !== 0) return false;
    let now_;
    try { now_ = fs.readFileSync(path.join(root, rel)); } catch { return false; }
    return Buffer.compare(r.stdout, now_) === 0;
  };
  // A go the user gave for the file after the last look covers the change (the go an Edit needs).
  const goSince = rel => {
    try { return fs.statSync(H.goPath(LOCK.goBase(co.entry, stateDir), co.entry.dir, rel)).mtimeMs > (lookedAt !== null ? lookedAt : now() - H.GO_TTL_MS); }
    catch { return false; }
  };
  return { changed: changed.filter(rel => !goSince(rel) && !asCommitted(rel)).map(rel => ({ rel, hash: current[rel] })) };
}

// The project's check over the changed files, while the budget lasts (#771). Each file is handed to
// the check as it is now, with no version before it: what is found is what the file carries. Returns
// null when there is no refusing check, or { found, unmeasured, judged, outside }.
function ownCheck(co, rels, deps) {
  const check = refusingCheck(co);
  if (!check) return null;
  const { H, spawn = require('child_process').spawnSync, nodeMajor = Number(process.versions.node.split('.')[0]), deadline, now = Date.now } = deps;
  const found = [], unmeasured = [];
  let judged = 0, outside = 0;
  if (typeof check.adapter !== 'string' || typeof check.root !== 'string')
    return { found, unmeasured: [{ rel: null, why: 'the registry entry\'s "check" needs "adapter" and "root"' }], judged, outside };
  if (check.node !== undefined && !(nodeMajor >= check.node))
    return { found, unmeasured: [{ rel: null, why: `Node ${nodeMajor} cannot load the check — it needs Node ${check.node} or later` }], judged, outside };
  const root = path.resolve(co.dir, check.root);
  const files = checkFilesOf(check);
  for (const rel of rels) {
    const repoRel = path.relative(root, path.join(co.dir, rel)).split(path.sep).join('/');
    if (repoRel.startsWith('..') || files.includes(repoRel)) continue;   // outside its root; its own files are said apart
    let after;
    try { after = fs.readFileSync(path.join(co.dir, rel), 'utf8'); } catch { continue; }   // deleted: nothing to judge
    const ran = H.runCheck(check, root, repoRel, null, after, deadline - now(), spawn);
    if (ran.why) { unmeasured.push({ rel: repoRel, why: ran.why }); continue; }
    if (ran.out.examined === 0) { outside++; continue; }
    judged++;
    const allowed = new Set(ran.out.allowed);
    const seen = new Set();
    for (const e of ran.out.after) {
      if (allowed.has(e.reach) || seen.has(e.reach)) continue;
      seen.add(e.reach);
      found.push({ rel: repoRel, rule: e.rule, reach: e.reach, remedy: (ran.out.remedies || {})[e.reach] });
    }
  }
  return { found, unmeasured, judged, outside };
}

// Judge one checkout. Returns { kind: 'quiet' } when nothing changed, { kind: 'unmeasured', why }
// when it could not look, or { kind: 'judged', ... } with what to say. `checkEdits` and `own` ride on
// every kind: the check's own files are compared whatever else could be read.
function judgeCheckout(co, deps) {
  const checkEdits = checkFileEdits(co, deps);
  // The check's files are recorded as seen above, so a crash judging the rest must not take the
  // change with it: it is caught here, and the change is still said.
  let j;
  try { j = judgeStructure(co, deps); }
  catch (e) { j = { kind: 'failed', pkgName: path.basename(co.dir), error: e }; }
  return { ...j, checkEdits };
}

function judgeStructure(co, deps) {
  const { readFile, rules: R, graph: S, stateDir, H } = deps;
  const pkgName = path.basename(co.dir);
  let design, baseline;
  try { design = JSON.parse(readFile(co.entry.design)); baseline = JSON.parse(readFile(co.entry.baseline)); }
  catch (e) { return { kind: 'unmeasured', pkgName, why: `cannot read the design or baseline for ${pkgName}: ${e.message}` }; }
  const problem = R.designProblem(design);
  if (problem) return { kind: 'unmeasured', pkgName, why: `the design for ${pkgName} cannot be judged against: ${problem}` };
  if (!baseline.rules) return { kind: 'unmeasured', pkgName, why: `the baseline for ${pkgName} has no "rules" section` };
  const frame = R.designCheck(design, baseline, co.entry.designId);
  if (frame.mismatch) return { kind: 'unmeasured', pkgName, why: `${pkgName}: ${frame.mismatch}` };

  const cachePath = H.cacheFor(co, stateDir);
  let cache = null;
  try { cache = JSON.parse(fs.readFileSync(cachePath, 'utf8')); } catch { cache = null; }
  const seen = changedFiles(co.dir, design, cache, S);
  if (!seen.changed.length) return { kind: 'quiet', pkgName, examined: seen.examined };
  // What each changed file defined when the guard last read it (#824), taken before the rebuild
  // below overwrites the cache. Not held: a new file, which defined nothing. Held without names: an
  // entry written before names were read, which cannot be told from "defined none".
  const definedBefore = seen.first ? null : new Map(seen.changed.map(rel => {
    const hit = cache.files[rel];
    return [rel, !hit ? new Set() : Array.isArray(hit.defines) ? new Set(hit.defines) : null];
  }));

  const extractor = S.loadExtractor(co.entry, co.dir);
  const built = S.buildGraph({ pkgDir: co.dir, design, extractor, cachePath, proposed: null });
  // The graph rules first; then the project's check, which needs no graph; then the symbol rules, with
  // what is left. A first look (no cache) cannot tell which files changed, so it does not hand the
  // project's check every file in the package: that is said, and the check runs from the next change.
  const own = seen.first ? (refusingCheck(co) ? { first: true } : null) : ownCheck(co, seen.changed, deps);
  if (built.notMeasured) return { kind: 'unmeasured', pkgName, why: `${pkgName}: ${built.notMeasured}`, own };
  const why = R.notMeasured(built.graph);
  if (why) return { kind: 'unmeasured', pkgName, why: `${pkgName}: ${why}`, own };
  const dup = definedBefore ? duplicatesIn(built.graph, design, definedBefore, R) : null;

  // Only a finding on a RULED row is said here (a proposed row's is the edit hook's report), so with
  // no ruled door or fields row the type checker would be run for nothing it could say: on stave,
  // where both rows are proposed, that is about 470 ms of every shell command that changed a file.
  const SY = deps.symbols || require('./structure-symbols.js');
  const rows = SY.symbolRows(design);
  const ruled = [...rows.doors, ...rows.reads].some(r => R.isRuled(r.row));
  const symbols = ruled ? SY.measure({ pkgDir: co.dir, design, rels: seen.changed, scoped: true,
    deadline: deps.deadline === undefined ? null : deps.deadline, now: deps.now || Date.now }) : null;
  const ledger = R.ratchet(R.judge(built.graph, design, symbols && !symbols.notMeasured ? symbols : null), baseline);
  // A type checker that could not load leaves the rules it serves not judged, with its reason.
  const blind = ruled ? ['door', 'reads'].filter(rule => ledger[rule].notMeasured)
    .map(rule => ({ rule, why: (symbols && symbols.notMeasured) || ledger[rule].notMeasured })) : [];
  const fresh = R.RULES.flatMap(rule => (ledger[rule].fresh || []).map(f => ({ rule, ...f })));
  const changed = new Set(seen.changed);
  const startsIn = f => changed.has(f.key.split(' -> ')[0]);
  const mine = seen.first ? fresh : fresh.filter(startsIn);
  // A rule the baseline predates finds things it cannot judge: said, as the edit-time guard says it.
  const unbaselined = R.RULES.filter(rule => ledger[rule].unbaselined && ledger[rule].total > 0).map(rule => ledger[rule].unbaselined);
  return { kind: 'judged', pkgName, first: seen.first, changed: seen.changed, examined: seen.examined, mine,
    elsewhere: fresh.length - mine.length, blind, unbaselined, own, dup, design, cachePath };
}

// The duplicate notice's reading over the changed files (#824): { dups: [{ rel, d }], unread: [rel] }
// or { notMeasured } when the graph carries no definitions at all.
function duplicatesIn(graph, design, definedBefore, R) {
  if (!(graph.definitions instanceof Map)) return R.duplicateDefinitions(graph, design, null);
  const dups = [], unread = [];
  for (const [rel, before] of definedBefore) {
    if (!before) { unread.push(rel); continue; }
    const got = R.duplicateDefinitions(graph, design, rel, before);
    if (got.notMeasured) return { notMeasured: got.notMeasured };
    for (const d of got.dups) dups.push({ rel, d });
  }
  return { dups, unread };
}

function noticeText(co, j, told, H) {
  const one = told.length === 1;
  const worktree = co.checkout === 'registered' ? null : co.dir;
  const shown = told.slice(0, LIST_MAX).map(f => `  · ${f.rule}: ${f.key}${f.detail ? ` (${f.detail})` : ''}`).join('\n') +
    (told.length > LIST_MAX ? `\n  · …and ${told.length - LIST_MAX} more` : '');
  const where = j.first
    ? `the guard had not read this checkout before, so these may predate this command`
    : `in ${j.changed.length} file${j.changed.length === 1 ? '' : 's'} changed on disk since the guard last read ${j.changed.length === 1 ? 'it' : 'them'} ` +
      '(by this command, or by anything since)';
  return `structure guard (after a shell command): ${j.pkgName}${worktree ? ` (worktree ${worktree})` : ''} now carries ` +
    `${told.length} violation${one ? '' : 's'} of its declared structure that ${one ? 'is' : 'are'} not in its baseline — ${where}:\n${shown}\n` +
    `${one ? 'It' : 'They'} landed through the shell, which no edit-time check sees, so nothing refused ${one ? 'it' : 'them'}; ` +
    'a Write or Edit adding the same would have been refused, and the merge check refuses it at `gh pr merge`. ' +
    'Undo it, or reach the code the design allows. Recording it as an exception is the user\'s decision — ask them. ' +
    'If it is meant, this records it once it is on the default branch:\n' +
    H.baselineCommand(co.entry.dir, co.entry, true, worktree);
}

function checkEditText(co, edits) {
  const check = co.entry.check;
  const files = checkFilesOf(check);
  const pkgName = path.basename(co.dir);
  const worktree = co.checkout === 'registered' ? null : co.dir;
  const one = edits.length === 1;
  return `structure guard (after a shell command): ${pkgName}${worktree ? ` (worktree ${worktree})` : ''} — ` +
    `${one ? 'a file' : `${edits.length} files`} of its own check changed on disk, with no go from the user given for ${one ? 'it' : 'them'}:\n` +
    edits.map(e => `  · ${e.rel}${e.hash ? '' : ' (removed)'}`).join('\n') + '\n' +
    'A change to the check is a design change, never judged by the check it changes: a Write or Edit to ' + (one ? 'it' : 'them') +
    ' would have been refused without the user\'s go. It landed through the shell (by this command, or by anything since the last look), ' +
    'so nothing refused it. Undo it, or ask the user — it is their decision. The check\'s files are:\n' + files.map(f => `  · ${f}`).join('\n');
}

function ownFoundText(co, j, told) {
  const worktree = co.checkout === 'registered' ? null : co.dir;
  const n = told.length;
  const shown = told.slice(0, LIST_MAX).map(f => `  · ${f.rule}: ${f.reach} (in ${f.rel})\n      ` + (typeof f.remedy === 'string' && f.remedy.trim()
    ? f.remedy.trim() : '(the project\'s check gave no remedy for this reach — read the check\'s own files)')).join('\n') +
    (n > LIST_MAX ? `\n  · …and ${n - LIST_MAX} more` : '');
  return `structure guard (after a shell command): ${j.pkgName}${worktree ? ` (worktree ${worktree})` : ''} — its own check, set to refuse, ` +
    `finds ${n} reach${n === 1 ? '' : 'es'} its exception list does not allow, in files changed on disk since the guard last read them ` +
    '(by this command, or by anything since; each file is judged as it is now, so a reach may predate the command):\n' + shown + '\n' +
    `The rule and the words above are ${j.pkgName}'s own. Nothing refused ${n === 1 ? 'it' : 'them'}, because ${n === 1 ? 'it' : 'they'} landed through the shell; ` +
    'a Write or Edit adding the same would have been refused. Undo it, or reach the code the project allows. An exception is the project\'s ' +
    'to grant: its list changes only by the user\'s decision — ask them.';
}

function evaluate(payload, deps) {
  if (!payload || payload.tool_name !== 'Bash') return { notices: [], why: 'not a shell command' };
  const now = deps.now || Date.now;
  // One budget across every checkout: the registration kills the hook at HOOK_BUDGET_MS.
  deps = { ...deps, now, deadline: deps.deadline === undefined ? now() + HOOK_BUDGET_MS - EXIT_MARGIN_MS : deps.deadline };
  const { registry, H, stateDir } = deps;
  const notices = [];
  const results = [];
  const command = payload.tool_input && payload.tool_input.command;
  const cos = checkoutsFor(registry, payload.cwd, H, command, stateDir, deps.listWorktrees);
  for (const root of cos.unlisted || [])
    notices.push([`bash-unlisted-${sha(root)}`, `structure guard: after a shell command, git could not list the checkouts of ${root}, ` +
      'so only the one the command ran in was walked. Shell writes into its other worktrees were not checked.']);
  for (const co of cos) {
    let j;
    try { j = judgeCheckout(co, deps); }
    catch (e) { j = { kind: 'failed', pkgName: path.basename(co.dir), error: e }; }
    results.push({ dir: co.dir, checkout: co.checkout, ...j });
    const ce = j.checkEdits;
    if (ce && ce.why) notices.push([`bash-checkfiles-${sha(co.dir + ce.why)}`, `structure guard: NOT MEASURED after a shell command — ` +
      `${j.pkgName}: ${ce.why}. A shell change to its check's own files is not being seen. That is not a pass.`]);
    if (ce && ce.changed && ce.changed.length) {
      const fresh = ce.changed.filter(e => H.claimOnce(payload.session_id, `bash-checkfile-${sha(co.dir + '|' + e.rel + '|' + e.hash)}`, stateDir));
      if (fresh.length) notices.push([null, checkEditText(co, fresh)]);
    }
    if (j.kind === 'unmeasured')
      notices.push([`bash-unmeasured-${sha(co.dir)}`, `structure guard: NOT MEASURED after a shell command — ${j.why}. ` +
        'Shell writes there are not being checked this session.']);
    if (j.kind === 'failed')
      notices.push([`bash-failed-${sha(co.dir)}`, `structure guard: FAILED to judge ${j.pkgName} after a shell command — ` +
        `${j.error && j.error.message}. Shell writes there were not checked.`]);
    const own = j.own;
    if (own && own.first)
      notices.push([`bash-checkfirst-${sha(co.dir)}`, `structure guard: after a shell command, ${j.pkgName}'s own check did not run — ` +
        'the guard had not read this checkout before, so which files changed cannot be told, and the check is not run on every file. ' +
        'It runs on the files changed from the next command on. That is not a pass.']);
    if (own && own.found && own.found.length) {
      const told = own.found.filter(f => H.claimOnce(payload.session_id, `bash-own-${sha(co.dir + '|' + f.rel + '|' + f.reach)}`, stateDir));
      j.ownTold = told.length;
      if (told.length) notices.push([null, ownFoundText(co, j, told)]);
    }
    if (own && own.unmeasured && own.unmeasured.length) {
      // Keyed on the kind of reason, not its figures: a timeout's millisecond count varies by run.
      const reasons = [...new Set(own.unmeasured.map(u => u.why.replace(/\d+/g, 'N')))];
      const n = own.unmeasured.filter(u => u.rel).length;
      notices.push([`bash-ownunmeasured-${sha(co.dir + reasons.join('|'))}`, `structure guard: NOT MEASURED after a shell command — ` +
        `${j.pkgName}'s own check is set to refuse and did not judge ` + (n ? `${n} changed file${n === 1 ? '' : 's'}` : 'the changed files') + ':\n' +
        own.unmeasured.slice(0, LIST_MAX).map(u => `  · ${u.rel ? `${u.rel}: ` : ''}${u.why}`).join('\n') +
        (own.unmeasured.length > LIST_MAX ? `\n  · …and ${own.unmeasured.length - LIST_MAX} more` : '') + '\nThat is not a pass.']);
    }
    if (j.kind !== 'judged') continue;
    const dup = j.dup;
    if (dup && dup.notMeasured)
      notices.push([`bash-dupunread-${sha(co.dir)}`, `structure guard: NOT MEASURED after a shell command — ${j.pkgName}: duplicate definitions: ` +
        `${dup.notMeasured}. A copied function is not being looked for; that is not "no copy".`]);
    if (dup && dup.unread && dup.unread.length)
      notices.push([`bash-dupunread-${sha(co.dir + '|' + dup.unread.join('|'))}`, `structure guard: NOT MEASURED after a shell command — ${j.pkgName}: ` +
        `what ${dup.unread.length === 1 ? 'this changed file' : `these ${dup.unread.length} changed files`} defined before cannot be told ` +
        '(the guard\'s record of them predates reading definitions), so a function copied into ' + (dup.unread.length === 1 ? 'it' : 'them') +
        ' is not looked for:\n' + dup.unread.slice(0, LIST_MAX).map(r => `  · ${r}`).join('\n') +
        (dup.unread.length > LIST_MAX ? `\n  · …and ${dup.unread.length - LIST_MAX} more` : '') + '\nThe next change to each is looked at. That is not "no copy".']);
    if (dup && dup.dups && dup.dups.length) {
      // The edit-time guard's key, so a Write the guard already told is not told again here.
      const told = dup.dups.filter(({ rel, d }) => H.claimOnce(payload.session_id, H.dupNoticeKind(rel, d.name), stateDir));
      j.dupTold = told.length;
      const worktree = co.checkout === 'registered' ? null : co.dir;
      for (const { rel, d } of told) notices.push([null, H.dupNoticeText(j.pkgName, rel, d, co.entry.dir, { shell: true, worktree })]);
      try {
        for (const rel of new Set(told.map(t => t.rel)))
          H.recordDupFires(stateDir, co.entry.dir, payload.session_id, rel, told.filter(t => t.rel === rel).map(t => t.d));
      } catch (e) { try { H.recordFailure(path.join(stateDir, 'errors.log'), `${new Date().toISOString()}\tafter-bash: duplicate fire not recorded: ${e && e.message}\n`); } catch { /* nothing more */ } }
    }
    // Once per session per violation: a marker per key, claimed here so only the untold are listed.
    const told = j.mine.filter(f => H.claimOnce(payload.session_id, `bash-${sha(co.dir + '|' + f.rule + '|' + f.key)}`, stateDir));
    j.told = told.length;
    if (told.length) notices.push([null, noticeText(co, j, told, H)]);
    if (j.unbaselined.length)
      notices.push([`bash-unbaselined-${sha(co.dir)}`, `structure guard: after a shell command, ${j.pkgName}: ${j.unbaselined.join('; ')}. ` +
        'Regenerating the baseline is the user\'s decision — ask them. This does it, once on the default branch:\n' +
        H.baselineCommand(co.entry.dir, co.entry, false, co.checkout === 'registered' ? null : co.dir)]);
    if (j.blind.length)
      notices.push([`bash-blind-${sha(co.dir + j.blind.map(b => b.why).join('|'))}`, `structure guard: NOT MEASURED after a shell command — ${j.pkgName}'s ` +
        j.blind.map(b => `${b.rule} rule`).join(' and ') + ` ${j.blind.length === 1 ? 'was' : 'were'} not judged over the changed files: ` +
        [...new Set(j.blind.map(b => b.why))].join('; ') + '. That is not a pass.']);
  }
  return { notices, results };
}

module.exports = { checkoutsFor, worktreesOf, changedFiles, judgeCheckout, duplicatesIn, checkFileEdits, ownCheck, evaluate, noticeText, LIST_MAX, EXIT_MARGIN_MS };

if (require.main === module) {
  const STARTED_AT = Date.now();   // the registration's clock starts with the process, not with the input
  let meter = null;
  try { meter = require('./hook-meter.js'); meter.start('structure-bash-hook.js', 'PostToolUse'); } catch (_) { meter = null; }
  const stdinTimeout = setTimeout(() => process.exit(0), HOOK_BUDGET_MS - 1000);
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', d => { raw += d; });
  process.stdin.on('end', () => {
    clearTimeout(stdinTimeout);
    let payload;
    try { payload = JSON.parse(raw || '{}'); } catch { process.exit(0); }
    if (meter) meter.session(payload.session_id);
    let H = null, stateDir = null;
    try {
      if (payload.tool_name !== 'Bash') { if (meter) meter.skip('not-bash'); process.exit(0); }
      // The fast path: no registry, nothing to look at, nothing else loaded.
      const registry = LOCK.registryInForce();
      if (!registry) { if (meter) meter.skip('no-registry'); process.exit(0); }
      H = require('./structure-guard-hook.js');
      stateDir = H.STATE_DIR;
      const out = evaluate(payload, { registry, H, stateDir, readFile: f => fs.readFileSync(f, 'utf8'),
        rules: require('./structure-rules.js'), graph: require('./structure-graph.js'), deadline: STARTED_AT + HOOK_BUDGET_MS - EXIT_MARGIN_MS });
      const due = out.notices.filter(([kind, text]) => text && (kind === null || H.claimOnce(payload.session_id, kind, stateDir)));
      if (due.length) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse',
        additionalContext: due.map(([, t]) => t).join('\n\n') } }));
      else if (meter) meter.skip(out.results && out.results.every(r => r.kind === 'quiet') ? 'nothing-changed' : 'nothing-new');
      process.exit(0);
    } catch (e) {
      // Fail open on its own bugs — and say so, because a crash and "nothing new" look the same.
      try {
        H = H || require('./structure-guard-hook.js');
        H.recordFailure(path.join(H.STATE_DIR, 'errors.log'), `${new Date().toISOString()}\tafter-bash: ${e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e}\n`);
        if (H.claimOnce(payload.session_id, 'bash-crash', H.STATE_DIR))
          process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse',
            additionalContext: `structure guard: FAILED after a shell command — ${e && e.message}. Shell writes were not checked. Details in ${path.join(H.STATE_DIR, 'errors.log')}.` } }));
      } catch { /* nothing more to do */ }
      process.exit(0);
    }
  });
}
