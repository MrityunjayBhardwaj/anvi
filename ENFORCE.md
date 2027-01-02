# Enforcement Chain — How Grounding Is Actually Enforced

Twelve hooks/mechanisms fire at different points. No single point of failure.

```
Session starts
  ↓
① SessionStart — ground-truth-session-start.js
   Injects grounding status: "14/47 entries grounded (30%), GT docs: SUPERSONIC,
   DESKTOP_SP, SONIC_TAU, Gaps: SV15 NOT YET IMPLEMENTED"

User message
  ↓
② UserPromptSubmit — debug-grounding-gate.js
   Detects debugging keywords → injects Ground Truth doc paths + boundary REFs
   before Claude starts thinking.

  ↓
③ UserPromptSubmit — named-entry-delivery.js
   Delivers the catalogue entries the prompt already NAMES. It selects nothing —
   the ids were written by hand, for the work about to start. Measured: briefs name
   a median of 8 entries and only 61.7% of them ever reached context, because prose
   asking for a read is obeyed about six times in ten. Silent on a prompt naming
   none. Caps the payload and NAMES what it dropped. States the freshness of what it
   delivered in one line, from the text alone: which entries carry a re-validation
   stamp (newest date) and which never have — none is graded here, since this path
   runs no git, and the line says so.

④ UserPromptSubmit — absent-warrant-check.js — ⛔ BUILT, NOT REGISTERED
   It does not fire: it was switched off on purpose, and §Absent-Warrant Instances
   records why and what must hold before it is re-added. Described below as built.
   Reads the PREVIOUS assistant turn out of the transcript and asks, of each claim
   in it, whether the observation that licenses it is present. The firing condition
   is an ABSENCE, not a match — which is why it works at a moment when the
   vocabulary of the eventual catalogue entry does not exist yet.
   Three licence rows (`hooks/warrant-rows.js`): a "verified" wants a run whose
   OUTPUT was read rather than its exit status; a reported zero wants a positive
   control or a denominator; a green suite wants a red predicted BEFORE the run.
   Injects a QUESTION, never a description — a description of a known trap was
   measured not to prevent it. Writes an instance record on EVERY outcome, silences
   and unreadable turns included, because a store holding only the fires has no
   denominator and reads as healthy for that reason.
   ⚠ A ROW MAY RECORD WITHOUT ASKING. `suite` is marked `silent`: it fires on 81 of
   the 83 claims it detects across 807 real turns, and the cause is positional — of
   the 45 turns pairing a prediction with a test run, only 8 state the prediction
   before it. A row that fires on 98% of what it sees is a constant, not a check,
   and spending the mechanism's credibility on the one row already known to be
   mis-specified would return "ignored" for a reason unrelated to the hypothesis.
   It still detects and still records, so its figures keep accumulating. Each record
   carries `asked`, and the report's arms split on it — a firing nobody was shown
   must never enter the arm that measures the effect of being shown one.
   Freshness: the transcript is written asynchronously, so when the turn it expects
   is not in the file the verdict is `unread` and it stays silent. "Could not look"
   is never reported as "nothing found".
   The records are read back by `scripts/warrant-report.js` — see §"Absent-Warrant
   Instances". Without that reader the store accumulates and the question it exists
   to answer stays unanswerable, which is this component's own failure mode.

  ↓
⑤ Context Routing Protocol — global CLAUDE.md
   Classifies message → debugging route now includes reading Ground Truth docs
   for affected boundaries.

  ↓
⑥ /anvi:debug workflow — workflows/debug.md
   step read_ground_truth is MANDATORY. Reads Ground Truth, passes it as
   INPUT to the debugger agent. Agent must cite file:line or declare UNGROUNDED.
   3-round limit, then "read more source" not "try more experiments."

  ↓
⑦ Diagnose lens — cognitive-os/modes/diagnose.md
   Phase 3 Question 0: "Does Ground Truth doc exist? Read it FIRST."
   Phase 3 Question 7: "How many answers are GROUNDED vs INFERRED?"

  ↓
⑧ PreToolUse:Read — catalogue-context-injector.js
   Fires when READING code at catalogued boundaries.
   Matches via FILES: or KINDS: (both deterministic) or text fallback.
   Injects boundary context + Ground Truth REFs before you form opinions.

  ↓
⑨ PreToolUse:Bash — experiment-protocol-guard.js
   Fires when running diagnostic tools (tools/diagnose-*, capture, raw-osc).
   Checks for ~/.anvideck/projects/[project]/investigations/exp-*.md with hypothesis + prediction.
   "Write the prediction BEFORE running."

  ↓
⑩ PreToolUse:Write|Edit — catalogue-context-injector.js
   Fires when editing code at catalogued boundaries.
   Injects: boundary context, error patterns, invariants, Ground Truth REFs.

  ↓
⑪ PreToolUse:Bash — catalogue-id-leak-guard.js
   Fires on `gh issue|pr` and `git commit` — asked of each segment's EXECUTABLE text
   (quoted arguments, `#` comments, and QUOTED heredoc bodies removed — a `<<'X'` body
   is handed to a program verbatim, so no line of it can be the publish; an UNQUOTED
   `<<X` body still substitutes and is left alone), so a mention publishes nothing, while
   wrappers like `sudo`/`env` and `git -C <repo> commit` still count. `git commit-tree`
   and `git commit-graph` are not `git commit`. Exempt: the private locations
   (~/.anvideck and ~/.claude/projects/<slug>/memory/), which carry entry IDs by design
   — though only a `git` command can claim that by naming one; a `gh` body naming a
   private path is publishing that text, not targeting it.
   Reminds (non-blocking) when the text carries a catalogue index key (`vyapti:184`).
   "State the finding in plain language; keep the ID in the private FIX: field."
   SECOND CHECK, same text: a NEGATED CLOSING KEYWORD. GitHub's parser matches a keyword
   beside an issue reference and cannot see a negation placed before it, so a body
   written to prevent a misreading performs the closure it disclaims — "does **not**
   close #244" closed #244. Narrower scope than the ID check, and deliberately so: only
   a pull request DESCRIPTION and a COMMIT MESSAGE, the two surfaces GitHub's linker
   reads. Issue bodies and comments cannot close anything, so firing there would be a
   warning about something that cannot happen. The private-location exemption applies to
   the ID check ONLY — the store is entitled to carry entry IDs and is entitled to
   nothing about closing keywords.

  ↓
⑫ PreToolUse:Bash — shell-rewrite-guard.js
   Fires on every Bash command. Warns when THIS shell (zsh) rewrites an argument
   before the command sees it: a bare `$VAR` in a `for` list or `set --` (iterates
   ONCE, unlike bash), `$var[…]` in a quoted pattern (array subscripting), or a glob
   reaching a flag value unquoted (aborted by `nomatch`). Nine instances of this class
   are catalogued and almost all failed toward "nothing found" — the answer that
   requires no action. Silent on the remedies: `while IFS= read -r`, a `bash -c`
   wrapper, and `$(…)`, which DOES split in zsh.

  ↓
⑬ PostToolUse:Artifact|WebFetch|WebSearch|mcp__*|Read|Grep|Glob — provenance-guard.js
   Enforces the base-layer Provenance Check. Fires when a tool returns data from a
   surface that isn't scoped to this project (account-wide artifact gallery, web,
   any MCP server, or a file read in ANOTHER project's territory). A project is its
   repository, not its directory: a `git worktree` of this repository — where branch
   work lives, so the main checkout stays on the branch hooks run from — is this
   project, while a separate repository with a similar name is not. Injects a one-line
   "EXTERNAL until you confirm origin" reminder. "Grounding asks is-it-real; this asks
   is-it-real-for-THIS-project." Dedupes once per (surface, target) per session.
```

## Hook Files

| Hook | Trigger | File |
|------|---------|------|
| Tree lock guard — **ENFORCING, may refuse a call** | PreToolUse:Bash\|Write\|Edit\|MultiEdit (a tree op the repo's policy bans; any tree mutation while a test gate is reading that same tree). Inert for a repo with no entry in `~/.claude/tree-guard.json` | `~/.claude/hooks/tree-lock-guard.js` |
| Structure guard — **ENFORCING, may refuse a call** | PreToolUse:Write\|Edit\|MultiEdit (a Write or Edit that adds a NEW divergence from the design's component graph, or a NEW cycle, starting in the edited file, judged against the package's baseline). **MultiEdit is registered but NOT judged** — the tool is not offered on Claude Code 2.1.270 or 2.1.282, so its shape has never been observed; one in a registered package is reported NOT MEASURED once per session. Inert for a package with no entry in `~/.claude/structure-guard.json` or the root-owned lock directory (#680) | `~/.claude/hooks/structure-guard-hook.js` |
| Write scope — **ENFORCING, may refuse a call** | PreToolUse:Write\|Edit\|MultiEdit (a write, by `file_path`, outside the radius of the task this session placed with `scripts/write-scope.js --place`: the ruled jobs PLACE names, their member files from the ledger, callers of a door the task changes, declared new files in a named home, and what was widened). An answer that needs the owner's ruling ("couldn't tell", no existing home, a home with no ruled job near the task) refuses outside those files; no placed task, a stale or unreadable record, or a file outside the ledger's corpus allows and says so once per session (#716) | `~/.claude/hooks/write-scope-guard.js` |
| Structure merge check — **ENFORCING, may refuse a call** | PreToolUse:Bash, registered with `"if": "Bash(gh pr merge:*)"` — but on Claude Code 2.1.314 that filter still starts the hook for about 28% of Bash calls, nearly all of them not merges (measured 2026-10-16..10-30 from the hook meter: 7,303 runs against 25,898 for an unfiltered Bash hook; #706), so the script's own `gh … merge` test is what keeps it to merges. For a merge it judges the pull request's head commit with `scripts/structure-guard.js --ref`, and refuses the merge when the branch ADDS a violation the design does not allow and the baseline does not hold, whichever door wrote it (#667) — the commit it branched from is judged too, and what the default branch already carried is said beside the merge, never held against it. Could not look (no network, unknown pull request, a design edited since arming, a guard that crashed) allows the merge and says so on it. A merge belongs to every registered package whose checkout's `origin` is the same repository — the same one, not the same spelling: a name spelled as the `origin` is matched with no network call, and any other is compared by GitHub's numeric id for both sides (`gh api repos/<owner>/<name>`, remembered for a week in `~/.claude/structure-guard-cache/repo-identity.json`), so a repository renamed on GitHub whose checkout still names the old one is judged under either name (#705). When that id cannot be looked up the merge is allowed NOT MEASURED, said and recorded; only a repository GitHub says is a different one, or does not exist, passes in silence | `~/.claude/hooks/structure-merge-hook.js` |
| Structure after a shell command — **reports, cannot refuse** | PostToolUse:Bash (#744). The edit-time guard judges Write and Edit only; a heredoc or `sed -i` landing the import it had just refused was observed passing in silence (Claude Code 2.1.318, bypass-permissions mode). After every shell command, each registered package — as registered, and its copy in the worktree the command ran in — is compared with the guard's graph cache: a corpus file whose size or mtime differs from the cached entry has changed since the guard last read it. Nothing changed ends after one directory walk. Otherwise the graph is rebuilt through the same cache and judged against the baseline, and each violation the baseline lacks whose edge starts in a changed file is said in the same turn, once per session per violation, with the remedy and the baseline command. A checkout the guard never read has no cache to compare with, so everything the baseline lacks is said once, marked as possibly older than the command. It cannot undo a write: the merge check stays the refusal. Since #771 it also judges what an edit is judged by, within the hook's budget. The project's own check (#600), when set to refuse, runs on each changed file in report mode and says every reach its exception list does not allow. A change to one of the check's own files is said as a change to the check itself, unless a go was given since the last look or the file is back to its committed content. The symbol rules (door, reads) are measured over the changed files only. A file or rule the budget does not reach is NOT MEASURED, by name. A command run inside any checkout of a registered repository also walks that repository's other worktrees the guard has already read. Not seen: a script writing into another repository's checkout without naming its path, and a worktree the guard has never read. Could not look (an unreadable design or baseline, a design edited since arming, no TypeScript, a crash) is said once per session | `~/.claude/hooks/structure-bash-hook.js` |
| GT session status | SessionStart | `~/.claude/hooks/ground-truth-session-start.js` |
| Task area | SessionStart (a registered package in the session's checkout, or a declared task): the task's top candidate homes with their distances, the doors into them, and the view disagreements — or NO EXISTING HOME, or COULDN'T TELL with the reason (#718) | `~/.claude/hooks/session-area-start.js` |
| Debug grounding gate | UserPromptSubmit (debugging keywords) | `~/.claude/hooks/debug-grounding-gate.js` |
| Named-entry delivery | UserPromptSubmit (prompt names catalogue entry ids) | `~/.claude/hooks/named-entry-delivery.js` |
| Experiment protocol guard | PreToolUse:Bash (diagnostic tools) | `~/.claude/hooks/experiment-protocol-guard.js` |
| Publish-text guard (catalogue IDs; negated closing keywords) | PreToolUse:Bash (`gh issue\|pr`, `git commit`; the ID check skips the private locations, the closing-keyword check covers only a PR description and a commit message) | `~/.claude/hooks/catalogue-id-leak-guard.js` |
| Shell rewrite guard | PreToolUse:Bash (idioms zsh rewrites — bare `$VAR` in `for`/`set --`, `$var[…]`, unquoted globs) | `~/.claude/hooks/shell-rewrite-guard.js` |
| Catalogue context injector | PreToolUse:Read\|Write\|Edit\|MultiEdit (catalogued boundaries) | `~/.claude/hooks/catalogue-context-injector.js` |
| Anvideck checkpoint | Stop (dirty ~/.anvideck) | `~/.claude/hooks/anvideck-checkpoint.js` |
| Route logger | PostToolUse:Read (reads of a cognitive-OS spec, a project catalogue, or an installed workflow — the last recorded durably as a proxy for command use) | `~/.claude/hooks/anvi-route-logger.js` |
| Provenance guard | PostToolUse:Artifact\|WebFetch\|WebSearch\|mcp__*\|Read\|Grep\|Glob (non-project-scoped results) | `~/.claude/hooks/provenance-guard.js` |

`test/hook-table-parity.test.js` holds this table to the registrar. It imports
`REGISTRATIONS` from `scripts/register-hooks.cjs` rather than re-reading it, so the list
that wires a hook and the list that documents one cannot disagree. Asserted: the set of
**files**, in both directions — registering a hook without adding its row fails the
suite, and so does a row naming something nothing registers — and, for each file, that
every **event** the registrar hangs it off appears in its Trigger cell. Not asserted:
the rest of the Trigger prose. The matcher detail and the parenthetical are written for
a reader, so a row can still be imprecise about exactly when a hook fires; it can no
longer be wrong about which hooks exist or which event they hang off.

Before that check existed the table listed 8 of 9: the route logger was live and
undocumented here while appearing in §Registered In, so the document contradicted itself
in two places a reader has no reason to compare.

## Boundary Matching

The catalogue-context-injector uses two matching strategies:

1. **FILES: field (deterministic)** — dharana boundary entries list their files explicitly:
   ```
   ### B2: AudioInterpreter ↔ SuperSonicBridge
   FILES: src/engine/interpreters/AudioInterpreter.ts, src/engine/SuperSonicBridge.ts, src/engine/SoundLayer.ts
   ```
   The hook checks if the tool's file_path matches any entry in the FILES: list.

2. **KINDS: field (deterministic)** — comma-separated globs matched against the
   repo-relative path, ORed with `FILES:`:
   ```
   ### B7: Verification surface
   KINDS: **/__tests__/**, *.test.ts, examples/_probe-*, examples/_diag-*
   ```
   A pattern containing `/` matches the full relative path; one without matches the
   basename, so `*.test.ts` works at any depth. Indented continuation lines fold into
   the field, so a long list may wrap; a line at column zero begins something else.

   **A single `*` is one path segment wide; `**/` spans zero or more directories.** Both
   fields compile through the same engine (`globBody` in `hooks/currency.js`), so the
   rule an author learns in one is the rule in the other. This differs from git's default
   pathspec, where `*` crosses `/` — and until #195 the freshness gate took git's reading
   while the injector took the engine's, so one live declaration mapped six files for one
   consumer and one for the other. The engine is now the only reading; git supplies the
   file list and no longer interprets it. A declaration that selects less than its author
   meant is reported by `currency-report.js --lint` as `narrow-glob`, with the wider
   pattern quoted, because the check that asks whether a declaration selects *anything*
   cannot see a declaration that selects *some*.

   `FILES:` asks *where a file sits*. `KINDS:` asks *what a file is*, and that is a
   question some entries can only answer that way. Verification artefacts — tests,
   probes, diagnostics, gate scripts — sit nowhere in particular: a probe belongs to
   whatever it is probing this week. They are therefore at no catalogued boundary,
   and the files whose authoring most needs a project's verification discipline are
   exactly the files that would otherwise receive none of it.

3. **Text fallback** — if neither field matches, matches filename/CamelCase parts against boundary content.

`FILES:` and `KINDS:` are preferred — both are deterministic and don't rely on boundary descriptions mentioning module names.

### CHECKS: — the actionable half

Selecting the right entry is not sufficient on its own. The injected message is
assembled from a fixed set of named fields (silent-failure modes, "Observe THEIR
side", hetvabhasa headlines, vyapti headlines, REFs) and never carries an entry's own
prose — so an entry can be matched and still deliver a header with no checklist in it.

`CHECKS:` is a block of list items, terminated by the first line that is not one,
emitted verbatim and placed ahead of the catalogue digests:

```
CHECKS:
- print the subject count outside the loop that consumes it
- show the check RED on the unfixed arm before believing it GREEN
```

An item may also sit on the field's own line (`CHECKS: - print the subject count …`),
which is what an author writes when replacing the template's placeholder in place.
Content there that is *not* a list item is never promoted to a check — an unreplaced
placeholder must not become advice the entry never gave. When the field is present but
yields no items, the injection says so rather than passing over it: a field that could
not be read has to be distinguishable from a field nobody wrote, which is the same
requirement §Currency makes of an unknown verdict versus a clean one. That report is
only possible for `CHECKS:`, because the entry carrying it was selected and there is an
injection to say it in; a `KINDS:` nobody could read means no entry was selected and no
message exists, so the remedy there is tolerance in the parser.

Keep it short and checkable. What an entry asks you to *do* is the part that has to
survive being skimmed, and everything below it is reference material that can run to
tens of kilobytes. The text lives in the project's catalogue rather than in the hook
on purpose: a hardcoded list would ship one project's hard-won lessons to every other
project, which is the wrong-project-knowledge failure `test/injector-ownership.test.js`
already guards against.

Both fields are optional and purely additive — a catalogue that has never heard of
them produces the same injection as before.

## Catalogue & Artifact Path Resolution (single source of truth)

Every hook resolves catalogues, Ground Truth docs, and investigations through the
**same ordered candidate list** in `hooks/anvi-paths.js`. First existing wins, so a
project-local location always overrides the centralized one. Two layouts are supported;
no project has to migrate:

| Kind | Candidate order (first that exists wins) |
|------|------------------------------------------|
| `.anvi/` (catalogues) | `root/.anvi` → `root/artifacts/.anvi` → `~/.anvideck/projects/[name]/.anvi` |
| `ref/` (Ground Truth docs, sources) | `root/ref` → `root/artifacts/ref` → `~/.anvideck/projects/[name]/ref` |
| `investigations/` (experiment protocols) | `root/investigations` → `root/artifacts/investigations` → `~/.anvideck/projects/[name]/investigations` |

**`root` is the project the working directory is IN, not the working directory.**
A working directory is not fixed for a session — a shell `cd` persists and arrives
in the payload every hook receives — so anchoring the list at exactly `cwd` made a
project's catalogues unreachable from `hooks/` or `test/`, reported as `not found`
rather than as "looked in one place". `projectAnchor(cwd)` answers it once, for
every consumer: **the nearest ancestor holding a `.anvi`, never past the git
toplevel when there is one.** No such ancestor → `cwd` itself, exactly as before.

The walk is what makes a subdirectory usable; the bound is what stops a vendored
repository checked out inside a project from inheriting its host's catalogues. The
bound is an upper limit rather than the target, which is why a directory inside the
store still resolves to its store project rather than dying at the store root,
which holds no `.anvi` at all. Both stopping conditions were measured across the
fleet and neither is correct alone.

`[name]` is `basename(root)` — the project's name, never a subdirectory's. That
narrows the reach of a name rather than extending it: wherever containment answers,
the name is not consulted. When workflows/skills say `.anvi/` (or hedge it as
"`.anvi/` (or `~/.anvideck/projects/[project]/.anvi/`)"), that shorthand means **"the
`.anvi/` resolved by the order above."** This table is the one authoritative definition —
the hooks and the docs must agree with it, not with each other ad hoc.

**"Where do I look" and "what do I own" are different questions, and only the first
may use the name.** The candidate order above is a search: the basename entry is a
place to *try*, and a hit there is then gated by the binding record, so a directory
cannot reach a store project merely by being named like it. Ownership is the other
question — "is this path inside the store project this directory owns?" — and it is
answered only by `ownStoreProject(cwd)`, from the realpath of the `.anvi` the anchor
walk found. It uses the same `projectAnchor` the candidate list does, and that is not
a tidiness point: adding the walk to resolution alone would be worse than adding it
to neither, because a project would then read its own knowledge from a subdirectory
and be told in the same breath that the knowledge was another project's. For the same
reason the binding check takes the caller's identity from the project root — a record
with no remote is keyed on WORKTREE PATH, so a subdirectory measured against it
matches nothing and is refused as a mismatch. Answering
it from the name instead is what let a same-named stranger read another project's
catalogues unflagged while a renamed working copy saw its own reported as foreign.
Null from `ownStoreProject` means nothing proves ownership, which is a reason to
treat store paths as external, never a reason to fall back to the name.

**"Where is this file STORED" and "what repository are its CONTENTS about" are a
third pair of different questions, and only some artifacts separate them.**
`projectRootFor(filePath)` walks up to the nearest directory holding `.git` or
`.anvi` and answers the first — which is what relativising a path and matching
`FILES:` need, because those compare against where the file actually sits. For
nearly every file the second question has the same answer, since a source file is
stored in the repo it talks about. A **catalogue is the exception**: it lives in
the central store and its `REF:` paths name files in the project's working tree.
Walking up from one stops inside the store, a repository that has never contained
any of those paths, so every reference classifies as "outside this repo", every
entry falls through to unanchored, and a freshness report reads uniformly blank —
while still inviting the reader to stamp the entries as re-validated. Blank at
exactly the moment it steers the work, because a re-validation pass *is* an edit
to a catalogue. Both spellings land there: a repo-local `.anvi` is a symlink into
the store and the walk resolves through realpath first.

So anything asking a question ABOUT a file's contents — drift above all — resolves
through `subjectRepoFor(filePath, sessionCwd)`, which returns `{ repo, reason }`.
Outside the store it is the same walk, so ordinary files are untouched. Inside it,
the answer comes from the store project's **provenance record**, the same record
the binding gate reads, so the two can never disagree about which working tree a
store project belongs to — the record decides, the store directory's name never
does. Where a record lists several worktrees the session's directory picks which
checkout to ask; it can never pick a different project, so this is not the ambient
anchor returning through a side door.

The record is read in one place, `recordedCheckoutsOf(storeProject)`, and the
provenance guard asks it too. That covers the other direction: from a working
directory inside a store project, the checkouts its record lists, together with
their worktrees, are this project and not another one. Without the record nothing
on disk links the store to the repository, and the project's own checkout was
reported as foreign from the place its catalogue entries are written.

It answers on a **smaller domain** than the walk — it declines where the walk
always produced something — so the gap is handed back as a stated `reason` rather
than left to fall to the permissive side. A consumer that cannot determine the
repository must say freshness was **not assessed**, name why, and **not invite a
stamp**: a stamp asserts an entry was re-confirmed, and soliciting one there asks
for a confirmation at the one moment nothing could be checked. An entry that WAS
looked at and simply has nothing diffable keeps its invitation — "I could not
look" and "I looked and found nothing to diff" are different sentences.

**A consumer that REPORTS what it found must not use the plain resolver.**
`resolveDir` answers with a directory or `null`, and `null` carries two meanings a
reporting consumer must keep apart: *there is nothing here* and *there is something
and you may not have it*. Merging them is not cosmetic — every hook that did told
its reader the knowledge was **missing**, and then offered, as the remedy for missing
knowledge, to create some. `/anvi:ground` writes `ref/sources/` into the store project
this directory's **name** selects, so that advice aimed a write at exactly the project
the caller had failed to prove it owned: the guard held and its own outcome was
reported as its opposite. It also failed in the direction that erases the evidence —
a withheld project reads exactly like one that never had knowledge, so the signal that
would prompt someone to fix the binding is the signal that disappears.

So `resolveDirForRead(cwd, kind)` returns the distinction as a **value** —
`{ dir, refused, notice }` — where `notice` is the same sentence the stderr line
carries, from the same builder, so the two channels cannot drift apart again. Writing
the reason only to stderr is not reporting it: a true message nothing acts on is
indistinguishable from silence. Resolution is **per kind**, so a caller can be served
its own local catalogues and refused a store-backed reference area in the same breath;
report each kind's outcome, not the project's.

And **key the refusal on whether the caller may write, not on what happens to exist.**
Most store projects have catalogues and no `ref/`, so a guard asking "was `ref`
refused?" reads *nothing here*, takes the honest-absence branch, and prints the advice
verbatim to a caller that was just refused. `test/hook-refusal-reporting.test.js`
derives the door set from the code and drives real hook processes through every
refusal state, so a new hook that resolves and mis-reports fails the suite.

**A consumer whose own COVERAGE depends on the read must say when it was narrowed.**
Not every consumer serves knowledge — the catalogue-id leak guard grades outward text
against the catalogue, and two of its four checks cross-reference real entries. A
refusal empties the set they gate on, both go dark, and the output stays identical to
a clean run, on the one path where content becomes public. Declining to guess is
right: without the catalogue there is nothing to tell a real entry id from `MD5`. The
narrowing is what must be reported — which tokens went unverified, why, and the remedy
— stated as coverage rather than as a finding, since the check decided nothing about
them. Silence would leave a degraded guard indistinguishable from a guard that looked
and found nothing.

Rationale: before this was unified, the three hooks each checked a different subset of
locations and silently failed on the layout they didn't handle (e.g. the injector
no-op'd on projects using `artifacts/.anvi`; session-start reported "no GT docs" on
centralized projects). See issue #5.

## What Each Prevents

| # | Failure mode | Prevented by |
|---|-------------|-------------|
| 1 | Starting session without grounding awareness | ① — status injected at session start |
| 2 | Forming hypothesis without reading source | ②③④ — Ground Truth injected before thinking starts |
| 3 | Reading code at boundary without knowing its traps | ⑥ — fires on Read, not just Write |
| 4 | Guessing without citing code | ④⑤ — agent must cite file:line or say UNGROUNDED |
| 5 | Running experiments without prediction | ⑦ — protocol guard checks for exp-*.md |
| 6 | Writing code without knowing boundary context | ⑧ — catalogue injector fires on Write/Edit |
| 7 | Retrying failed approach endlessly | ④ — 3-round limit, then "read more source" |
| 8 | Adding ungrounded catalogue entries | ④ — post-resolution update requires REF field |
| 9 | A hook silently dying and nobody noticing | `test/hook-liveness.test.js` — every hook must prove it still speaks |
| 10 | A version offered by `--version-list` that cannot actually be installed | `test/changelog-tag-parity.test.sh` — every advertised version has a tag, every tag an entry; only the unreleased newest is exempt |
| 11 | A maintenance instruction still premised on a claim that has since gone stale | `test/vendored-doc-contract.test.js` — `bin/lib/VENDORED.md`'s patched/pristine table is derived from git history on every run, so a wholesale re-vendor can never stay advised for a module carrying anvi work |
| 12 | A withheld project reported as one that never had knowledge — and advised to create some | `test/hook-refusal-reporting.test.js` — real hook processes against a hermetic store, in every refusal state, asserting no hook claims absence or names a remedy that writes |
| 13 | A test, probe or gate script belonging to no boundary, so the verification discipline it most needs never arrives | `test/injector-kind-match.test.js` — `KINDS:` selects on what a file IS and `CHECKS:` delivers the entry's actionable half; asserted against a file matching no kind, so the glob is proven to exclude |
| 14 | A matching field written in a shape its parser does not read, dropped without a word — so an author who wrote the field and an author who wrote nothing get the same silence | `test/injector-kind-match.test.js` — the wrapped `KINDS:` and the inline `CHECKS:` are each asserted against the well-formed form as a control, and a `CHECKS:` read as empty must SAY so |
| 15 | A test that exists and is never run — covered only by whoever remembers to type its name | `scripts/run-tests.js` — derives the list from the filesystem, prints the discovered count beside the pass count, and fails on an untracked test file |
| 16 | An install that finished and an install that did nothing reporting the same status, so no caller can tell either from a real failure | `test/install-exit-status.test.sh` — 0 only for a run that both completed and landed, 2 for a prompt nothing could answer; every success case also asserts the install arrived, since "exits 0" alone is met by an installer that exits 0 having done nothing |
| 17 | A declaration that selects SOME of what its author meant — as silent as one that selects none, and invisible to a check that only asks whether anything was selected | `test/currency-narrow-glob.test.js` — the hook's count and the gate's count are asserted EQUAL rather than each asserted alone, since a per-consumer test passes over two self-consistent components that disagree; and the narrowing is reported with the wider pattern quoted |
| 18 | A green freshness verdict read as "the reference is correct" when it only says no cited file moved — so a symbol renamed before the stamp is vouched for indefinitely | `test/currency-ref-symbol.test.js` — `ref-symbol-gone` reports a cited name the repo no longer holds anywhere; the four ways a CORRECT entry could be accused (narrative, inverted citation, an entry asserting the name is gone, a citation into a vendored file) are asserted as silences beside a positive that fires, and the search excludes the catalogues themselves, since the entry making the citation contains the name and would otherwise prove its own subject alive |
| 19 | The always-loaded instruction surface growing a line at a time with nothing to say so — and a re-measurement that rewrote its own baseline, so "compare against the baseline" compared the surface with itself | `test/surface-limit.test.js` — the shipped `cognitive-os/` files are counted against `references/surface-limits.json` on every suite run; counting never writes the limits (only `--write-limits` does, in the same diff as the growth); the count uses no word list, so growth in new vocabulary still counts. **It limits size, not compliance** — the machine `CLAUDE.md` and `MEMORY.md` are reported by `scripts/surface-count.js`, never enforced, against limits kept in the project's store (`<store>/surface-limits.json`), since a machine's numbers in a shipped file would describe someone else's files on every other install |

## Liveness — a quiet hook and a dead hook look identical

Hooks here come in two categories, and the rule below is written for the first.

**Annotating hooks — all but two.** Each wraps its body in a blanket catch and always
exits 0. That is correct and non-negotiable *for these*: an optional annotation must
never cost the user the thing it annotates, so a guard that cannot decide stays quiet
and the call proceeds.

**Enforcing hooks — a deliberately small second category (anvi #391).** Four exist:
`tree-lock-guard.js`; `structure-guard-hook.js`, which exits 2 with a deny when an edit
adds a new divergence from the design's component graph; `structure-merge-hook.js`, which
does the same for a `gh pr merge` whose head carries one; and `write-scope-guard.js`, which
refuses a write outside the placed task's radius (§Hook Files has their rows; the
structure guard's own section describes the first two of these, §Write Scope the last). What follows was written for the tree-lock guard. It may refuse a tool call, because the failures it catches are
not recoverable by re-deriving an answer — a destroyed uncommitted change, or a test
gate that read a tree while it moved and reported a number that looks exactly like a
real pass. There is no artifact afterwards that distinguishes that number from a true
one, which is why an advisory line is the wrong instrument. The asymmetry is the whole
argument: a false positive costs one rephrased command, a false negative costs work
that cannot be recovered by inspection.

Because it can refuse, the tree-lock guard carries five conditions the annotating hooks do not:

1. **Refuse only the unambiguous.** A command the guard cannot classify is *allowed*.
   A guard that guesses trains reflexive overrides, which is the failure it exists to
   prevent.
2. **Carry the remedy in the refusal.** The message names the sanctioned alternatives,
   so the fix arrives when it is needed rather than living in a document.
3. **Provide a logged escape hatch, not an absent one.** A wall with no door sends the
   pressure into routing around the guard. `TREE_LOCK_OVERRIDE=1` passes and is
   appended to `~/.claude/tree-guard-overrides.log`, so a bypass is auditable rather
   than impossible.
4. **Fail open on its own bugs.** The blanket catch stays. A guard that throws must
   allow — otherwise a typo in the guard bricks the session.
5. **Be opt-in per repo, inert by default.** Policy lives in `~/.claude/tree-guard.json`
   keyed by repo path, so no file is added to any project and installing the hook
   changes nothing for a repo that has not asked for it.

A refusal must be triggered by a **command, never by a mention of one** — every match
is taken at an unquoted, non-heredoc offset via `hooks/shell-spans.js`. Both of this
guard's own early bugs were that same class: it matched its own caller's `ps` line, and
it refused commands that merely quoted the banned op.

The rest of this section applies to both categories. **The guard fails open** — it cannot
distinguish *"nothing to say"* from *"threw on every call"*. A typo'd import, a
renamed export, a changed payload field: all collapse into silence, and silence is
also what healthy output looks like. The hooks that inject **reminders** are the worst
case — nobody misses advice that never arrives.

This is not theoretical. Three hooks were found dead or half-dead this way, each
invisible to a green unit suite: a call to an unimported function (the currency
verdict vanished while checks still injected), a cache key missing a dimension (a
nudge outlived the action it asked for), and a gate reading a payload field the
harness never sends (**it had never fired once**).

**The rule: keep the catch-all, but make success observable somewhere.** A feature
allowed to be silent in production must be loud in a test, or it has no witness.

- `node test/hook-liveness.test.js` — spawns each hook the way the harness does,
  against a fixture project it builds, and requires what the hook is *supposed* to
  inject to actually arrive. It also asserts the earned silences (a non-debugging
  prompt, an in-envelope read, a satisfied protocol), so a hook that fired on
  everything could not pass by firing on everything.
- **Feed the documented payload, not the one the hook expects.** A test written
  against the hook's own assumed shape proves only that it can parse itself — that
  is precisely how the dead gate passed review.
- **Coverage is derived from the registration table**, so a hook added to the chain
  without a witness fails the suite rather than being silently uncovered.
- **Verify from the shipped artifact** — commit, then
  `git worktree add --detach <absolute path> <sha>` and run the suite in *that*.
  The working tree hides staged/unstaged splits, and such a split is how a dead hook
  reached a commit once already. A worktree cannot see uncommitted work, which is the
  point. Give it an absolute path, or git resolves it inside the repo and leaves a
  second checkout as untracked clutter.
  Not `git archive HEAD | tar -x`: several checks are repo-aware and throw without a
  real `.git`, so an extracted tarball reports failures that belong to the harness and
  are indistinguishable from a regression. The likeliest reading of those reds is
  "the suite is broken, ignore it", which costs more than the check was worth.
- **A presence assertion that could match twice is not a witness either.**
  `ok(/needle/.test(haystack))` says only that the needle occurs SOMEWHERE, so when it
  occurs more than once the case cannot say which occurrence carries the rule, and
  deleting the governed one leaves it green. `node scripts/blind-assertions.js [pattern]`
  runs the suite with the check attached and reports each such assertion over the number
  of presence checks it examined — a count with nothing to divide by is not a rate. It is
  advisory, not a gate: it reports rather than fails, because a guard at this precision
  that could block a merge would be weakened or deleted by whoever hit it first. Read the
  findings; the remedy is to count the occurrence that carries the rule, or to narrow the
  needle until it is unique. Where any occurrence genuinely will do, say why on the
  assertion's own line — `// presence: <why>` — and the check sets it aside; a marker with
  no reason changes nothing, and the report counts every assertion a marker set aside
  beside the rate, so the list cannot shrink unseen. The check itself is silent when it
  finds nothing, which is what makes attaching it to a whole run cost nothing.
- **Falsify, don't assert.** Break the thing each case guards and confirm it goes
  red. An integration test that has never failed is a claim, not a witness.
  `node scripts/falsify.js <spec.js>` runs the matrix and is the part worth not
  retyping: it refuses a dirty tree, runs the unmutated control at BOTH ends and
  compares the assertion COUNT rather than pass/fail, proves each edit landed by
  exact length arithmetic before believing a result, and separates assertion lines
  from a suite's own summary line by INDENTATION — measured across the suite, and
  the discriminator that actually holds, since the 21 summary lines are written
  three different ways. Score on whether THAT LINE reddens by name; the runner
  grades against the assertion you named and a breadth ceiling you set, and lists
  every assertion no mutation ever reached, which is where an enumeration written
  from your model of the code rather than its branches shows up.
  **For a guard that CLASSIFIES, score both directions.** Reddening-is-success
  mutations establish only that it catches defects; they cannot see it flagging
  legitimate input, which is the failure that gets a guard weakened or deleted rather
  than merely leaving the status quo. Mark such a mutation `mustNotRedden: true` — its
  pass is silence, and it reports HELD or FLAGGED rather than asking you to read
  WITNESSED backwards. A mutation must declare exactly one direction; both or neither
  is refused before the control runs, because a default picks a direction silently and
  the report then reads as authoritative about a question nobody asked.

**A hook is a process per event, and that cuts both ways.** Anything a hook
deduplicates in a module-level variable is deduplicated against nothing: the
variable is reconstructed on every `Write`, every `Edit`, every prompt. The
resolver's own explanations — the split-brain warning and the binding decline —
hit this, and repeated their full text on every tool call in an unbound project.
So **every hook that requires `anvi-paths.js` must call `adoptSession(data.session_id)`
right after parsing its payload**, which scopes those explanations to the session
instead. `test/hook-session-scope.test.js` derives that door set from the code
rather than listing it, so a new hook that resolves and forgets fails the suite.
The CLI must **not** adopt: one invocation is one process, its per-process dedupe
is already correct, and sharing a session marker would let a hook silence a
command the user ran on purpose — the test asserts that direction too.

**Call a newly-added export defensively.** The same blanket catch that keeps a
hook from blocking will swallow a `TypeError` from calling an export the installed
resolver does not have yet — a partial install, a half-finished upgrade — and the
hook exits 0 having done nothing. That is the failure this whole section is about,
reached from the other side. Guard the call (`if (adoptSession) adoptSession(…)`)
so version skew degrades to the older behaviour instead of to silence, and test it
by stripping the export from a copied tree — asserting it is genuinely absent
first, so a pass cannot mean the skew never happened.

### Running them all — an unrun test and an absent test look identical

`node scripts/run-tests.js` runs every `test/*.test.js` and `test/*.test.sh`.
`-v` shows output for passing files too; a bare word filters by filename.

The list is **derived from the filesystem and never written down** — the same rule
this section applies to hooks, applied to the tests themselves. A hardcoded array
would move the defect up one layer: the runner would go green over a domain that had
quietly stopped matching the repo, and a green over a shrinking domain is the most
reassuring output a runner can produce. That is why the **discovered count is printed
on every run**, not just on failure; the pass count means nothing without it.

Two things it checks that a plain loop would not:

- **A test file that is not tracked by git fails the run.** The count is cross-checked
  against `git ls-files`, which reads the index rather than the directory and so
  answers a question `readdir` cannot. An untracked test passes locally and does not
  exist for anybody else — green here, absent everywhere else.
- **A suite that reports failures and exits 0 fails the run.** The exit code is the
  verdict, because the suites print their tallies in several different shapes and
  parsing prose to decide pass/fail would make the runner depend on wording. The
  tally is still read, but only to catch the case the exit code cannot express: a
  harness that has lost the ability to fail.

## Registered In

`~/.claude/settings.json` — hooks section (wired by `scripts/register-hooks.cjs`; one line per
event and matcher, held to its `REGISTRATIONS` in both directions by `test/hook-table-parity.test.js`):
- `SessionStart`: ground-truth-session-start.js, session-area-start.js
- `UserPromptSubmit`: debug-grounding-gate.js, named-entry-delivery.js
- `PreToolUse:Bash`: tree-lock-guard.js (enforcing), structure-merge-hook.js (enforcing, only for `gh pr merge`), experiment-protocol-guard.js, catalogue-id-leak-guard.js, shell-rewrite-guard.js
- `PreToolUse:Write|Edit|MultiEdit`: tree-lock-guard.js (enforcing), structure-guard-hook.js (enforcing), write-scope-guard.js (enforcing), catalogue-context-injector.js
- `PreToolUse:Read`: catalogue-context-injector.js
- `PostToolUse:Bash`: structure-bash-hook.js
- `PostToolUse:Read`: anvi-route-logger.js
- `PostToolUse:Artifact`: provenance-guard.js
- `PostToolUse:WebFetch|WebSearch`: provenance-guard.js
- `PostToolUse:mcp__.*`: provenance-guard.js
- `PostToolUse:Read|Grep|Glob`: provenance-guard.js
- `Stop`: anvideck-checkpoint.js

`absent-warrant-check.js` ships but is **deliberately not registered** — see §Absent-Warrant
Instances for why, and for the condition that must be met before it is re-added. Other tools
(GSD, for one) register their own hooks in the same file; the registrar does not wire them,
so they are not listed here.

**Whether this machine registers them is said every session (#836).** A row added to
`REGISTRATIONS` reaches a machine only when the installer runs again. On a dev install nothing
else says so — the hooks are links into the checkout, so a merge updates their code and
`VERSION` alike — and `structure-bash-hook.js` went unregistered on the owner's machine from
2026-11-20, when it was added, to 2026-12-23: the last install had run on 11-16. The session-start
banner now says `🪝 HOOKS: N of M registrations present (… in user settings, … in admin settings)`,
naming any row MISSING (exactly what `register-hooks.cjs` would add) and any user registration whose
file is gone, with the remedy (`./install.sh --sync`). Settings that cannot be parsed are NOT
CHECKED. It is silent only where the user settings hold no anvi hook at all — no harness ran the
banner then. Rows the registrar does not list, like the absent-warrant check above, are not its to
name.

**The order within a line means nothing at runtime.** Every hook that matches a tool call
runs concurrently — those in one group and those in different groups alike. Observed on
Claude Code 2.1.291 (#620): two hooks on one event, one sleeping 2 s, started within the
same millisecond whichever was listed first, and the same held across two matcher groups.
So an enforcing hook's refusal and an annotating hook's context arrive together whatever
their positions, and nothing about a refusal can depend on where it is listed.

Registration says the harness will RUN a hook. It does not say the hook can LOAD what it
imports, and those are different questions once hooks share modules. After registering,
`register-hooks.cjs` asks the second one (`scripts/hook-imports.cjs`): for every registered
hook present in the install, each `require('./x.js')` is resolved the way Node will resolve
it — from the hook's **realpath**, not from the install directory.

That distinction is the design. A symlinked hook loads its siblings out of the repo it
points into, so a dev-mode install is healthy with no copy of the module beside it; asking
"is the file in `~/.claude/hooks/`" would report every dev install as broken. What is
actually being caught is a **stale** install — one made before a shared module existed,
where the importing hook's `try/catch` swallows the failure and the hook runs with its
feature silently switched off.

Reported, never fatal: `install.sh` runs under `set -euo pipefail`, so a non-zero status
here would abort an otherwise healthy install over a diagnosis. The output names the remedy
and prints its denominator, because a sweep that examined nothing looks exactly like a clean
one.

## Retiring an Artifact

Installing is not the whole contract: something that stops being shipped has to
stop being installed, or it keeps answering from a frozen copy nobody will ever
update again — and a dev-mode install, being a symlink to the repo, tracks the
removal at once, so the two modes silently disagree about what the user has.

Which mechanism applies depends on who else may write to the directory:

| Where | Authority for removal | When |
|---|---|---|
| Inside `~/.claude/anvi/` — anvi's own tree | **Derived**: the shipped directory is the manifest, so installing it replaces it | every copy install |
| A directory anvi no longer ships at all | **Listed**: `RETIRED_ANVI_DIRS` in `install.sh` | `--migrate` only |
| `~/.claude/hooks/` — shared with other tools | **Listed**: `REMOVED` in `scripts/register-hooks.cjs` | `--migrate` only — the files on every install (a Copilot-only one runs `--prune --files-only`, #631), the registrations only where Claude Code is selected |
| `~/.claude/skills/` — shared with other tools | **Listed**: `RETIRED_SKILLS` in `install.sh` (by directory) | `--migrate` only |
| `~/.claude/agents/` — shared with other tools | **Listed**: `RETIRED_AGENTS` in `install.sh` (by file) | `--migrate` only |

A name that is still shipped is never removed by either list, whatever the list
says — otherwise a maintainer's slip would install and delete it on every run.

Reclaiming is skipped entirely when `~/.claude/anvi` is a symlink: in dev mode
that path **is** the repo, so removing through it would delete the developer's
own source. No mode should reach the copy path over a link any more — the guard
stays as the backstop:

- **A dev install is decided by where the link LANDS**, not by its text — the same
  clone has many spellings (a symlinked parent, `/tmp` vs `/private/tmp`).
- **Same tree:** `--migrate` skips the copy and registers; `--sync` copies nothing and
  relinks the hooks, skills and agents a merge added, then registers the hooks (it
  used to die at `cp`'s "are identical", before linking anything); an interactive
  run says which of those to use. `--no-dev` breaks the link before copying.
- **A different tree** — a worktree, another clone, the temporary checkout
  `--version` installs from — is **refused with exit 3 before anything is written**.
  Copying from it used to write through the links into the linked clone's working
  files and report "Done." with exit 0; on a dev machine those files are the live
  hooks. Repointing is a deliberate `--dev` (or `--no-dev`).
- **`--check` on a dev install** says so and names any hook in the clone that is not
  linked yet — the version always matches there, so "up to date" alone says nothing.

**Not covered:** a skill or agent retired while a **dev-mode** install is active.
Dev mode symlinks each shipped artifact and exits before the copy path, so a
retired one leaves a dangling link until the developer reinstalls without
`--dev`. Stated here rather than handled silently, because the whole reason this
contract exists is that an absent mechanism announces nothing.

## Knowledge Durability — Catalogue Commit Chain

Catalogue entries that aren't committed don't exist (observed: 6 of 7 projects'
knowledge had zero git history until 2026-07-07). Three layers keep `~/.anvideck`
(backed by the private `anvi_artifacts` GitHub repo) committed and pushed:

1. **Entry-level linkage** — hetvabhasa entries carry a mandatory `**FIX:**` field
   (commit sha / PR in the project's repo). `REF:` grounds the claim in source;
   `FIX:` grounds the resolution in history.
2. **Workflow commit step** — the catalogue_update steps in `debug.md` and
   `execute-phase.md` end with an explicit commit+push of `~/.anvideck` using the
   ledger message format: `📝 catalogues: SP-x + SV-y — <symptom>, fixed in <PR/sha>`.
   Rich messages, written while the context is fresh.
3. **Stop-hook backstop** — `anvideck-checkpoint.js` fires when a response finishes:
   if `~/.anvideck` is dirty it auto-commits (`📓 auto-checkpoint: <project> — <files>
   (+new entry IDs)`) and pushes best-effort. No-ops when clean. This is the
   consistency guarantee — layer 2 can be skipped; this can't. Two guards keep it
   from burying layer 2's rich message under its terse one, and they cover opposite
   directions in time:
   - **Quiet period (backwards).** If the store's last commit is younger than 90s
     (`ANVIDECK_QUIET_SECONDS`), it defers this Stop — an author likely just
     committed deliberately, and `add -A` would bury a rich message under the terse
     one. Loss-free: the dirty state persists and the next Stop commits it once
     quiet.
   - **Harvest lease (forwards).** A quiet period can only see a commit that has
     already landed, so it cannot protect a harvest that has not committed yet —
     measured against the store's own history, it would have deferred 2 of 68
     recorded splits, because at sweep time the median gap since the previous
     commit was 456s. So the wrap publishes its intent instead: it takes a lease
     (`anvi-tools harvest-lease acquire`) before writing entries and releases it
     after its own commit, and the hook excludes leased projects from **every step
     that reads or writes the index** — the dirty check, the `add`, the two
     `diff --cached` reads that build the message and the swept ledger, and the
     `commit` itself. Naming fewer than all of them is not a documentation detail:
     until #419 the exclusion stopped at the `add`, and since `add` only ADDS while
     `commit` with no pathspec takes the WHOLE index, a harvest's staged files were
     swept anyway — staging being the first half of committing. **Take the lease
     before the first EDIT, not before the commit**, since the exposure begins at
     the edit. **Scoped, never a global defer** — the store is
     shared with concurrent sessions, and deferring the whole run would delay
     THEIR durability to protect one project's narrative. TTL-bounded (900s,
     `ANVI_HARVEST_LEASE_SECONDS`) and ignored when stale or future-dated, for the
     same reason the quiet period proceeds on clock skew: a backstop must never be
     stalled indefinitely by state it cannot verify. Rule and TTL live in one
     module both sides import, `hooks/anvi-harvest-lease.js` (V7/V21). **A lease
     records its owner** — the session id Claude Code gives every shell
     (`CLAUDE_CODE_SESSION_ID`) — so a second session's `acquire` is refused (exit 3)
     rather than silently shared, and `release` removes only the caller's own lease
     (#636); before that, the first session to finish released the lease another was
     still relying on. A runtime with no session id is anonymous, which shares as before.
   - **When a split happens anyway** — entries written before the lease, or a
     harvest that outran the TTL — the sweep records what it took, per project,
     with the commit sha. `anvi-tools harvest-lease swept` reads it, and the wrap
     names those entries in its own message so the reasoning is findable from
     either commit. A sweep that adds no entries records nothing, so the wrap never
     announces a split that did not occur.
4. **Memory backup (opt-in)** — the same Stop hook also mirrors the current
   project's auto-memory (`~/.claude/projects/<slug>/memory/`) into the store at
   `~/.anvideck/projects/<name>/memory/` so it rides the commit+push above. Memory
   must stay a real dir where the harness reads it (a symlink into the store is
   blocked as a sensitive path), so this is a one-way backup mirror, never read
   back. **Off unless the user consents:** the mirror runs only when
   `~/.claude/anvi-config.json` has `"memorySync": true` — written by the
   `install.sh` "Back up your project memory?" prompt. Absent/false → no mirror.
   - **Resolved from the MAIN worktree.** Both the store envelope and the live-memory
     slug belong to the project, not to the checkout the session happens to sit in, so
     a session in a linked worktree mirrors the project's memory rather than looking
     for an envelope named after the worktree and silently declining (#388). The
     substitution applies only when the worktree and the project are genuinely
     different directories — git reports realpath'd paths while the harness encodes
     the cwd string it was handed, so an ordinary session gets its cwd back verbatim.
     A submodule keeps its own name: git answers with a `.git/modules/<name>` internal
     there, so a resolved root that is not itself a checkout is discarded.
     Residual limit: a project whose path traverses a symlink, driven from a linked
     worktree, still declines to mirror — unchanged from before, never worse.
   - **The catalogues are NOT resolved from the main worktree, and that difference is
     deliberate (#553).** Memory is a backup, written on the project's behalf, so it follows
     the project. Catalogues and Ground Truth docs are served to whoever asks, so a worktree
     gets them only through explicit links: `.anvi` and `ref` pointing where the main
     checkout's resolve. What changed is the silence. Unlinked, every hook that resolves the
     project said nothing, which read as a project without knowledge; measured on this
     machine, 516 of 583 worktree file operations got no catalogues. Now
     `worktreeLinkNotice` in `anvi-paths.js` says it once per session per worktree. The
     session-start hook says it for its working directory, and the catalogue injector says it
     for a file that resolves nothing. The notice gives one `ln -s` line per missing link and
     an `info/exclude` line for any link git would show as untracked, by absolute path. With
     `.anvi` linked but not `ref`, session start offers the link instead of `/anvi:ground`,
     which would have created a reference area under a store project named after the
     worktree. A worktree served a different directory's copy (a store project sharing its
     folder name) is named as such. A worktree of a project with no Anvi knowledge stays
     silent.

### Currency — is a catalogue entry STILL real?

The third gate, alongside Grounding ("is it real?") and Provenance ("is it real
HERE?"). A catalogue entry is a frozen inference; the code its `REF:` points at
drifts underneath it. Currency detects **drift since the entry was last
validated** — it is *not* a correctness claim (GREEN = "not known to have
drifted," never "true"); every verdict is a re-verify prompt.

- **Verdicts** (`hooks/currency.js`, run in the project repo): 🔴 RED all REF
  files gone (dangling), 🟡 YELLOW a REF file changed since the anchor (drifted),
  🟢 GREEN no drift, ⚪ GRAY no resolvable anchor / non-file REF.
- **Anchor = a degradation ladder**, strongest → weakest; the rung that resolves
  grades the verdict's confidence. Currency needs **zero backfill** and sharpens
  as entries gain `VALIDATED`:
  1. `VALIDATED: <sha> <date>` — the explicit claim "confirmed against this state."
  2. the `FIX:` sha. Rungs 1 and 2 anchor **only on a commit that is on the trunk**
     (`git merge-base --is-ancestor`; the trunk is origin/HEAD, else the only one of
     origin/main and origin/master, else of local main and master). Existing is not
     enough: a squash leaves the branch commit behind on the machine that made it,
     and no clone has it, so a stamp citing it is skipped here exactly as a clone
     skips it, and the report names it (`skipped VALIDATED <sha>: not on <trunk>`).
     A sha from another repo anchors nothing either. When the trunk cannot be told,
     a stamped entry is *not checked* (`no trunk`), never graded on the stamp.
  3. a `FIX:` PR/issue `#N` → its squash-merge commit.
  4. **time-based** (universal): the store's last commit touching *that entry's
     text* → the project's HEAD as of that timestamp. Every entry has a history, so
     this rung always applies — but a store commit may be a bulk compaction rather
     than a real re-validation, so its verdicts are marked **provisional** and must
     never read as confident.
  5. ⚪ GRAY otherwise — a call to action ("stamp `VALIDATED`"), not a dead end. An
     unanchored entry is also a grounding-completeness gap.
- **Point of use** (`hooks/catalogue-context-injector.js`): each injected boundary
  carries its own freshness verdict, so you learn an entry is stale *beside* the
  checks it produced — not after reasoning from it. Presentation is **class-aware**:
  `dharana`/`dhyana` are the code map itself and rot the moment the code's shape
  moves — and rot *silently* (a stale map fires the wrong checks during work) — so
  drift there is loud ("re-map"). `hetvabhasa`/`vyapti`/`krama` are patterns wearing
  a thin REF skin, so drift is usually pointer-rot and the nudge is quiet
  ("re-point, confirm the pattern still holds"). Frequent drift on those is itself a
  smell: the entry was written as an instance, not a pattern. Best-effort — verdicts
  cache per HEAD sha, a budget bounds the cold path, and any failure drops the
  annotation while the checks still inject (the hook never blocks).
  Every catalogue the injection surfaces gets annotated — dharana, hetvabhasa **and**
  vyapti. Annotating only some teaches that silence means fresh, which is the false
  confidence this gate exists to kill. Because a boundary can surface a dozen entries
  and drift is the common case, the nudges are ranked (dangling → silent-failure
  re-map → pointer-rot → unanchored) and capped, with a tail line naming how many
  were held back and pointing at the report. The cap protects the checks: a hook that
  prints a wall on every edit stops being read, which costs more than the drift does.
- **The hook flags; the agent updates.** Detection is mechanical, re-validation is a
  reasoning act. Nothing here rewrites an entry body or auto-bumps `VALIDATED` on
  bare drift — an auto-stamped green is exactly the false confidence this gate
  exists to kill. Once you've re-confirmed an entry, stamp it yourself.
- **Batch report:** `node ~/.claude/anvi/scripts/currency-report.js [project-dir]`
  (`--stale` hides GREEN).
- **Lint:** `… currency-report.js [project-dir] --lint` — a different question from the
  report's. Not *"what drifted?"* but *"which entries can't be checked at all, and
  which pointers promise more than they can keep?"* That is a pure function of the
  catalogue text — no git, no repo, no HEAD — so it runs over any checkout, including
  one whose project repo isn't present. Three findings:
  - `no-computable-ref` — the REF names no file in the repo (cross-ref/section only,
    or absent). The entry is **permanently gray**: no verdict is possible no matter
    how much the code moves. This is the grounding gap made enumerable — currency
    doubles as a grounding-completeness detector.
  - `no-validated` — checkable, but unstamped, so freshness falls to a weaker rung.
    **High severity on `dharana`/`dhyana`**, which rot silently and most deserve an
    explicit stamp; low elsewhere.
  - `line-anchored-ref` — the REF pins `:NN`. The line moves on the next edit above
    it and nothing can tell you it moved; `extractRefFiles` strips the number before
    resolving, so it is invisible to every verdict. Deliberately does **not** inherit
    the computer's extension whitelist: a pinned line is fragile in any language, and
    this finding never resolves the file (see #57).

  Output is **grouped by finding, not by entry** — one corpus had a single code on 341
  entries, and the same sentence 341 times is a wall, not a worklist. Exit is always 0:
  this is a worklist to act on, not a gate to fail. A lint that breaks a build teaches
  people to stop running it, and every finding here needs a human judgement.
- **Tests:** `node test/currency.test.js` (mocked units — the ladder, sensitivity,
  nudges, the cap) and `node test/injector-currency.test.js` (spawns the hook on the
  real catalogues). The second exists because the first cannot see the first's own
  blind spot: the injector's never-block guard **fails open**, so a broken wiring —
  a missing import, a renamed export — deletes currency entirely while every unit
  stays green and the hook still exits 0. Only running the hook proves it is live.

### Conformance — is the INSTALLATION still what the setup scripts require?

Currency asks whether an *entry* is still real. Conformance asks the layer below:
is the machinery that lets a project reach its entries at all still in place? Three
scripts set that up (`link-catalogues.sh`, `grant-catalogue-access.sh`,
`ensure-store-durable.sh`) and each classifies-then-repairs. None of them answers
the read-only question, so it kept being answered by throwaway probes written from
memory — and a probe that keys a concept on a **name** reports a confident zero for
a project that satisfies the concept under a different name. A false positive gets
investigated and dies; a false negative becomes a fact in a note.

- **Report:** `node ~/.claude/anvi/scripts/conformance-report.js [project-dir ...]`
  (`--issues` prints only the projects with findings). Default target is the cwd.
  Read-only, no network, **always exit 0** — a worklist, not a gate. Every finding
  names the exact script and flag that repairs it.
- **The subject list is a check of its own, and `--recorded` is the one that runs
  it.** A fleet run used to be a shell loop over project dirs, which makes the
  audit's coverage a property of whoever wrote the glob. That failed silently: a
  `projects/*` loop missed a working directory one level deeper, and the fleet notes
  recorded that project as having no working copy at all for weeks while the store's
  own record named the directory. `--recorded` takes the targets from the store
  instead — every live working directory named by a project's `PROVENANCE.json`,
  read through the same shared reader the binding check uses. Explicit arguments are
  unioned, not replaced, and a directory recorded by two projects is audited once.
  It **states its own reach**: how many live directories, across how many store
  projects, and the count and names of those it cannot reach this way — no record, a
  record that does not parse, or a record naming no working copy, each kept as its
  own reason. A recorded path that is not on disk is reported separately again,
  because there the route arrived and found nothing, which says something about the
  record rather than about the route.
- **Four checks.** *link* — the symlink states the linker classifies, plus the three
  it can't name (a link to a store copy under a different name, a dangling link, the
  legacy `artifacts/` layout). *grant* — present, and **scoped** to this project's own
  envelope; a blanket grant, a grant naming another project's envelope, and a
  git-tracked settings file are each their own state. *repo* — is `.anvi` tracked (a
  second, frozen copy of the catalogues living in the project repo), and does the
  ignore rule cover it. *durable* — the store's own state in the four states
  `ensure-store-durable.sh` emits, plus whether *this* project's knowledge is
  committed and pushed.
- **Where a name could lie, it reads content.** A link into the store counts even
  when the store copy is named differently (the target is resolved, never compared
  against `basename()`) — and the report says out loud that running the linker there
  would repoint a working link at a path that doesn't exist. Before anyone concludes
  "backed up nowhere", a local-only catalogue is matched against every store copy's
  *text*; template catalogues are excluded, since a fresh init makes them identical
  everywhere, and an ambiguous match claims nothing.
- **Tracked and ignored are two questions.** `git check-ignore` skips tracked paths
  by default, so it answers "not ignored" for a path whose ignore rule is present and
  correct — blaming a missing rule for a stale index entry. The report asks
  `ls-files` and `check-ignore --no-index` separately, and compares a tracked copy
  against the store before advising `git rm --cached`: a **diverged** tracked copy
  holds knowledge the store does not have and must be merged, never dropped.
- **The verdict is a pure function of state** (one `OK_STATES` table). A note
  explains; only the state judges. The first cut let an informational note downgrade
  the verdict and printed a row that contradicted its own label.
- **Tests:** `node test/conformance-report.test.js` — hermetic fixtures on a temp
  `HOME`, with real git repos and a real bare remote. Mocks are avoided deliberately:
  the two hardest behaviours here (`check-ignore` skipping tracked paths; a symlink
  and its target counting as **one** physical directory) belong to the real tools, and
  a fixture that doesn't run them cannot see either.

## Boundary Coverage — a boundary cannot report a file it never declared

The freshness verdict answers "have this boundary's declared files moved?" It is
computed over the declared list, so it has no term for a file that was never
declared: such a file yields no row at all — not red, not amber — and the entry
reads healthy exactly where it is blind.

That is not hypothetical. Three boundaries were dark on members when this section
was written: a live registered `PreToolUse` guard, the shared module both Bash
guards import, and both artifacts added by the previous merge. Editing any of them
produced **zero bytes** of injected context, while the drift rows for those same
boundaries had been amber for three sessions, naming only files that were already
covered. Amber is what a maintained map looks like, which is why nobody looked.

**Coverage is a gradient, not a yes/no**, and the middle tier is what hid the gap:

| grade | meaning | durable? |
|---|---|---|
| **declared** | named in the boundary's `FILES:` | yes |
| **exempt** | an `EXEMPT:` line, with a stated reason | yes |
| **mentioned** | the filename appears in the entry's *prose*, so the injector's text fallback matches it | **no** — one paragraph edit removes it silently |
| **absent** | covered by nothing | — |

Two files were covered only because their names happened to appear in a sentence
somebody wrote for another reason. That is why the count looked plausible while
the map was rotting, and why a boolean answer would have called them covered and
been right for the wrong reason.

- **Report:** `node ~/.claude/anvi/scripts/boundary-coverage.js` — grades every
  file in `hooks/` plus every hook the registrar registers. Exit **0** clean,
  **1** when something is absent or exempted without a reason, **2** when there is
  no `dharana.md`, **3** when the catalogues were *withheld*. The last two are
  deliberately different codes: "no boundaries were read" and "every file is
  covered" must never reach a caller as the same answer, and the permissive one
  invites creating catalogues in a store the caller has not proven it owns.
- **An unreadable population is not an empty one.** The tool judges two
  populations, and if the registrar cannot be read it refuses (exit 2) rather than
  reporting on one of them — otherwise it prints a clean-looking "0 absent" over
  half the question. This is reachable rather than theoretical: the install copies
  `scripts/*.sh` and `scripts/*.js` and the registrar is a `.cjs`, so a copy-mode
  installation is precisely where it would have degraded. Run it from a clone.
- **`EXEMPT:` carries a reason, and the reason is required.** One per line:
  `EXEMPT: hooks/anvi-identity.js — store identity, catalogued under its own entries`.
  An exemption that states nothing suppresses a finding and leaves a later reader
  nothing to re-test, which is the shape a false negative takes.
- **`FILES:` is not parsed there.** The rule for that field lives in
  `hooks/currency.js` and every consumer imports it, so the injector deciding a
  file is covered and the report deciding it is declared cannot answer the same
  question two ways.
- **Known blind spot, stated rather than implied:** a file outside `hooks/` that is
  not a registered hook may still belong to a boundary — one of the three real gaps
  was `scripts/hook-imports.cjs` — but "every file in `scripts/` belongs to a
  boundary" is false, so that case is not decidable and the tool does not claim it.
- **Tests:** `node test/boundary-coverage.test.js` — fixtures only. The catalogues
  live in `~/.anvideck` and `.anvi` is a gitignored symlink, so there is no
  `dharana.md` in a fresh clone; every case builds its own boundary text and tree,
  and the suite means the same thing in CI as it does on the author's machine.

## Citation Anchors — a specific citation reads as a verified one

Five catalogue citations once named sections of an issue that has no numbered
sections at all. Every one was well-formed, specific, and false, and they sat
there for a day. That is the whole failure: **nobody follows a citation that
looks careful**, so a dangling one is indistinguishable from a live one until
somebody happens to open the document — and the population grows every session.

- **Report:** `node ~/.claude/anvi/scripts/citation-anchors.js` — for every
  `<document>.md §<anchor>` written in a catalogue, checks that the anchor names
  something in that document. Exit **0** clean, **1** when something dangles,
  **2** when the catalogue directory cannot be read. Offline: it resolves cited
  documents across the repo, the store's `ref/`, and the installed framework, in
  that order. Citations of *issues* need the network and are out of scope here.
- **The denominator is printed beside the verdict.** `DANGLING 0` out of zero
  citations found is the shape of a matcher that silently matched nothing, and it
  renders identically to a clean sweep. A run that finds no citations says so in
  those words rather than reporting success.
- **The outcomes that look alike are named apart.** "the document is not there"
  is a different repair from "the section is not in it", and folding them sends
  the reader to fix the wrong end.

**⚠ Four things the matcher has to get right**, each found by running it over the
real corpus and reading every row it flagged. Three successive drafts each
reported a different confident wrong number, in both directions:

| the rule | what it costs to get wrong |
|---|---|
| a numeric anchor matches the **whole** number | prefix-matching resolves `§11` against heading `1. …` — a false **green**, the dangerous direction |
| …but a slug separator still ends it | excluding `_` rejected `§2c`, which names step `2c_store_durability` — two live citations |
| an anchor may be **quoted**, and has no closing delimiter | leaving the quote on made ten live citations read as dangling; where the anchor ends is decided by the target, so the longest prefix naming a real section wins |
| a **heading is not the only citable thing** | workflow files are cited by `<step name="…">`, and a numbered section is cited as often by its title as by its number |

The rule that separates the first two is that a number ends at anything which is
not a digit or a letter — `_` and `-` end it, because they cannot make it a
different number. `§1` therefore names step `1_harvest_catalogues` and does *not*
name heading `11.`, and both directions are pinned by a control that must NOT
resolve. Without those controls a matcher that resolves everything produces a
perfect report.

## Absent-Warrant Instances — the store has a reader, and it refuses rather than counts

> **⛔ BUILT, TESTED, AND DELIBERATELY NOT REGISTERED.** This hook ships (the installer globs
> `hooks/*.js`) but is **absent from the registrar on purpose**, so no install activates it.
> It was registered on 2026-08-17 and un-registered the same day. **Do not re-add it to
> `scripts/register-hooks.cjs` without meeting the condition below** — the removal is a
> result, not an oversight, and re-adding it silently reverses a decision taken on evidence.
>
> **Two reasons, both measured.** First, the weakest part is the *trigger*, and it is
> unmaintainable: detection is 17 hand-written regexes over prose, and the licence table has
> **no currency mechanism**. The sentence *"no orphans found"* matches nothing, because the
> zero-claim noun list is closed and domain nouns are absent — so every rate this store reports
> silently means *"claims those patterns can see"*, and that recall has never been measured.
> Second, **running it consumes the control population**: the pre-intervention baseline was
> measured over 815 turns from before the hook existed and is clean and unspent, and every turn
> that runs while a row is asking is a turn that can never serve as a control again — spent
> feeding a row table that is frozen. One row's ask policy already moved that baseline 28
> points and flipped its sign.
>
> **The condition for re-enabling:** a trigger that is not a hand-maintained pattern table,
> plus a measured recall figure for it. Until both exist the store adds nothing replay cannot
> produce — detection is replayable from transcripts (801 turns were measured that way with no
> store written) and `outcome` is derived at read time, never stored.
>
> Everything below still describes the mechanism as built, and the code, the reader and the
> suite are all retained: it is the reference implementation of a receipt check, which the
> per-phase receipt work will need. Tracking: anvi #299.

`absent-warrant-check.js` writes an instance record on every outcome. Until this
existed, nothing read them back — so the four figures the design registered as its
own test were not computable, the kill criterion could not be evaluated, and the
mechanism would have gone on running while the question it exists to answer stayed
open. That is the failure this whole component was written against: continued
operation reading as continued value.

- **Report:** `node ~/.claude/anvi/scripts/warrant-report.js [project-dir]`
  (`--json` for the figures alone, `--limit N` for how many firings to list, `0` for
  all). Default target is the cwd. Read-only.
- **Every figure is printed under the WINDOW it was computed over.** A rate carries
  no date, so a store that has stopped being appended to renders identically to a
  live one — this component's own failure mode ("continued operation reading as
  continued value") arriving from the other side. The header states the span of the
  records, how old the newest is, and says so outright once nothing has been
  recorded for a week; when transcripts have aged out it also names the narrower
  window the rates actually cover, against the CLAIM count, since a record carrying
  no claim was never scorable. None of it changes a figure or an exit status.
- **It refuses in five distinguishable ways and NONE of them prints a figure.** No
  catalogues (2), catalogues withheld by the binding check (3), no store (4), an
  empty store (5), a store that would be sited in the tree holding the catalogue
  symlink (6). An absent or empty store means *the hook never ran, or was never
  permitted* — not *no claims were made* — and every rate over it would have a zero
  denominator. Stdout stays empty; the reason goes to stderr.
- **The store path is derived ONCE, by `instancePathFrom`, and both the writer and
  this reader import it.** The two differ only in that the writer may create the
  directory and the reader may not: a reader that creates its own subject can never
  report the subject absent. The derivation follows the `.anvi` symlink and refuses
  outright if the result would still land beside the link — that mis-siting once put
  conversation excerpts in this public repository.
- **`outcome` is DERIVED here, never stored.** `warrant_obtained | contested |
  proceeded_past` is a fact about the turn AFTER a firing, and the rule for reading
  it is the part most likely to be wrong. A judgment written at firing time cannot
  be corrected; a derived one re-scores all history when the rule improves. Same
  lesson as the stored commit shas a squash invalidated.
- **The estimator is biased and is therefore paired with a control.** It re-applies
  the same licence row to the following turn — structural, and the exact predicate
  whose absence caused the firing — but it cannot tell "ran it because asked" from
  "ran something and happened to satisfy the row". So the raw fired rate is labelled
  an UPPER BOUND, and the `licensed` records, where no question was injected, are
  scored by the identical predicate as the base rate.
- **⚠ The two arms are NOT exchangeable, and that is measured.** Replayed over 815
  real turns predating the hook — no question injected anywhere — the arms already
  differed by **+14pp** (asked 79%, licensed 65%). The live gap therefore is not the
  effect of asking; the effect is the live gap minus the pre-intervention one.
  `--baseline <transcript-dir>` computes the second half, standalone and with no
  store.
- **⚠ A baseline belongs to a ROW TABLE AND AN ASK POLICY, and must be re-measured
  when either changes.** On those same 815 turns the gap was **−14pp** while `suite`
  still asked, because that row's licence is satisfied by 0 of 77 successors and it
  dragged the whole arm down. Marking one row silent moved the baseline 28 points
  and flipped its sign. Read either figure as the effect of asking and you get a
  confident wrong answer in opposite directions — a strong negative result, then an
  equally strong positive one, neither about asking. A stale baseline is worse than
  none, because it gets subtracted with confidence.
  - **So both halves now PRINT the configuration they were computed under** — a short
    fingerprint over the rows plus, in words, which rows ask and which record silently.
    The report used to say `across N licence rows`, and that count is IDENTICAL for the
    two configurations that produced +14pp and −14pp, so it could not carry the
    difference. Compare the two fingerprints before subtracting one figure from the
    other (#386).
- **⚠ A baseline also belongs to a PERIOD, and now says which.** It is replayed over
  transcripts, and transcripts age out under retention, so a replay today covers a
  different population from one six months ago — silently, because the count changes
  and nothing else said the period did. The baseline prints the span its replayed
  records cover and how old the newest is; a population with no usable timestamp is
  reported as UNKNOWN rather than left to read as current, and transcripts carrying no
  usable stamp are counted and named rather than dropped from the denominator. Past
  `BASELINE_STALE_AFTER_DAYS` (90, a quarter of the 365-day retention) the age is
  called out. Like the live report's window this is a REPORTING threshold: it decides
  when age is worth a sentence, never whether a figure is valid (#386).
- **A firing is not automatically an asking.** Records carry `asked`, and the arms
  split on it: a claim from a `silent` row is genuinely unlicensed and keeps the
  `fired` verdict, but nobody was shown a question, so it goes to its own
  `recorded_only` bucket. Folding it into the treated arm would average a real
  effect against a population that was never treated. That bucket is *reported and
  explicitly not offered as a control* — it is tempting to read as the ideal one
  (unlicensed claims, no treatment), but the rows differ, so their licence
  predicates differ, and its rate is a fact about the predicate rather than about
  the absence of a question. A record with no `asked` key predates the field and
  counts as asked; `false` never does.
- **Turns that cannot be scored are listed, never folded in** — `transcript_gone`,
  `turn_gone`, `no_next_turn`. Same discipline as the hook's `unread`.
- **⚠ AND `unread` ITSELF IS BROKEN DOWN, because its seven reasons are not one
  thing.** The writer declines for seven distinct reasons and records which in
  `searched`; pooling them put a structural case and the design's central risk in one
  number, where the structural one crowds out the signal. **No turn to read** is
  uninformative by construction — a session's first prompt can run before its
  transcript file exists, so the read throws, observed live on the first session here
  that *began* with the hook registered. **The freshness race** is why the freshness
  test exists at all. This store read *1 of 3 records declined, 33%*, with its own
  race count at zero.
- **⚠ THE RACE IS REAL, AND ONE STORE CANNOT SEE HOW OFTEN.** Across the five
  projects on this machine running this same hook — 21 records, 6 sessions — the
  declines are one *no turn to read* (here) and one **genuine race** (`the trailing
  prompt is not this one`, in another project's store). So the race is not
  hypothetical, and the rate is a property of the **hook**, not of a project, while
  every store is per-project by design. Any single project's race count is therefore
  a floor. Two things this refutes, both of which were written down before being
  checked: that *no turn to read* is a fixed one-per-session floor — three of those
  five sessions produced no decline at all, because a session already in flight when
  the hook was registered never met the missing-file case — and that the race count
  was zero.
- **This is the only figure in the report that cannot be recovered later.** Every
  other one is re-derivable from transcripts, which is how the baseline above was
  measured over 815 turns. A *settled* transcript cannot exhibit a mid-write state,
  so replaying the freshness test over finished transcripts reports zero races by
  construction, whatever the live rate is. Discarding the reason does not defer that
  measurement, it destroys it. Groups are named for what the reason **says**, never
  for an inferred cause — `transcript unreadable` is also a permissions failure or a
  deleted file, so calling the group "session start" would assert what no record
  establishes. A reason the reader does not recognise is **named verbatim, never
  pooled into the group it most resembles**, and every group prints at zero, since a
  line that appears only once it is non-zero is a line nobody is watching when it
  arrives.
- **Contestation is detected on the ACT, never the topic.** A first draft matched
  `false positive`, which hit 33 of those 807 turns — every one a turn discussing the
  concept, on transcripts where nothing had been asked and nothing could be
  contested. It inflated the one category whose job is to argue a row is too tight.
  With it removed the detector is silent across all 807, which is the correct answer
  for prose predating the mechanism.
- **Tests:** `node test/warrant-report.test.js` — fixtures and real hook processes on
  a temp `HOME`. Falsified by a 13-mutation matrix, one mutation per decision, the
  control re-run green immediately before each and every diff verified non-empty;
  13 of 13 reddened their predicted assertion. The harness treats a non-zero exit
  with no failure markers as its own third outcome, because a crash prints no marker
  and would otherwise be graded as an undetected mutation.

## REF Line Spans — a line number decays on every commit to the file it names

A `**REF:**` cites code by line — `install.sh:507,679`, `layer.ts:85`
(`layer.ks = ks ?? {}`) — and nothing has ever checked one. The file gets
edited, the lines shift, and the citation goes on reading exactly as it did
when it was true. It is the faster-rotting half of the citation grammar: a
section heading mostly survives an edit, a line number rarely does. Measured
across the store when this was built: **1,451 line-span citations in 15
projects, none ever checked**.

- **Report:** `node ~/.claude/anvi/scripts/ref-span-check.js` — for every
  `path:span[ (anchor)]` in a catalogue, resolves the file and checks the
  cited lines. Exit **0** clean, **1** when a citation is broken, **2** when
  the catalogue directory cannot be read. Offline. `--catalogues <dir>` points
  it at any project in the store; the search roots are then derived from that
  path, so no second flag is needed.
- **The outcomes are named apart, because they are different repairs.**
  `ANCHOR-DRIFTED` reports **where the anchor actually is** and by how many
  lines, so the entry is fixable in one edit; `ANCHOR-NOT-FOUND` means the
  cited thing is gone rather than moved; `SPAN-OUT-OF-RANGE` means the file
  shrank; `FILE-NOT-FOUND` and `FILE-AMBIGUOUS` are about the path, not the
  line. Folding any pair of these sends the reader to fix the wrong end.

**⚠ `unanchored` is never folded into the verified count.** A span sitting
inside a file's line count is not evidence that a citation is true — a
900-line file contains line 543 forever. Counting those as passes produces a
green run over a corpus where most citations were never actually checked,
which is the false green this repo keeps rebuilding. The summary therefore
states what was **VERIFIED** on one line and what merely **could not be
contradicted** beside it, and the unanchored list doubles as the worklist for
making the corpus checkable at all.

**⚠ Four rules were corrected by reading the rows the tool flagged**, never by
reasoning about the rule — the same way #285's matcher was corrected:

| the rule | what it cost to get wrong |
|---|---|
| **no extension allowlist** | the first version listed the extensions it expected; `bmesh_bevel.cc:1248-1254` matched none, so it **vanished** rather than being reported — and the two continuations after it were then blamed for a missing antecedent |
| a continuation inherits the nearest path named before it, **spanned or not** | six live citations blamed on an antecedent sitting right there, unspanned |
| a nested checkout is the same file at another commit | four citations read AMBIGUOUS because the repo keeps its worktrees inside itself |
| an anchor matches on its **non-whitespace content** | `['transform','constraint']` reported gone from a file containing `['transform', 'constraint']` |

The first of those is the one that generalises: **a matcher that quietly stops
matching shrinks the denominator, and every rate above it becomes a lie.** So
an unparsed form is counted and reported, never skipped — including a bare
`:N` with nothing before it to inherit.

**⚠ An anchor that is absent from the whole file has two causes and the tool
cannot separate them:** the cited code is gone, or the parenthetical was a
*label* rather than a quotation (`(CameraPose.lookAt)` describes; it was never
source text). Both are defects in the entry, so both are reported — but a row
is a prompt to look, not a proven decay. The repair for the second is to write
anchors as quotations.

**⚠ A search that ran out of budget is not a search that found nothing.** The
file walk stops after `--walk-budget` entries (default 40,000); exhaustion is
recorded per root and printed beside the verdict, because a partial walk would
otherwise report an existing file as FILE-NOT-FOUND — a wrong answer wearing
the shape of a finding. The budget is a flag only so a test can reach that path
at all: a guard whose failure mode is unreachable from a test rots silently.

**⚠ One match resolves a citation, but the shortfall is reported.** A
parenthetical carries several anchors and they are not all quotations, so
requiring every token would condemn correct entries — but a citation whose
anchors mostly failed must not read as one that was entirely true. The row says
`1 of 4 anchors matched` and the summary carries the count. Measured across two
live catalogues when this was added: **12 of 73 resolved rows were partial**,
all previously reported as clean passes.

**⚠ `--json` sets `process.exitCode` and returns; it must never call
`process.exit()`.** Node's stdout is asynchronous when it is a pipe and
`process.exit()` kills the process before the buffer drains — measured at
65,536 bytes through a pipe against 109,899 to a file, cut mid-string, exit
status still correct. A consumer piping the report to `jq` was handed a
truncated document that read as the whole one. Writing to a file is synchronous
and hides this completely, which is why it survived a session of runs.

### Writing a REF so it can be checked at all

**Give a line span an anchor: `` `file.ts:85` (`the exact source text`) ``.** Measured
2026-09-04: **1,233 of 1,770** span citations in the store carry no anchor, and a span
with no anchor is unverifiable by construction — the report can only say the line
exists, which a 900-line file will keep saying forever. The anchor is a short piece of
the cited text, quoted, and the report matches it on non-whitespace content so it does
not have to be retyped byte-perfect.

This is the number that gates everything downstream: with the anchor rate where it is,
only ~14% of line citations can be told true from false, and the `unanchored` count in
every run is the backlog. Nothing enforces this — it is how a REF gets written.

### `--propose` — repairing the drift the report finds

`node ~/.claude/anvi/scripts/ref-span-check.js --propose` prints `old -> new` for each
drift whose correction is **derivable rather than guessed**, beside the catalogue file
and line the citation was written in. Measured on the fleet: **39 derivable, 108 needing
judgement, 147 drifted.**

- **It proposes; it never writes.** The catalogue is the record with no other copy, and
  a repair tool one bad match away from corrupting it is worse than 147 hand edits. The
  suite asserts the catalogue *and* the cited file are byte-identical after a run, and a
  mutation that makes the tool apply its own proposal reddens exactly that assertion.
- **Derivable means the anchor occurs on exactly ONE line.** Two lines is not a harder
  version of one, it is a different answer; those rows are printed with their candidate
  lines and never resolved to the first hit. The three counts are printed together and
  must reconcile — showing only the derivable ones would teach the reader that 39 is the
  population.
- **Uniqueness is of the LINE, not the substring.** `isBakedMaterialSpec` occurs twice
  on one line of a file that cites it, because squashing whitespace joins
  `v is BakedMaterialSpec` into one token. The line is still unambiguous, so the repair
  is still derivable — an independent count that asked for a unique *substring* got this
  one wrong.
- **A range is proposed as a block that slid**, both ends moving by the same delta, and
  the run says so: only the anchor's line was measured, and if the block also grew the
  start is wrong. A list is not a block — only the element the anchor pins moves.

- **Tests:** `node test/ref-span-check.test.js` — 81 assertions, every rule
  paired with a control that must **not** resolve. The central one is that an
  anchor present in the file but at the wrong line comes back DRIFTED and not
  resolved: a checker that accepts "somewhere in the file" resolves everything
  and reports a perfect sweep over a decayed catalogue. Falsified by a
  two matrices — 27 mutations for the check and 14 for the proposals, **41 of 41
  conclusive**, controls agreeing at 81 assertions both ends. **Two mutations came back NOT WITNESSED
  and both indicted the fixture, not the guard** — one anchor contained no
  whitespace for the squash to remove, and one cited a path that resolves
  directly against the search root and so never entered the fallback the rule
  lives in. Both were rebuilt to the live shape and both then reddened.

## REF Strength — a citation that RESOLVES, as against a field that was typed

The banner reports `GROUNDING: N/N entries grounded (100%)`, and the predicate
behind it is a presence test — does the body contain a `**REF:**` field. It never
asks whether the citation resolves. So the metric that reads best is the one
measuring least, and 100% has stood beside an independently measured zero.

Three questions, and they are never one number:

| | |
|---|---|
| **presence** | does the entry carry a citation? — free, already reported |
| **resolution** | does the citation land where it says? — MECHANICAL, this report |
| **support** | does what it lands on back the claim? — a RULING, deliberately absent |

**Support is staged out on purpose.** Whether a citation *supports* its claim is
adjudication, not computation, and belongs in a sampled manual pass once these
numbers exist. A similarity score here would be a judgement wearing a
computation's clothes and would produce a confident number for the hardest
question in the chain.

- **Report:** `node ~/.claude/anvi/scripts/ref-strength-report.js` — for every
  citation in a catalogue, asks whether it resolves where the entry names it.
  Exit code is a **count** of citations that do not, capped at 250 (251 means
  more than that); **255** is a refusal. Offline; `--online` additionally asks
  `gh` whether cited issues exist. `--catalogues <dir>` points it at any project
  in the store, `--repo <dir>` at the checkout the citations are about.
- **The classes are reported apart, because they are different repairs.**
  `elsewhere` — the name is real but not in the file named — is not `gone`, and
  reporting them together makes the second inherit the first's confidence.
  `tail-only` is a dotted name whose tail alone is present: evidence that stops
  one step short of the claim, never a resolution. `ambiguous attribution` is the
  false-positive mode a per-file check has by construction — a note that mentions
  a name while attributing it elsewhere — and it is **counted, not judged**,
  leaving the denominator rather than being scored in either direction.

**⚠ `REF with no checkable target` is never folded into anything.** An entry
whose citation names nothing checkable is the *absence* of a citation, not a
passing one. Same rule the line-span report states for `unanchored`, for the
same reason: folding them produces a clean sweep over a corpus nothing checked.

**⚠ The denominator is not the banner's.** The grounding count reads three
catalogues; this reads four, because dharana is a catalogue and its entries cite
code. Universal entries are excluded **and counted**, matching the grounding
check's own rule, so the population cannot shrink unnamed.

### What it measured, and how that moved

Measured at `07ca7d2` over 302 entries in four catalogues:

- **305 of 306 (file, symbol) pairs resolve in the file the entry names —
  99.7%.** 0 elsewhere, 0 nowhere, 1 tail-only. 1 further pair was ambiguous
  attribution and left the denominator.
- **576 of 590 cited paths are files in the repo (97.6%)**; 7 resolve into the
  store's reference area, 7 resolve nowhere. Those 7 are the whole failure count.
- 24 of 24 distinct shas resolve (20 in the repo, 4 in the store), cited 45
  times; 82 of 82 distinct issues resolve, cited 156 times.
- 21 entries carry a REF that names no checkable target; 1 carries no REF.
- Delegated and counted so the bibliography's denominator is whole: 1 line span,
  12 section anchors.

**The movement against the prior is the finding.** The last per-file audit
recorded 218 of 220 — about 1% mis-pointing. The denominator has grown to 306
(+39%) and the mis-pointing is now **zero**: both prior instances were repaired
in the store when they were found, and nothing has replaced them. This is a
re-measurement, not a quotation of that figure, and it is the reason **symbols
are the load-bearing anchor rather than lines** — the same corpus, the same
authors, and the line-anchor rate is two orders of magnitude worse.

**⚠ A ~1% rate makes a good audit and a noisy gate.** This ships as an audit. It
flags; a person repairs. Nothing here writes, and it is not a lint or a hook.

**⚠ It measures PROVENANCE, not applicability.** Whether a pointer lands where it
says is not whether the thing it lands on supports the claim. The output says so
on every run, because otherwise a provenance figure gets read as a relevance
score within a couple of months.

### One parser, and it is not in this file

`hooks/currency.js` owns the citation grammar — `parseEntries`, `citedSymbols`,
`extractRefFiles`, `lineAnchoredRefs`, `classifySpec`, `symbolInText`. This
report reads none of it a second time. The one genuinely new predicate, **is a
cited name in the file that names it**, lives there and the currency lint was
switched onto it, so the lint's cheap pre-filter and this report's headline
cannot drift apart on the dotted-name case.

**That sharing is asserted by MUTATION, not by grepping for one occurrence.**
Folding `tail-only` into `present` in the one definition reddens assertions in
*both* suites. A mutation that reddens only one side means the sharing is
nominal.

- **A repo that is not a checkout REFUSES.** Every path question goes through
  git, and git's answer from a plain directory is "never tracked" for
  everything — measured while building this, `--repo` on an empty directory
  produced `0 of 590 cited paths (0%)` and 576 well-formed false failures. That
  number describes where the question was asked, not the corpus it names.

- **Tests:** `node test/ref-strength-report.test.js` — 60 assertions, every
  bucket paired with a control. Falsified by a 22-mutation matrix, **22 of 22
  conclusive** (21 witnessed, 1 held), controls agreeing at 60 assertions both
  ends, plus a cross-suite mutation proving the shared predicate is genuinely
  shared. One mutation is deliberately inverted — removing the reconciliation
  check must change nothing on a healthy corpus, because a guard whose pass is
  silence is invisible to a matrix that only asks whether reddening happens. The
  matrix earned its keep three times: one mutation came back NOT WITNESSED and
  indicted the fixture rather than the guard — a single-entry fixture was
  asserting the parser's newest-stamp rule upstream while leaving this report's
  own across-entries selection untested; and one came back ANCHOR ABSENT, which
  is how a **corrupted regex escaper** was found. The whole 90-file suite was
  green over it, because the escaping branch is only entered by a name
  containing a metacharacter and no fixture had one.

## Structure Guard — the edge that erodes a design, refused only when it is new

An agent editing a codebase can erode its structure one import at a time, and the
tools that already exist catch only part of it. Three rules refuse — divergence from
the design's component graph, cycles, and (when the design carries an ownership ledger) a second
toucher of a library another component owns — under a ratchet, so a real codebase can adopt the guard without first
repairing every violation it carries. A guard that fires on hundreds of old edges is switched off; one that is
loosened until it stops firing guards nothing.

- **Report:** `node ~/.claude/anvi/scripts/structure-guard.js --design <design.json>
  --graph <depcruise.json> [--baseline <b.json>]
  [--write-baseline <out.json> [--allow-growth] [--due-days <N>]]`. Exit **0** nothing new, **1** a
  new violation or a baseline write that would grow, **2** NOT MEASURED. An argument it
  would otherwise ignore is NOT MEASURED too, and named: an unknown flag (#511), a flag with
  no value, or a plain word. A command copied together with the sentence after it used to
  write `baseline.json.` and say "written" (#556). It parses no
  source: the graph is `depcruise --output-type json`, and the design is a component
  graph under a `root` (below).
- **The design is a component graph, checked as a reflexion model (#554).** It names
  `components` (each a set of `dirs` and `files`; a file entry beats a directory, the
  longest directory wins) and the `allowed` edges between them as `[from, to]` pairs.
  Its `root` is a folder inside the package written as a plain path (`src`); left out, the
  whole package is the corpus, less its `excludes` and anything under `node_modules`. A root of
  `.`, or one starting `./`, `../` or `/`, is NOT MEASURED by name (#844): every reader joins the
  root to a path as a prefix, so `.` once dropped every edge under a message blaming the parser.
  An import between two components is a **convergence** when its pair is declared and a
  **divergence** when not; only a NEW divergence is refused. A declared pair nothing
  uses is an **absence**, reported by the CLI and never refused. The report groups
  divergences by component pair and flags any pair with 3 or more, because a cluster
  under one design is evidence against the design as much as the code. A module in no
  component is listed by the report, and the hook says so once per session per file;
  its edges are judged only by the cycle rule. **A refusal offers two remedies:** change
  the code (naming what the component may import), or revise the design by declaring the
  pair, which is the user's decision. When declaring the pair would close a cycle between
  components, the refusal says so and offers the three answers to a cycle instead.
  **The declared graph must be acyclic.** A design whose edges form a cycle, that
  names a missing component, maps one path to two components, or has no `allowed` list
  is NOT MEASURED. So is a design in the **retired layer format**. That format gave each
  folder one number and allowed every downward edge: a total order forced onto a graph,
  too strict for components that really depend on each other (it had to cut stave's
  cluster cycles by hand) and too loose for siblings (on stave, 43 of the 75 pairs it
  allowed were used by nothing). A baseline's old `layer` section is named as ignored,
  like the `implied` one.
- **Pin `typescript@5` for the analyser.** Under TypeScript 7, dependency-cruiser
  parses no `.ts` file and prints its green tick over zero modules. That is why an
  empty graph, a graph with no edges, or one whose relative imports mostly failed to
  resolve exits 2 here instead of reading as clean — and why every run prints what it
  examined beside what it found.
- **The baseline is a stored file, not a diff against the last graph.** A diff would
  grandfather whatever landed without passing the guard — a pull, a hand edit, a
  branch switch. Writing the baseline refuses growth, compared by KEY: swapping one
  fixed violation for one new one is still growth. Growth is judged against the
  `--baseline` in force, not only against whatever sits at the output path — a write to a
  new path is still refused.
- **A baseline is written from the default branch, never a working tree (#562).** A
  package's checkout can sit on a feature branch with uncommitted files; writing from it
  stored that branch, scratch included, as the baseline in force. So with
  `--write-baseline` (or `--ref <commit>`) a `--package` inside a git checkout is measured
  from a ref through a temporary `git archive` of the whole repository (a tsconfig may
  extend one above the package), with each `node_modules` on the way down linked from
  the checkout. The ref is `--ref` if given, else `origin/HEAD`, else the only one of
  `origin/main` and `origin/master`; when that cannot be told (both or neither exist),
  the ref is not a commit, or the package is absent at it, the run is NOT MEASURED and
  never falls back to the working tree. Every run says which ref it measured, at which
  commit, and why. A directory outside any git checkout (an archive, a scratch copy) is
  measured as it is on disk, and the run says so. Observed on stave: `--ref d187328c`
  reproduced the stored baseline key for key (319 modules, 794 edges, 23 divergences,
  2 cycles) while the checkout sat on a feature branch with 110 uncommitted paths.
- **A baseline names the design it was measured under, and a mismatched pair is not
  judged (#535).** Keys mean nothing without the design that produced them: after a
  component's mapping or its allowed edges move, growth compared by key answers two
  questions as one, and a design change that legalises an edge reads as a clean sprint.
  `--write-baseline` stamps a `designId` — a hash of the design's MEANING only (`root`,
  excludes as a set, each component's dirs and files as sets under its name, which the
  per-pair evidence is reported under, and the allowed edges as a set; every `_` key, a
  component's `why` and the `measured` block dropped), so a
  comment edit or reformat never moves it and a moved file always does. A baseline whose id
  differs from the design in force is NOT MEASURED (exit 2) with the re-baseline command;
  the write itself proceeds and says the design changed. Withheld only on a POSITIVE
  mismatch: a baseline with no id is judged and says it names no design. `--arm` requires a
  stamped, matching baseline and records the id in the registry entry, so a design and
  baseline swapped together after arming are caught too.
- **There is no "implied" rule — it was removed (#542).** It refused a direct `a -> c`
  when `a` already reached `c` through another module. But reaching a module through `b`
  does not give `a` its exports, so the only way to obey was to make `b` re-export `c` —
  more coupling, not less. And since the graph holds only imports in real use (unused
  ones are elided in compilation), it could not tell a redundant import from a needed
  one: replaying stave's real sessions, 3 of its 3 refusals were legitimate direct use,
  and at the 13 Sep baseline it counted 27% of the package's imports. A baseline still
  carrying an `implied` section is judged on the rules that remain, and the report names
  the section as ignored; regenerating the baseline drops it and says so.
- **A re-export still faces the divergence and cycle rules**, and is still told apart from a
  use — the graph agreement check below compares re-exports edge for edge.
- **An ownership ledger (#710).** A design may carry `resources`: one row per package with
  `kind`, `reach` (`process` | `shared`), `owner` (or `null` while unruled), `verifiedBy` and
  `enforcedBy`. The `owner` rule refuses a module importing a library of reach `process` that
  another component owns; a framework is judged and never refused; an unruled row is listed as
  "couldn't tell". Who may refuse is a lookup on the row (`gatekeeperOf`). Both graph producers
  record package imports by bare name, under every type-only policy (the analyser never marks a
  package import as compiled away), and the agreement check compares them.
  **A types-only import is an allowed use, not a second home** (#741 row 2, ruled 2026-11-05;
  #762): `import type`, or every name marked `type`, compiles to nothing. The rule reads it off
  the import's own records — the package graph marks one that compiled away `type-only` — and
  counts it apart ("types only"). The analyser writes a package record with no such mark, so from
  a graph alone the rule cannot tell a type import from a value one: each such import outside its
  owner is COULDN'T TELL, listed and never a finding, and a baselined finding there is kept, not
  read as fixed (nor dropped from a baseline written from that run). The hook and the merge check
  build the package graph, so they always tell. Both counts print on every run, zero included.
  `node scripts/ownership-ledger.js --design <d> --graph <g> [--framework <pkg>] [--write <out>]`
  proposes rows from the graph and classifies each declared pair; it never writes in place.
  A row the design already carries is kept as written, but it is called **ruled** only when the
  guard would refuse by it: the tool reads the guard's own `isRuled` (a `ruled: YYYY-MM-DD`
  date), so a row in the design without one prints "proposed: reported, never refused" and the
  summary splits `in the design (R ruled + P proposed)` (#784).
  It proposes owners from **homes**, as the owner rule judges (#765): a component whose import
  of a library runs is a home; one that takes only its types is listed, marked, and is no home.
  From a graph alone no package import says whether it runs, so each is counted "couldn't tell"
  and may be a home — said on every run, with the counts; `--package <dir>` reads the uses off the
  project's own TypeScript (the default branch, for a checkout). `scripts/coupling-table.js`
  counts library homes the same way, takes the same `--package`, prints an upper bound ("AT MOST")
  when it could not tell, and refuses a `--previous` table whose uses came from the other source.
  With `--index <ownership-index.json>` (written by `scripts/ownership-index.js --json`, which
  reads the project's own type checker) it also proposes ledger v1 rows: `state` and `registry`
  for module states reached from another file, `entry` for an export that writes one and is
  called from another file, and `syntax` only for members passed to the index with `--syntax`.
  **An `entry` is not a `door` (#763).** An entry is a way in: a call to it from outside its owner
  is its use, never a finding, and no gatekeeper judges it. A `door` is an owner-only path: every
  reference to it from outside its owner is a finding. The tool proposes entries; a door is the
  owner's ruling. One word for both had made a job's entry point a row that reported every caller
  of it (on stave `3f35ed06`, 71 such rows: 75 door findings as doors, the 4 write-door re-exports
  as entries).
  A design's `jobs` table (`home`, `resources`, `doors`, `reason`, `ruled`) is a ruling, never
  proposed. `designProblem` validates it, its home and resources enter the design id, and the
  report prints each job's blast radius, and ORPHAN when no door it holds has a caller. A job's
  `doors` may name an entry or a door, and the report prints the kind of each: for a door, that
  every call from outside its owner is a finding, with the count — never refused, because a job
  that names its owner-only path (stave's write door) looks the same as one that misnamed its way in. The guard
  refuses on library rows, entrances, doors and fields rows (below), and **only on a ruled one**.
- **Only a ruled row refuses (#695/#696).** A row (or an entrance) carrying `ruled: YYYY-MM-DD` is
  the owner's ruling and its NEW findings are refused; one without (`proposed: …`) is found the same
  way, held by the baseline the same way, and reported — "would refuse once ruled" — never refused.
  So ruling a row later needs no new baseline, and `ruled` stays out of the design id.
- **Who owns an outside library, and where a component's entrance is (#695).** A library row may
  stand for several names (`packages: ["acorn-*"]`: `acorn-walk` is the `acorn` row's; `acorn/x` is
  `acorn` already) and may narrow where inside its owner it is imported (`within: ["codeView/strudelMini"]`,
  paths under the root, which must lie in the owner). A component may name its **entrance**
  (`entrance: { files: ["codeView/index.ts"], ruled? }`): an import of any other file of it from
  another component is an `entrance` finding keyed `module -> module`, re-exports included, so an
  exception is one file and one import. Type-only imports count only when the design counts them,
  as for divergences. All of it is read off the import graph, so it costs the hook nothing new.
- **A library read through a global (#801, ruled 2026-12-04 on #741).** A library row may name
  `globals: ["soundMap"]`, the names its owner publishes the library's objects under on the global
  object. An access to one of them on `globalThis`, `window` or `self` from outside the owner (through
  casts, `!`, `satisfies`, a string key, or a variable holding the global object) is an `owner` finding
  keyed `module -> row`, like an import, so a file that does both is one finding. It is read from the
  source by `hooks/structure-graph.js` (`globalAccessesOf`), the one predicate the ownership index
  also calls. A bare name with no object (`soundMap`) is not seen. A graph that could not read global
  accesses (one from the analyser's output, `--graph`) prints them NOT READ, never "nobody reads them".
  `globals` is in the design id, so naming one needs a new baseline. The ownership index checks the
  rows on every run: it traces each global an owner writes back to the library it publishes, and prints
  NOT ON THE ROW for one the row does not list. A read of a row's global is also a direct touch
  (`lib:<row>`) in its signatures and ledger facts, so the live test's out-of-home counts it.
- **Who may call a door and read a field (#696).** A `door` row names `symbols`
  (`<file>#<Name>`, `<file>#<Class>.<member>`, `<file>#<Class>.*`, `<package>#<Interface>.<method>`;
  with none, the row's own id), and is touched by REFERENCE: the project's TypeScript resolves each
  reference to its declaration, through aliases, re-exports and destructuring, so a call on a
  callback parameter that never imports the class is seen and a same-named method elsewhere is not.
  A re-export of a door symbol outside the owner (`export { … }`, `export *`) is a finding too: a
  forwarding façade is not ownership. A row with `fields` (a parse tree's node fields) is touched by
  READING one, read by name from the syntax tree, as stave's own `krill` rule reads it, counted per
  top-level declaration with one baseline key per read (`… in fn #3`), so a count can only fall.
  Code: `hooks/structure-symbols.js`, shared by the hook (the edited file only) and the report (every
  file, `--package` only — a graph alone names no symbols, so both rules print NOT MEASURED there and
  a baseline written from it carries the previous `door`/`reads` sections over unchanged). A member
  access spelled like a door member on a receiver typed `any` is COULD NOT TELL: listed, counted, said
  once per session at edit time, never refused and never passed. A key computed at run time and a
  write a library makes on a prop's behalf are not seen. A file that spells no door name and forwards
  no module wholesale is not handed to the type checker.
  - **Cost, measured on stave `c26ca5e7`** (2026-11-05; the hook as a process, wall time, one Edit per
    file on 122 files: the 62 the door gate hands to the checker and every fifth of the other 300;
    the same files under the ledger design without these rows as the control, interleaved; machine
    load average 19–48, median 29). Warm (graph cache valid): p50 0.90 s, p95 2.1 s, max 2.8 s,
    against the control's 0.38 / 0.66 / 1.6 s — the checker adds p50 1.0 s, p95 1.7 s, max 2.35 s
    on a gated file and about nothing on the rest. Cold (graph cache removed): p50 3.6 s, p95
    6.1 s, and one of 122 at 14.6 s, past the registered 10 s budget (control max 7.0 s). So the
    door check starts only with at least 3 s of the budget left (`DOOR_MIN_MS`); with less it is
    NOT MEASURED and said, never a hook killed at its timeout, which lets the edit through with no
    record. The report's whole-package pass (about 4 s on stave) is a plan-time and merge-time cost;
    the merge hook runs the report.
  - `--proposed` prints, beside the divergence reclassification, what each ledger rule finds under
    each design: a design version that adds an entrance, a door or a fields row is reviewed on what
    those would find today.
- **Placing a task (#723).** `scripts/ownership-index.js --task <t.json> | --task-resources <ids> | --task-files <files>`
  places a task by distance to each owner's prototype built from ruled jobs (#723,
  `scripts/place.js`): HOME (with its nearest job, or "new job"), SPLIT with the door into each
  owner named, NO EXISTING HOME (never the nearest), or COULDN'T TELL when the views disagree.
  Under HOME and SPLIT it says, every time, **where the task's files sit** against the placed home
  (#796): in the home; MISPLACED (in another component, held by no ruled job there); or RULED
  ELSEWHERE (a member of a ruled job homed where it sits — the placement disagrees with that
  ruling). A duplicate of one owner's job sitting in another component therefore reads HOME on
  the owner it belongs to, with the file MISPLACED — not "near two owners": the prototype is
  ruled code, never a directory (owner's ruling 2026-12-09). Under the other outcomes the line
  says it was not read.
  Ruled jobs of one owner whose member files are identical count **once** in its prototype and
  its spread (#778, owner's ruling 2026-12-09): repeated, they would pull the prototype toward that
  file set and fake a spread near 0, which a ruled `placement.spread.beta` turns into a near-zero
  distance scale. Every run prints a `same member files` line naming each job counted with
  another, or "none".
  `--leave-one-out` holds out each ruled job and reports recovery k of n against the project's
  ruled floor ("underpowered, k of n" below its minimum job count). A job's twins (jobs of the
  same home over exactly the same member files) are held out with it, so it is never placed
  against its own copy, and each row names them (#814, owner's ruling 2026-12-18); `--blend` checks that a task
  blended from two nearest owners is answered with a split. A plan-time reading: nothing is
  refused on it.
  **The hold (#795, owner's ruling 2026-12-10).** Below the leave-one-out floor nothing downstream
  is built on PLACE (#723's pre-registration). The three downstream readers, the session-start
  reading, the write-scope radius and the merge check's area, each run leave-one-out first (43 ms
  on stave `d0dbd0d4`). Unless it MEETS a ruled floor they read **HELD** instead of a placement: k
  of n, the floor, and the cure. A floor not ruled, or too few ruled jobs to judge, holds too. HELD
  is its own outcome, never "could not look" and never "no area": the cure is to rule more jobs
  (or the floor), not to re-describe the task. `ownership-index.js` is the instrument, not
  downstream, and keeps placing, so the floor can be re-measured. Its tuning numbers are settings keys, printed with the settings id. A design
  with `"scratch": "<why>"` holds rows that are not rulings, and every printed line says so.
  **At session start** (#718), `hooks/session-area-start.js` runs the same placement for the
  session's declared task — `$ANVI_TASK`, else `<store project>/tasks/<branch>.json` with each
  `/` in the branch written `__` — against the registered package in the session's checkout,
  and injects one block (`scripts/session-area.js`): the top candidate homes with their distance
  under every view and the doors into them, the view disagreements, or NO EXISTING HOME (which
  names no owner), or HELD below the floor (no candidate offered), or COULDN'T TELL with its reason (no task, no ledger, settings refused, NOT
  MEASURED, views disagree, could not look, timed out, store not served, the reader failed). The
  design, settings and task ids print beside the figures. A reading is cached per package,
  design, settings and task; a hit on code that moved since says "STALE: N files changed" and
  re-reads in the background. A cold reading the hook waits for at most 10 s; past that it says
  "couldn't tell (timed out)" and the reader finishes detached, so the next start has it. Silent
  only with no registered package in the checkout and no task declared.
  A baseline written before the rule has no `owner` section: the rule is not judged against it,
  and both the report and the hook (once per session) say so.
- **The ownership map of one area (#650).** `scripts/ownership-index.js --owners <component>`
  prints, from the project's own type checker beside the design's ledger rows, who writes each
  module state the area declares and each state elsewhere it writes, which of its symbols reach
  each package it uses (and every other component that does), and who calls each `<pkg>#<member>`
  syntax row it owns or calls. Each answer carries the ledger's owner (or "no ledger row") and its
  could-not-tell count (escapes, unbound imports, calls on an untraced `any`). **SECOND HOME**:
  two or more components holding one resource, counting a state's declaring component as a
  holder, or any component other than the ledger's owner holding it. A framework, a runtime's
  built-in module (`fs`, `path`) and code in no component are listed and never a home. The
  summary prints each kind's second homes against its denominator, zero included. It reads; it
  rules and refuses nothing. It does not read PLACE, so the hold (#795) does not apply.
- **A plan places each job before it names a file (#648).** `/anvi:plan-phase` has the planner
  write a **Placement** table (job · verdict · home · touches · reason): one verdict per job,
  `extend` or `reuse` an existing `<file>#<name>`, or `new` in a named component, best with its file,
  `<component> (<file>)` or `<component> (<file>#<name>)` (#834). The plan checker
  runs `scripts/ownership-index.js --plan <PLAN.md>`, which confirms each row against the
  project's own type checker and the design's ledger (`hooks/plan-placement.js`): the symbol
  must be a top-level function, export or module state of that file; a `new` home must be a
  component; `extend` and `new` must give a reason; and for every touched resource whose ledger
  row has an owner (the home symbol's own row included), the home must sit in that owner, or the
  row is refused naming it. A row with `within` is owned only under those directories, judged by
  the guard's own `touchAllowed` (#830): an `extend` or `reuse` home outside them is refused with the
  directories named (through a barrel, the declaring file is judged); a `new` row naming its file
  is judged the same way, and one naming only its component reads NOT CHECKED for such a row (#834). A file the
  design declares a component's `entrance` may be extended by its file alone; any other file named
  without its symbol is refused with what to write instead (#834). Each row reads CONFIRMED, REFUSED, or NOT CHECKED (a file not in the
  program, a member name: could not look, never confirmed). Exit 0 confirmed, 1 refused (a
  missing table too, with its shape printed), 3 not checked, 2 NOT MEASURED. Built against the
  ledger, not gated on the placer (owner's ruling 2026-12-19): the per-job candidates read PLACE,
  so below the leave-one-out floor every row says HELD with k of n and the floor (#795), and
  above it each row's touched resources are placed as a reading that refuses nothing.
- **An export the plan did not place is told, never refused (#649).** `ownership-index.js --plan`
  records the checked plan as the session's plan in force (keyed by `--session`, else
  `CLAUDE_CODE_SESSION_ID`, with the placer's gate). On an allowed edit in that package, the edit
  hook re-reads the plan's table from the file and says one line, "NOT IN THE PLAN (a notice, not a
  refusal)", for each export the edit adds that no row places. A row places an export when it
  names that `<file>#<name>` (a `new` row's name too), is a `new` row naming that file, or is a `new` row
  naming only the file's component (which places every export there). At a declared entrance, any
  row placing the name places it (#834) — though a re-export with a specifier is not read as an
  export, so a barrel of them is never told. A new
  file that no row places anything in is told as a file. The candidate home is HELD with k of n and the floor while the placer is
  below it (#795). Exports are read by the graph extractor (`exportsOf`, cache format 5): values a
  file declares itself, ESM or CommonJS, never types or re-exports. Silent with no plan in force,
  for another package's plan, on a refused edit, and for an export already on disk. Once per
  session per file and name. Every fire is a row in `placement-notices.jsonl`, and
  `hot-paths.js wrong-fire --kind placement` records a wrong one beside it. Could not look (no
  exports read, a table that cannot be read) is NOT MEASURED, never "placed". Edits through the
  shell are not looked at.
- **How far edits departed from plans (#650).** `scripts/ownership-index.js --placement --package
  <dir> [--since <iso>] [--state-dir <dir>]` reads only what the plan check and the edit hook left in
  the guard's state dir (no TypeScript, no design): the notices per session, the share of new exports
  placed by the plan when first written (the hook logs every new export it sees under a plan in
  force, placed or not, once per session per file and name, so an export written before its row was
  added counts as unplaced), and the share of `new` verdicts that carried a reason (counted on the
  plan-in-force record when the plan was checked, not from the file later). Wrong fires recorded with
  `hot-paths.js wrong-fire --kind placement` are counted beside the notices. It prints the package,
  the window, the sources and the population every time, and every count including zero; a share is
  printed only over a denominator above zero. A record from before the counts were kept is NOT
  COUNTED, said by name. An unreadable record or log line is counted and said; a log that exists but
  cannot be read is NOT MEASURED (exit 2), never zero.
- **Runtime co-execution verifies a plan; it never refuses an edit (#713).**
  `node scripts/coexecution.js --coverage <dir> --source-root <dir> --graph <g> --design <d>
  --project <name> [--pair <A>,<B>] [--plan <plan.json>]` reads per-test coverage (produced by
  `scripts/coexecution-vitest-setup.mjs` on a copy of the project) and prints which files run
  together, the pairs nothing static explains (no path either way, and no product file that ran
  in the same test reaching both), and, given a plan, the files that run with the moved code
  unexplained and outside its radius — exit 1 until each is in the radius, named under a ledger
  resource, or recorded as a hole with a reason. Every report prints the share of corpus files
  the suite called; below `coexecution.partialBelow` every finding says PARTIAL. Its thresholds
  are `coexecution.*` settings (`scripts/project-settings.js`), printed with the settings id.
- **The coupling table (#722) is a plan-time reading, never a refusal.**
  `node scripts/coupling-table.js --design <d> --graph <g> [--ownership <index.json>] [--framework <pkg>] [--previous <table.json>] [--json <out>]`
  prints Martin's Ca, Ce and I per component at file grain over the edges the guard judges, the
  files imported from two or more other components (a file that only re-exports is marked
  "forwards only": a passthrough door, not an owner), a random-DAG control (a floor) and a
  shuffled-membership control. Every row carries library homes, and, from
  `ownership-index.js --findings --json`, state homes and a duplication reading (top-level function
  names defined in two or more components), because every import-graph coupling figure falls when
  a function is copied instead of imported: against `--previous`, a fall in coupling with no fall
  in duplication prints SUSPECT, and one with duplication unmeasured prints UNREAD. The graph must
  be cruised with `--metrics` on the dependency-cruiser command line (17.4.3 ignores the config
  option); a graph without `instability` is NOT MEASURED. With an index that carries
  `ledgerFacts.touches` (what each file touches itself, by the placer's own predicate), it also
  reads five smells from the design's ruled jobs: feature envy per component (writes, reads and
  library uses apart), shotgun surgery per job (member files beyond its home), divergent change
  (files in two or more jobs), god-file triggers (a split by job, never a target) and exports used
  outside per owned job. Files that only forward are left out, and the envy and shotgun totals
  print beside the shuffled-membership control. Cognitive complexity is not built. Nothing in it
  is read from commit history.
  Frameworks set apart (#758) are read from the design's rows of kind `framework`; a `--framework`
  the design does not record widens that run only, is printed as WIDENED in the header, and makes
  a `--previous` built under another framework list a refusal, not a delta. `forceable-share.js`
  (#700) reads them the same way and prints the widening beside its verdict, so a ruling's figure
  is reproduced from the design and settings, not from how the command was typed.
- **What a task did, from the session record (#712).** `node scripts/task-telemetry.js --session <id>
  [--since <t>] [--until <t>] [--package <dir>] [--design <d>] [--radius <components,files>] [--widen <t>=<items>]`
  prints per task: files read and edited (the tool call's operated field, successful calls only),
  components touched, edits outside the radius with the radius size and widening count beside them,
  refusals (the guard's, another hook's or a permission rule's, apart from a user's rejection) and the
  design id. A task is one session with its subagents, optionally narrowed by time. The radius is
  never defaulted: without one, out-of-radius prints NOT MEASURED. Files changed through Bash are
  not visible to it, and the count of Bash calls prints as that door. The columns and units in its
  header are the contract the live test (#711) reuses, and they are computed in one place,
  `taskColumns`, which the live test calls on every replay's transcript, so the two print the same
  numbers by construction (#785). `radius_size` counts **files** at the end of the task: the
  source files of the radius's components on the tree in front of it, plus the files it names,
  the same unit as the write-scope guard. An edit to a file the design maps to no component (a
  scratch file under the root) is listed apart as "in no component" and is never counted as
  outside the radius.
- **A hot-path manifest (#719) is told, never refused.** A design may carry `hotPaths`: one row
  per import edge the project's profiler measured hot — `from`, `to`, `frame`, `budget` (a number
  in `unit`, or `null` while unruled), `metric` (what a snapshot answers it with), `instrument`,
  and either `measured: <date>` with `frequency`/`frequencyUnit`, or `measured: "TO MEASURE"`
  with no frequency at all. A malformed row makes the design one the guard cannot judge against,
  as any design problem does. An allowed edit whose file keeps or adds a listed edge that runs
  (type-only imports excluded) gets a NOTICE once per session per edge — the measured frequency,
  the budget, and how to judge it — and each notice told is recorded as a fire. The manifest is
  NOT part of the design id: it changes no refusal, so ruling a budget never asks for a new
  baseline or a re-arm; it has an id of its own (`hotPathsId`), printed beside every budget
  figure. `node scripts/hot-paths.js propose` lists the import edges on one hot function's call
  path (the project's TypeScript checker) with the root's measured frequency;
  `node scripts/hot-paths.js budget --design <d> --snapshot <s> [--before <s0>]` is the PR-time
  test (exit 0 within, 1 over budget, 3 NOT MEASURED — nothing budgeted, a metric the snapshot
  lacks, or a disabled profiler, never a pass); `hot-paths.js wrong-fire` records a notice that
  was wrong for its edit, and the budget report prints fires and wrong fires per edge.
- **A copied function is told, never refused (#794, owner's ruling 2026-12-18).** The refusal's
  claim is touches of owned resources: an import, call or read of something another component
  owns. A copy imports nothing owned, so no rule fires on it. Instead, an allowed edit that ADDS a
  top-level name (a function with a body, a class, or a variable bound to a function or class)
  that a module of ANOTHER component already defines gets a DUPLICATE notice naming the existing
  homes, once per session per file and name, and each notice told is recorded as a fire in
  `duplicate-notices.jsonl`. A name the file already defined, a copy inside one component, and a
  file no component claims say nothing. The names are read by the TypeScript extractor into the
  graph cache (cache format 4); an extractor that reads none is said as NOT MEASURED once per
  session, never as "no copy". `hot-paths.js wrong-fire --kind duplicate --package <d> --file <f>
  --name <n> --reason "<why>"` records a notice that was wrong for its edit. The after-shell pass
  gives the same notice, under the same key and into the same log, for a name a changed file
  defines now and did not when the guard last read it (#824): the "before" is that file's entry in
  the graph cache, and a file the cache does not hold is new. A changed file whose entry predates
  names being read is NOT MEASURED by name; a first look (no cache) looks for no copy.
- **Type-only imports are judged only when the design counts them (#605).** Compiled output
  drops an import that only names types, so by default such a dependency is absent from the
  graph — never refused, and an edge carried only by types reads as unused. A design with
  `"typeOnlyImports": "count"` judges them: an edge whose every import compiles away is marked
  type-only, counts as a **divergence** like any other (a type dependency still ties a component
  to another's shape; refusals say "(types only)"), and is left out of the **cycle** rule, since
  a cycle through types alone is erased before anything runs. Cycles are always computed from the
  edges that run, never read from the analyser's flag, which counts type cycles. The key is part
  of the design id, so turning it on asks for a new baseline and a re-arm instead of reading the
  newly visible edges as new violations; a design without it keeps its id and its verdicts. Every
  report says which mode it ran in and how many edges name only types.
  - The analyser graph must say which imports compile away: run dependency-cruiser with
    `"tsPreCompilationDeps": "specify"` in its config (the CLI flag gives `true`). A graph made
    with `true` keeps type-only imports UNMARKED, so it is NOT MEASURED under any design; a
    counting design with a graph made without `"specify"` holds none of them, and is NOT
    MEASURED too. The edit-time builder reads each file's source beside its compiled output and
    marks what only the source names; the agreement check compares those marks edge for edge.
  - Measured on stave `main` `57f9c1bf` (dependency-cruiser 17.4.3, TypeScript 5.9.3, design
    `cffdf7d00026`, 2026-10-17): counting adds 274 edges to 881, 95 of them between components;
    9 are undeclared imports the baseline does not hold, and each of the 22 cycle edges
    dependency-cruiser flags with its option on closes only through a type-only import, so the
    computed cycles stay at 0. Both builders
    agree, 881/881 not counting and 1155/1155 with 274 type-only marks counting.
- **Two sources for the graph, and a check that they agree.** `--package <dir>` judges the
  graph the edit-time hook builds (the project's own TypeScript) instead of an analyser's.
  Given `--graph` AND `--package`, it judges nothing: it compares the two — modules, edges,
  re-exports, type-only marks, cycle edges — and exits 0 only if they agree. **`--arm --baseline <b>`
  registers the package for the hook only when they do**, merging into
  `~/.claude/structure-guard.json` by the package's real path, and refusing to overwrite a
  registry of any other shape. Agreement was measured on one package before the hook was
  built; arming is how every other package earns that trust instead of inheriting it. For a
  package that is LOCKED (below), the entry `--arm` writes is only a proposal, and it says so.
  Arming sets only the graph half of the entry — dir, design, baseline, design id, extractor —
  and keeps every other field it finds, the package's own `check` above all, naming what it kept
  (#766); it used to rebuild the entry and drop them.
- **A package can be LOCKED where only the owner can change it (#680).** Everything that decides
  a refusal — the registry entry (mode, design, baseline, check adapter) and a go for the check's
  own files — is otherwise a file the agent's tools can write. `scripts/structure-lock.js promote
  --package <dir>` copies the user-registry entry, with its design, baseline and adapter, into the
  root-owned lock directory (`/Library/Application Support/anvi` on macOS, `/etc/anvi` on Linux).
  Run without root it changes nothing: it prints what would change — mode, design id, each file's
  hash — every field of the entry, flattened, so nothing changes without a line (#684) — and the `sudo` command carrying the digest of what it showed (on the lock's own node and installed copy, below; until both exist it prints what is missing instead); run as root it installs
  only on that digest, so anything changed after the review is refused. A proposal that drops a
  field the locked entry has — its `check` above all — is refused, as root too; dropping one on
  purpose is `remove`, then `promote` (#766). `remove` works the same
  way; `go` records a go for a locked check's file in the lock directory; `status` reads it. The
  hooks (`hooks/structure-lock.js`) judge a locked package by its locked entry alone: a user entry
  for it, a deeper user entry, or a go in the user's state directory changes nothing. Every other
  package keeps the user registry. The hooks' registration is covered once the owner runs
  `install-guard.js --register` (#681, below); until then their code is the checkout's. Not covered: the graph cache and shadow log, and files written through the shell. Observed on stave's
  real files in a sandbox lock: the check file refused with the `sudo` go, an ordinary file judged
  by the locked adapter copy (version `23da96fd2f1d`, 237 ms), the same edit allowed with the lock
  taken away, and a go in the user's state directory ignored.
- **One reviewed version of the guard's code is installed where only the owner can change it
  (#682).** `scripts/install-guard.js <commit>` copies that commit's `hooks/` and `scripts/` into
  `<lock dir>/guard`, root-owned, with `VERSION.json` naming the commit. Run without root it prints
  the installed version, the requested one, the commits and files between them (and says when the
  request goes back or sideways), and the `sudo` command carrying a digest of the file set; as root
  it installs only on that digest. Only a commit on the default branch installs. The files come
  from the commit — never the working tree — read object by object with `git cat-file --batch`
  and each hashed back to the commit id the owner approved (the commit, every tree down to
  `hooks/` and `scripts/`, every file), so a wrong byte anywhere is refused; the installer writes
  them itself, and group and others cannot write any of it. **Root never runs git (#687):** git
  obeys the repository's own config, which the agent can write, and `git archive` was observed
  running a planted smudge filter — so as root every git call drops to the repository's owner,
  with no global or system config, and is read-only besides (`rev-parse`, `merge-base`,
  `cat-file`, `log`, `diff`). A planted smudge, clean, textconv, external diff and fsmonitor
  ran none of their commands through a whole review and install. The first install has no copy to run, so it trusts the checkout's
  installer, which refuses unless its own bytes are the requested commit's — and which loads no
  module but Node's own, since a module it required would already have run as root, unchecked.
  Only plain files install: a symbolic link (a blob to git) is refused by name. Every later `sudo`
  command — this one's, `structure-lock.js`'s, and the hook's go — names the installed copy. The
  session banner names the installed commit (`🔒 GUARD: installed copy …`), and says when the copy
  is not root-owned. Nothing runs from the copy until it is registered (#681, next).
- **The structure hooks run from the locked copy, registered through admin settings (#681).**
  `install-guard.js --register` writes Claude Code's managed settings
  (`/Library/Application Support/ClaudeCode/managed-settings.json`, root-owned, 0644) registering
  `structure-guard-hook.js`, `write-scope-guard.js`, `structure-merge-hook.js` and
  `structure-bash-hook.js` with the same events, matchers, timeouts and `if` as `scripts/register-hooks.cjs` (a test holds them
  equal), each as `/usr/bin/env -i HOME="$HOME" PATH=<system dirs>:/opt/homebrew/bin:/usr/local/bin
  <lock dir>/node/bin/node <lock dir>/guard/hooks/<hook>`. **Which hooks:** the structure guard and
  every registered hook whose requires reach it, derived by a test from the hooks' own requires and
  held equal to the list (#838). A hook that loads the guard runs its code: observed 2026-12-24, a
  marker planted in the checkout's `structure-guard-hook.js` ran once per edit, from the write-scope
  guard, while the structure guard itself ran the locked copy. The session-start hooks load only
  `structure-lock.js`, to print the banner and the area, and refuse nothing. **Why the emptied environment:**
  observed 2026-12-23, a hook command runs under `/bin/sh -c` with the session's whole
  environment, and a settings file's `env` key reaches it — `NODE_OPTIONS=--require <file>` set
  that way ran the file inside an existing hook; under `env -i` the hook saw HOME, PATH and one
  macOS variable. The hooks read their input from stdin; HOME still comes from the session and
  locates the user's registry, cache and notices, never the locked registry. `gh`, which the merge
  hook asks about the pull request, is found in the user's Homebrew or /usr/local directory — a
  known trust point. Run without root it writes nothing and prints the file, its digest, the
  `sudo` command, the next step and the undo (`sudo rm` the file); as root it registers only from
  the installed copy, on that digest, on anvi's own node, and only when the installed copy has
  `--register`. **One file per machine:** a managed file that is not anvi's (any key but `hooks`,
  or any command not one of ours) is left untouched, and the hooks to ask its admin to add are
  printed; an earlier anvi file is reviewed as a replacement. `register-hooks.cjs` then skips the
  hooks a root-owned managed file runs exactly so, and drops their user registrations, so none runs
  twice and a later install never adds the second copy back; a managed file root does not own counts
  for nothing. Opt-in: nothing registers unless the owner runs it. macOS only; Linux
  (`/etc/claude-code/managed-settings.json`) and Windows are noted, not built. Observed on this machine
  2026-12-24 (#681): the managed hooks run beside the user's own hooks, and `disableAllHooks` given
  with `--settings` silenced every user hook but not the managed one. The same in user settings
  themselves was not observed: a temporary `CLAUDE_CONFIG_DIR` has no login, and the real file
  would silence every live session.
- **The lock runs on its own node (#685).** The user's node (Homebrew's, nvm's) is a file the agent
  can replace, and a replaced node would run the owner's password as the agent's code. Each
  version pins one Node release in `scripts/guard-node.json` (version and sha256 per platform,
  checked against the release's signed `SHASUMS256.txt`). The review prints, when `<lock
  dir>/node` is missing, not root-owned or not that version, the shell steps that install it: the
  system's own `curl`, `shasum`/`sha256sum` and `tar` by a fixed PATH, https only, the tarball
  checked against the pinned sha256 before anything is unpacked, unpacked owned by root, and the
  installed node made to say the pinned version. Every printed `sudo` command names
  `<lock dir>/node/bin/node` and the installed copy (`hooks/structure-lock.js` `ownerCommand`);
  when either is missing or could be replaced it prints what is missing, never a command on the
  user's node. **Each starts from an empty environment (#689)** — `sudo /usr/bin/env -i …`, and
  curl with `-q` — because the caller's environment and config are the agent's to write: a planted
  `.curlrc` was observed to make the step's own curl fetch a second file to a path of its choosing,
  and `PERL5OPT` loads a module into `shasum`; run as printed, neither is read. "Could be replaced" is read along the path, named and resolved: every directory up
  to `/` root-owned and writable by no group or other (on macOS the owner's own account is in
  `admin`). Run as root, `install-guard.js` refuses unless it runs on that node at the pinned
  version, and `structure-lock.js` refuses unless it is the installed copy on that node — decided
  by path before it loads any module. **What protects is the printed command, not these refusals:**
  a replaced node or an edited checkout script would simply skip them. They catch the owner running
  some other command by mistake (an old one from shell history, say). `install-guard.js --status` and the session banner name the
  node, or say there is none.
- **At edit time: `hooks/structure-guard-hook.js`** (PreToolUse:Write|Edit, ENFORCING).
  Inert unless `~/.claude/structure-guard.json` registers the package —
  `{ "packages": [ { "dir", "design", "baseline", "designId"?, "cache"?, "extractor"? } ] }` — and with no
  registry it exits before loading anything. It rebuilds the edited file as the edit
  proposes it, builds the graph around it (`hooks/structure-graph.js`, the project's own
  TypeScript 5, a per-file cache) and judges it with the same rules as the report
  (`hooks/structure-rules.js`). **Only a new violation whose edge starts in the edited file
  is refused**; one it causes in another file's edge is counted, not refused.
- **After a shell command: `hooks/structure-bash-hook.js`** (PostToolUse:Bash, reports, #744). A shell
  command writes where no edit-time hook looks. After each one, a registered package's corpus files
  are compared with the guard's graph cache (size and mtime per file, the cache the edit-time guard
  reads); the files that differ changed since the guard last read them. The graph is rebuilt through
  that cache and judged with the same rules and baseline, and a violation the baseline lacks whose
  edge starts in a changed file is said in the same turn — once per session per violation. Owner's
  choice on #744, over reading the command's text first: the disk says what landed however it was
  written, where a guess from the text passes every shape it does not know in silence.
  Since #771 (owner's rulings on the issue, 2026-12-11) the pass also runs, within the same 10 s
  budget:
  - **The project's own check, set to refuse.** It runs on each changed file in report mode, and a
    reach its exception list does not allow is said in the project's words. The file is handed over
    as it is now: the cache keeps no text from before the command, so the pass says what a file
    carries, not only what was added.
  - **The check's own files.** Their content is compared with the last pass's record, or with the
    last commit when there is no record yet. A change is said as a change to the check itself,
    unless the user's go for that file was given after the last look or the file is back to its
    committed content (a revert).
  - **The symbol rules.** `door` and `reads` are measured over the changed files only, with what
    is left of the budget.

  Anything the budget does not reach is NOT MEASURED, by name, and never a pass. On a first look
  (no cache) the project's check is not run on every file, and the pass says so. When a command
  runs inside any checkout of a registered repository, that repository's other worktrees the guard
  has already read are walked too. Every repository's are not walked: the cache is shared by every
  session, and a command in an unrelated session would take another session's "changed".
- **At merge: `hooks/structure-merge-hook.js`** (PreToolUse:Bash, ENFORCING, #667). The edit-time
  hook judges only Write and Edit, and on stave three imports nobody refused reached the default
  branch through Bash in one trial window — each by `gh pr merge`. So the merge is judged too:
  the hook is registered with `"if": "Bash(gh pr merge:*)"`, which Claude Code (2.1.299, observed)
  uses to spawn it only for a command with that subcommand, compound commands included. It finds
  the pull request and repository in the command (a `cd` earlier in it moves the directory; a
  value the shell would compute is not guessed), continues only when a registered package's
  checkout has that repository as `origin`, reads the head with `gh pr view`, fetches
  `pull/<n>/head` if needed, and runs the guard itself on it (`--ref <head>`, the registry's
  design, baseline and extractor). When the head has NEW violations, the commit the branch forked
  from its base is judged the same way, and only what the branch ADDS refuses the merge: an import
  that reached the default branch unjudged is NEW in every branch cut after it, and refusing each
  of those merges for it would hold them all hostage to one ruling. What the base carried is said
  beside the merge as the user's to rule on. Nothing new is silent; could not look (including a
  fork point it cannot find) is allowed and said on that merge. It works inside a 50 s budget of
  its 60 s registration (#671): every call it makes gets only what is left, and when too little is,
  the merge is NOT MEASURED and said — a hook killed at its timeout would pass it with no record. Each judgement is a row in
  `~/.claude/structure-guard-cache/merges.jsonl`. It cannot see a merge made outside Claude Code
  (the web page, a person's terminal); the trial report's judgement of the default branch does.
  It does not judge at commit: most commits are `git add … && git commit …` in one command, and a
  PreToolUse hook sees the index before the add has run.
  **The area rule (#717)**, for a package whose registry entry names an `areas` directory: a pull
  request's AREA is the set of ledger jobs PLACE gives the task of the issue its body names
  (`Closes`/`Fixes`/`Resolves`/`Refs #N` — the body, because GitHub fills `closingIssuesReferences`
  only for a pull request into the default branch), with those jobs' member files. It is derived at
  plan time by `scripts/derive-area.js --issue <n> --task <task.json> --out <areas>` (the TypeScript
  program is too slow for a hook) and read at merge from `<areas>/<n>.json`. A changed file of the
  package outside the area refuses the merge, named with the area, until it leaves the pull request
  or the owner widens the area: a comment on the pull request by an OWNER with a line
  `anvi-area-widen: <file>, <file>`. Every judgement prints the area's size and the widening count.
  NO AREA (no issue named, no record, a record from another design, a placement with no ruled job)
  refuses and says NO AREA, never "inside"; a HELD record (`derive-area.js` exit 4: the proposer is
  below its floor, so no area was derived) allows and says NOT MEASURED with the hold's reason,
  because refusing on it would build a merge decision on the held proposer; could not look (gh, an unreadable record, a file list
  GitHub cut short, out of time) allows and says NOT MEASURED. A file the pull request adds is in no
  job until the area is derived again, so it needs a widening. Under the owner's own GitHub account an
  agent's comment is also OWNER: the widening is visible and counted, not authenticated. An entry
  without `areas` is untouched. The verdict is the row's `area` field in `merges.jsonl`.
- **Before arming: replay the project's real sessions (`scripts/structure-replay.js`, #540).**
  Every Write/Edit call in a window of the session transcripts is placed on the tree that was on
  disk when it happened (the checkout's own HEAD reflog first) and run through the hook's own
  decision, against a baseline derived from that tree. The edited file's prior content is the
  tool's recorded `originalFile` when there is one (a mismatch is resynced and counted), the
  replayed copy when the edit applies to it cleanly, and otherwise the edit is DIVERGED and not
  judged. It prints every would-be refusal for a person to rule right or wrong, what landed on
  the branch in the window, and how many Bash calls changed the corpus — which the hook never sees.
- **While armed: count what it said (`scripts/structure-refusals.js`, #547).** The hook logs
  only its own crashes, so a refusal the agent routes around never reaches the user, and "no
  wrong refusal" could not be told from "no refusal noticed". The report reads every session's
  transcript (all of `~/.claude/projects` by default — the hook runs in every session on the
  machine) and lists each refusal in the package since a time, OF the Write/Edit calls made
  there, with every notice counted by kind (on disk · fixed · not measured · failed). It reads
  the shapes observed on Claude Code 2.1.282: a refusal is the call's `is_error` result whose
  text begins `PreToolUse:<Tool> hook error: BLOCKED: this edit to` (`toolDenialKind` alone
  also marks ordinary permission rules); a notice is a `hook_success` attachment whose stdout
  carries `structure guard:` context. A window with no edit in the package is NOT MEASURED
  (exit 2), never a clean zero; a refusal exits 1 and needs a ruling, right or wrong (exit 3,
  untested, and the exposure counts are below, #603).
  **The shape has already changed once, so a changed shape is said, never read as zero
  (#549).** Over every `permission-rule` record on this machine, a hook's refusal was recorded
  bare (`BLOCKED: …`) on 2.1.260–2.1.277 and wrapped (`PreToolUse:<Tool> hook error: BLOCKED:
  …`) from 2.1.278; both are read. The guard's own words survive a change of wrapper, so on every
  errored call in the package those words outside both shapes are UNRECOGNISED, and while any
  exist no clean zero is printed (exit 2); a refusal list says so beside it. That fires on the
  first drifted refusal and never on a version that did not drift, so no per-version capture is
  kept. A denial without the guard's words (another hook's, or a settings permission rule — the
  record cannot tell them apart) is counted where it can be seen, not called drift.
- **The default branch is judged whole, because the edit tools are not the only door (#667).**
  The hook judges Write, Edit and MultiEdit. A file changed through Bash (a patch script, `sed`,
  `git mv`), a merge or a person's editor is never refused and leaves no refusal record (since #744
  a shell write is said in the same turn, which records nothing either), so the report's
  "missed chances" counted only the edit tools: on stave, imports the design does not allow reached
  the default branch during the trial through `python3` scripts run in Bash while the reading said
  0 missed. So `structure-refusals.js` also measures the package at the default branch (or
  `--ref`) through a temporary `git archive`, under the design and baseline in force, and lists
  every import there that neither allows: nobody refused it, whichever door it came through. Each
  names the commit that first carried it inside the window (the first whose content has the import
  when its predecessor's did not, asked of the same extractor the graph was built with), or says it
  predates the window; each says how many edit-tool calls touched that file and whether one of
  them is the missed chance already listed. The count is in the trial reading beside "missed" and
  forces exit 1. When it cannot be measured (no git checkout, no baseline, a baseline from another
  design, no TypeScript) the section says NOT LOOKED AT or NOT COMPUTED and the reading says the
  door is uncounted. A checkout with no `node_modules` of its own (one only ever branched from)
  borrows them from another worktree of the same repository and the run says whose; that applies
  to every measurement from a ref, a baseline write included. This reports; it refuses nothing.
  Ruled on #667: Bash is not judged at edit time; the merge is (`hooks/structure-merge-hook.js`, below,
  under "At merge"), and this report still counts what lands by a door no hook sees. Since #744 a shell
  write is also judged right after it lands and said in the same turn (`hooks/structure-bash-hook.js`,
  below, under "After a shell command"); it reports, and the merge still refuses.
- **A design changes on evidence, in a fixed order (#536).** Once the guard refuses, a refusal
  means one of three things: the import is wrong (fix it), the design is right and this edge is a
  deliberate exception (record the one-import exception), or the design is wrong (change the
  design, before the code). Three reports say which. **(1) Refusals per component pair, per design
  version.** A refusal names the design it was judged under (`judged under design <id>`), since
  the transcript is the only record a refusal leaves. `structure-refusals.js` groups refusals by
  that id and then by pair, every run, zero included: at one pair under one design, 1 different
  import refused is an edit, 2 a flag, 3 or more **DESIGN-OWED**. It counts different imports, not
  refusals, so one import retried three times is one edit; both numbers are printed. Refusals under
  another design id are listed under it and count toward that version only, so old friction does
  not condemn the design that replaced it; a refusal from before refusals named their design
  counts toward no version. The pair is read from the refusal's own words, never recomputed from
  the design on disk now. **(2) What a proposed design reclassifies.** `structure-guard.js
  --design <in force> --proposed <design> (--graph | --package)` judges one graph under both and
  prints both directions by key: edges that stop being violations (with why: declared, inside one
  component now, or no longer examined, which is a blind spot gained and is called one; the
  baseline's own are marked), edges that become violations (with where they stood), and edges that
  stay violations at another pair, plus modules that leave or join a component or the corpus. It
  writes nothing and arms nothing; a package in a git checkout is measured from the default
  branch, as a baseline is. Exit 0 only when nothing is reclassified. **(2a) The same answers as a
  file (#841).** The report and `--proposed` take `--json <out.json>`, and `ownership-index.js
  --json` now goes with `--plan`, `--owners` and `--placement` too, so a screen can draw what the
  hook tells an agent without parsing its sentences. Each file names the guard that answered (the
  locked copy's `VERSION.json`, else the checkout's commit and whether its `hooks/` or `scripts/`
  carry uncommitted changes), the design id, baseline and package it judged, and every finding with
  its rule, key, state, component, owner and due date. A rule or section that could not look says
  so by status, never by being absent, and every NOT MEASURED exit, a crash included, replaces the
  file with one that says `not-measured` and why, so an earlier run's answer is never read as
  today's. The text and the exit codes are unchanged (`scripts/report-json.js`,
  `test/report-json.test.js`). **(3) The design as a
  series.** A design may carry `"versions": [{ "id", "date", "reason" }]`. It is commentary, no
  part of the id, so writing a reason invalidates no baseline. Both reports print the reason beside
  each id and say when the version in force has no entry: the design changed with no reason
  recorded. **The order:** record the observation that forced the change (which pair, how many
  imports, what honouring the design cost) → author the design change as its own commit, with its
  `versions` entry, before the code → read the reclassification, re-measure the baseline under the
  new id and re-arm → then write the code that obeys → state the general rule in the sprint's
  record. A design changed in the same commit as the code it permits cannot be reviewed. **The
  tests a change must pass:** the count (3 at one pair within one version); the span (honouring
  the design touches more files than the previous change in the same concern did); the one-off
  (a single edge with no sibling expected is an exception, not a redesign); the principle (the
  change names the concern it adds or moves as a general rule, or the answer is the exception).
  The design belongs to the project, so the change is the owner's call; these reports bring the
  count. Nothing here edits a design.
- **A git worktree of the registered repository is the same package (#546).** Registration is
  by real path, so an edit in a worktree was not judged and nothing said so — and on the day
  stave was armed, 24 of its 24 edits were made in a worktree. The hook now maps a file to the
  package in any checkout whose `.git` leads to the same common git directory (read from the
  `.git` file and its `commondir`, the way git's own setup does — no subprocess on every edit
  in every project), at the same path below that checkout's root. The design and baseline are
  shared; the graph cache is the worktree's own (a registry `cache` names only the registered
  checkout's). A submodule's `.git` names `.git/modules/<sub>`, which has no `commondir`, so it
  is never mistaken for a worktree. The report counts edits by the same rule and says which
  checkout each was in; one in a checkout that no longer exists is counted and marked, because
  its repository can no longer be confirmed. A silent allow leaves no record, so an edit in a
  worktree before this hook was installed reads exactly like one it passed; whenever such edits
  are counted, the report says so, and a trial is read only from a `--since` after it.
- **A timeout is an edit NOT judged, never one passed (#550).** Observed on Claude Code
  2.1.283: when a PreToolUse hook overruns its timeout it is killed, the edit goes through, the
  model is told nothing, and the transcript records a `hook_cancelled` attachment with
  `timedOut: true`. The report counts those (matched to the guard's own command) apart from
  applied edits, says the count every time, and prints NOT MEASURED (exit 2) when no edit in the
  window was judged. A cold graph build measured 3.2–5.5s at load ~40 against the hook's 10s
  budget, and every change to the file list forces one.
- **A zero is read against the chances to refuse, not the edits (#603).** "0 refused of 50
  edits" said nothing when a replay of that window found 0 chances in 66 edits. So for every
  edit that landed in the corpus, the report compares the file's imports just before the edit
  with those of the proposed content, resolved by the guard's own extractor, and classes each
  added import: within one component · across, allowed · across, baselined · across, NOT
  allowed · unresolved. A chance is a refusal, or a not-allowed import that landed; the second
  is listed as MISSED, with what the guard did. The prior content is the result's recorded
  `originalFile`. Claude Code replaces it with null when the prior content is over 10,000
  characters, at the moment the record is appended to the transcript, for every tool (read from
  the shipped 2.1.287 bundle; on stave every recorded prior was ≤ 9,618 characters). So a null
  prior means a large file: a Write recorded as an `update` with one is NOT COMPUTED, never
  treated as a new file; for an Edit, the edit's own text gives an UPPER BOUND — imports in the new text not in the old — so a
  zero is firm and a hit is a POSSIBLE chance, listed apart. The extractor's TypeScript comes
  from the checkout the edit was made in; when that checkout is gone (a worktree deleted after
  its merge) or was never installed, the edit is sized against the default branch with
  node_modules borrowed from a sibling worktree, the copy the default-branch section judges, and
  every run says how many were sized that way and with whose node_modules (#674). Before this,
  a reading taken after stave's cleanup sized 0 of 5 edits; after it, 5 of 5. Every run ends with a TRIAL READING
  line. Exit 1 something to read (a refusal, a missed or a possible chance) · 2 not measured
  (also: no design to compute exposure with, from the registry or `--design`) · 3 UNTESTED, no
  chance in the window. There is no clean exit: a trial passes by a person's rulings on its
  refusals, never by a window's count. Not counted as chances: a new cycle inside one component,
  and edits through Bash. Over stave's 60 days to 2026-10-02: 697 edits landed, 405 computed, 0
  chances, 12 crossings all allowed — the replay's figure, reached by another route.
- **The project's own check, in SHADOW or set to REFUSE (`scripts/structure-shadow.js`, #600).** What counts as a
  violation belongs to the codebase; anvi owns the moment, the record, the refusal and "not measured". A
  registry entry may name `"check": { "adapter", "root", "files", "mode": "shadow" | "refuse", "node"? }`: `adapter` is
  a program kept beside the registry (stave's is in the store, `instances/stave-boundary-adapter.mjs`,
  calling both of stave's own measurements, `measureBoundary` and `measureKrillReads` — a count the check
  holds to a number is sent as one reach per unit past it, so one more is one added reach; and a file
  counts as examined when ANY part of the check looked at it, #662, #663), `root` is the repository root
  relative to the package dir,
  `files` are the check's own files (repo-relative). After the graph decision, the hook runs the
  adapter as a child of its Node with `{ root, rel, before, after }` on stdin; it answers
  `{ examined, before, after, allowed, remedies? }` — the reaches the project's check finds in each version of
  the file, those its exception list allows for that file, and for a reach it does not allow, the
  project's own sentence about it (`{ "<reach>": "<sentence>" }`). A chance is a reach the edit ADDS
  that the list does not allow; a reach already on disk and off the list is recorded as landed, not
  charged to the edit. **Shadow refuses nothing and prints nothing**: it appends one row per edit to
  `~/.claude/structure-guard-cache/shadow/<package id>.jsonl` and cannot change the decision. Every
  way it cannot look is a `not-measured` row with its reason — the adapter crashing, hanging past
  its time, printing no JSON or the wrong shape, a Node below the check's own `node` (stave's: 23, for type
  stripping), a MultiEdit, a mode that is neither
  shadow nor refuse, a failure of the step itself. **Its time is what is left of the hook's budget
  (#607)**: it runs before the decision is printed, and a hook killed at its 10 s timeout lets the
  edit through, so a slow check after a cold graph build would lose a refusal the graph rule had
  already decided. It gets at most 3 s, never more than the registered 10 s less the time already
  spent and a 1.5 s margin, and does not start with under 0.5 s left; each row records the budget
  it was given. An edit to one of the check's own files is a `check-file` row:
  a design change for the owner, never judged by the check it changes. The report lists every
  would-be refusal for the owner to rule right or wrong, and every edit to the check. Exit 1
  something to read · 2 not measured (no check registered, an unreadable log) · 3 UNTESTED — never
  0. The gate (ruled on #600): 7 days or 10 judged edits, whichever is later; the check may refuse
  only with zero wrong would-be refusals and at least one chance. Each row the adapter judged names
  it by its content's hash, and the gate counts only edits judged by the adapter registered NOW (#665):
  an edit judged by other rules says nothing about these. The report prints the judged edits by adapter
  every run — registered now, another, from before rows named one — and marks a would-be refusal an
  earlier adapter raised, which is still the owner's to read. Observed on stave (2026-10-02,
  planted edits never written): an `acorn` import in `toolbar/Toolbar.tsx` → a chance not on the
  list; a comment → judged, nothing added; a `codeView/` file and a test → outside; the exception
  list → check-file; 0.2–0.6 s per edit. The 60-day replay planned first could not be run: the
  area the check guards was created on 2026-10-01, and 311 of 404 past edits have no recorded
  prior content for the check's type checker to read.
  **Set to refuse (`"mode": "refuse"`), it is a second judge beside the graph rule** (ruled on
  #600: both refuse). An edit that adds a reach off the project's list is denied with
  `BLOCKED by <package>'s own check: this edit to <file> adds N reach(es) …`, each reach followed
  by the project's own sentence; a reach the adapter sent no sentence for says so, because a remedy
  worded here would be anvi's opinion about a boundary it does not own. When the graph rule
  refuses the same edit, one answer carries both refusals. A reach off the list that was on disk
  before the edit is said once per session and not refused. **An edit to one of the check's own
  files is denied with every file named** — whatever the tool, MultiEdit included, since naming the
  file needs no reading of the edit — until the user gives a go:
  `structure-guard.js --package <registered dir> --allow-check-edit <repo-relative file>` writes a
  dated marker (`structure-guard-cache/check-go/`) — for a locked package, only
  `sudo structure-lock.js go` can, into the lock directory — for that one file, good for 15 minutes in any
  checkout of the repository; the row then carries `go`. A go cannot be spent by use, because a
  hook cannot know whether the edit it allowed landed; it runs out instead. A refusing check with
  no `files` is not measured: it would judge edits to itself. **Every way a refusing check cannot
  look is SAID** — `structure guard: NOT MEASURED — <package>'s own check could not judge the
  edit …`, once per session per reason, as well as recorded: the check missing, crashing, slower
  than its time, on a Node below its own minimum, unable to read its exception list. None of them
  denies and none is silent. The graph rule crashing no longer skips the check: its failure is
  caught apart, said as before, and the check still judges. Rows from both modes share the one
  log, each naming its `mode`; `structure-shadow.js` counts them by mode, lists refused reaches
  apart from would-be ones, and says for each edit to the check whether it was refused or went
  through on a go. `structure-refusals.js` counts a refusal by the check alone apart from the
  graph rule's (it is not a chance for the design) and lists it for a ruling. **Nothing is armed
  by this**: stave's entry stays `"mode": "shadow"` until the shadow gate above is met and the
  owner has ruled on every would-be refusal. Observed in fixtures through the hook as a process;
  on stave, see #600.
- **A path is compared as the file system stores it (#660).** On a file system that ignores
  letter case (the macOS default), the same file reached as `packages/EDITOR/…` used to belong to
  "no registered package" and pass with nothing said and no row, and a check's own file named in
  another case was not seen as one: `fs.realpathSync` follows symlinks but keeps the case it was
  given. The existing part of an edited path, and each registered directory, are now resolved with
  the native realpath, which returns the stored name. A file that does not exist yet keeps the
  spelling it was given — there is nothing stored to compare it with.
- **It sees only Write and Edit tool calls.** A file changed through Bash (a heredoc,
  `sed -i`, `cp`, `git checkout`/`apply`/`pull`), by another program, or by hand is never
  judged at edit time. A shell write is judged right after it lands and said in the same turn
  (`structure-bash-hook.js`, #744), but not refused; the report over the package —
  `--package <dir> --design <d> --baseline <b>` — catches the rest, after they land. That is a stated blind spot, not
  a bypass to use: the refusal tells an agent a deliberate edge is the user's decision.
- **New means added by THIS edit, not merely absent from the baseline (#544).** A violation
  that landed outside the hook is on disk but not in the baseline, so judging the proposed graph
  against the baseline alone refused the next ordinary edit of that file — observed on stave: a
  comment-only Edit of `LiveCodingRuntime.ts` was denied as "adds 1 import" for an import that
  landed through Bash days earlier. When something looks new, the graph on disk is judged too
  (from the cache); what is already there is allowed and said once per session, with the
  `--allow-growth` command that records it if it is meant. An edit that adds a violation beside
  a landed one is still refused, naming only what it adds.
- **A one-import exception comes last, and is recorded AFTER the import lands, never before (#558).**
  Recording an import in the baseline keeps it while the design still says no, so the refusal
  lists it after the two remedies that resolve the disagreement (change the code, revise the
  design) and words it as what it is: narrower than declaring the arrow, since it covers one
  file-to-file import rather than every file of one component. That makes it the tool for a
  deliberate, temporary exception such as a refactor in progress. For a file-level cycle the
  design has no arrow to declare, so there it is the only way to keep a deliberate cycle. A ledger
  finding (owner, entrance, door, reads) has no cycle in it: its exception is worded against the
  ledger row (or, for an entrance, the design), and a door or reads refusal calls it one reach,
  not one import (#818). A refusal with several kinds says each, divergence or cycle first. The refusal prints the
  exact command, built from the registry entry it judged against (`--package`, `--design`,
  `--extractor` when registered, `--baseline` and `--write-baseline` on the same file,
  `--allow-growth`). The one exception is a baseline in the root-owned lock directory: there
  `--write-baseline` names a proposal under `~/.claude/structure-guard-cache/baseline-proposals/`
  instead, and a second line names the owner's `structure-lock.js promote` step, so no printed
  line writes over the baseline the owner reviewed (#791). `--package` names the registered checkout, never a worktree the edit
  was made in (#560), and the baseline is measured from the default branch (#562), so running
  that command before the import has merged records nothing — observed: it reports "baseline
  written: 0 layer" (today: "0 divergence") and the same edit is refused again. An edit in a
  worktree is told so on the line before the command.
- **A repair is said loudly, and no check rewrites the baseline.** A baselined violation that
  no longer occurs is FIXED. The report lists each one and prints the exact command that
  regenerates the baseline in force — never with `--allow-growth`, and while a NEW violation
  stands it says that write will be refused. The hook says the same once per session (its own
  marker, so it never uses up a NOT MEASURED notice), on an allowed edit only: a refused edit
  never lands. Regenerating is a person's decision, because the baseline is a reviewed file.
  Until someone does, a fixed violation that comes back is grandfathered again and allowed in
  silence — the accepted cost of keeping the baseline manual (#451).
- **Every grandfathered entry names who owes it and by when (#792).** Without an owner and a
  date, "only down" is satisfied by never touching the file. Beside its rule sections, which
  stay plain key lists, a written baseline carries `owed`: per rule, per key, `{ owner, due }`.
  The owner defaults to the component of the importing file. The date is never invented: it is
  `null` until a person writes one (`YYYY-MM-DD`) or the write is given `--due-days <N>`, which
  dates only the entries with no date and never moves one already set. A regenerated baseline
  carries a hand-set owner and date over. The report says on every run how many entries are
  past due, within their date, undated or carry an unreadable date, and how many have no owner,
  then lists each entry still present after its date, with its owner and date. A past-due entry
  is reported, never refused, and one that was fixed is not owed. A baseline written before
  this loads as before, and the report says it records no owners or dates. Observed on stave's
  main branch at `1a7ec367`: all 124 grandfathered entries got an owner from the design.
- **The graph matches the analyser, measured.** On a 297-module package: compile each file,
  read imports and `export … from` from the output, resolve against the project's tsconfig
  — 742 of 742 edges, 0 re-export mismatches, identical cycle edges. Cycles are COMPUTED
  there: a graph built without the analyser has no flag, and reading its absence would call
  every baselined cycle fixed.
- **The cache key sees resolution, not just bytes.** Per file, mtime + size, checked on every
  call. The whole cache is also keyed on the extractor, its config files and the list of
  files on disk, because an unchanged file resolves differently after a tsconfig change or a
  new file. A PROPOSED new file does not move the key — it would throw away the cache on
  every new-file Write — so a proposal that would shadow another import's target is not seen
  until it lands.
- **It never blocks on its own ignorance.** An Edit whose `old_string` does not match
  exactly once, a package without TypeScript 5, an unmeasurable graph, or a crash each
  ALLOWS the edit and says so once per session (a marker file under
  `~/.claude/structure-guard-cache/notices/` — a hook is a new process per call, so memory
  cannot hold "once"). Crashes are appended to `errors.log` beside it.
- **Its own state stays bounded, trimmed only where it grows.** Writing a new notice marker
  removes markers older than a day (never the one being written); a crash record holds
  `errors.log` under 64 KiB by keeping the newest whole lines. An ordinary judged edit —
  allowed or refused — touches neither. Per-package graph caches are not trimmed: they are
  bounded by the registry, though one for a package later unregistered stays behind.
- **Cost, observed as separate processes:** no registry ~50 ms (Node startup); a warm refusal
  ~175 ms; a cold graph build ~0.8 s. Registered at 10 s.
- **Tests:** `node test/structure-guard.test.js` — graphs built in the test, one real
  dependency-cruiser fixture pinning the shape, one graph per rule, and every silence
  case asserting how much it examined. Plus `test/structure-graph.test.js` (the builder) and
  `test/structure-guard-hook.test.js` (the hook, hermetic HOME). Falsified per file, every
  assertion reddened by some mutation: rules + command **65 of 65** conclusive over 80
  assertions · builder **24 of 24** over 29 · hook **58 of 58** over 62.

## Write Scope — a write outside the task's radius, refused with the radius named

The structure guard refuses a wrong import. It does not refuse a write to a file the task has no
business in, and a task about sound loading that edits a visualizer renderer is exactly how a job
grows a second home (#716; design document `architecture-ownership-2026-11-02.md` §7.2 item 10,
§7.4 test 6, §7.4a rule 16).

- **Draw the radius:** `node ~/.claude/anvi/scripts/write-scope.js --place --design <design.json>
  --package <dir> [--project <name>] --task-resources <ids> [--task-files <files>]
  [--changes-door <file#name>]`. It runs PLACE (`scripts/place.js`) over the ownership index and
  writes this session's scope record. The radius is a **set of jobs**, never directories: HOME
  gives the nearest ruled job, SPLIT the nearest ruled job on each side. A job's files are its
  member files as the ledger derives them — every file touching one of its resources directly
  and every file declaring one of its doors — so a second home of the job is in the radius and is
  printed apart as one. Added: callers of a door of a radius job the task says it changes, and
  declared files that do not exist yet in a component the placement named as a home (a new file
  has no signature, so it is judged by its component until the index reads it).
- **What a task is:** one session — `session_id` in the hook, `CLAUDE_CODE_SESSION_ID` in the
  script (the same id, a subagent's shell included), the definition `scripts/task-telemetry.js`
  uses.
- **What each answer does, each in its own words.** Inside the radius: allowed, silent. Outside:
  refused, naming the task, the placement, the radius (jobs and their files), the job the file
  belongs to and its door when one is ruled, and the widening command. PLACE "couldn't tell", "no
  existing home", or a home with no ruled job near the task: refused outside the files already
  in the radius, because writing before the ruling is how a second home is made and the placer
  never picks the nearest home for the agent. No placed task in a registered package ("NO
  RADIUS"), PLACE could not look, PLACE HELD below its floor (`--place` exits 4; said as HELD),
  an unreadable record or design, a design or jobs table changed
  since placement, a file outside the ledger's corpus or in another package, or a crash: allowed
  and said once per session. The guard never blocks on its own ignorance; "no radius" is not
  ignorance and is never printed as "inside".
- **Widening is counted.** `write-scope.js --widen <job id | file> --why "<reason>"` takes effect
  at once and is recorded with its time and reason. Every refusal and every `--show` prints
  `radius_size`, the widenings and the placements, because out-of-radius writes reach zero by
  widening as easily as by better placement. Re-placing a task keeps its widenings and is counted.
- **Report:** `write-scope.js --show` prints the radius and the hook's own rows: writes judged
  inside, writes refused outside, and which files.
- **What it cannot see.** A file changed through Bash, by another program or by hand. The scope
  record and its event rows live under `~/.claude/structure-guard-cache/write-scope/`, which the
  agent's own shell can write: a widening made by editing the record leaves no trace. The lock
  (`structure-lock.js`) does not cover it.
- **Not yet measured:** the design's test 6 — out-of-radius writes in live telemetry falling
  toward zero after this lands — needs sessions run with it; it is a post-merge check.
- **Tests:** `node test/write-scope.test.js` — every outcome through real stdin with a hermetic
  HOME, a refusal whose printed radius equals the ledger's member files, a write inside not
  refused, a mutant hook whose radius predicate always answers "inside" that the outside case
  catches; the PLACE-driven half on real TypeScript runs when `STRUCTURE_TS_FROM` names one.

## Structural instruments on a cadence — each figure beside its control, behind the guard's counts

`scripts/structure-instruments.js` (#714) runs the structural instruments of the architecture
design as one shipped command, so a month's figures come from the same code every time and land in
the store with their frame: instrument, date, design id, the commit measured, the settings id.

- **The guard's graph, and the guard says so first.** Every figure is read off the graph the
  shipped guard judges (`loadGraph` / `buildGraph`, the design's type-only policy). Before anything
  is read, `structure-guard.js` is run on the same inputs; its module and edge counts, the
  baseline's `measured` counts and the runner's own graph must all agree. If any differs the run
  prints the three pairs, reads nothing, writes nothing and exits **3**. The one-off scripts read
  the analyser's records with type-only imports included (1,352 records against the guard's 938
  edges on stave at `c26ca5e7`) — the drift this gate stops.
- **Every instrument is a registered entry and prints on every run**, as RAN, NOT ASKED, NOT
  MEASURED, NOT INSTALLED ON THIS BRANCH (its script arrives with an open PR, named), INSTALLED,
  NOT WIRED (the script is here, the runner does not know its arguments — never run with guessed
  ones), or NOT SHIPPED BY RULING. `--list` prints the registry. Commit history is in it as NOT
  SHIPPED BY RULING: since 2026-11-02 it derives no coupling, homes or boundaries.
- **The tools that came with their own PRs are wired** (#714): each is spawned with only the
  arguments its usage names and never `--json`, so a scheduled run reads and reports and writes
  none of their files. Exits that mean "reported" (over budget, an edit outside a radius) print as
  RAN with the tool's own caveat line; every other exit is NOT MEASURED with the tool's first lines.
  - `coupling-table` (#722) and `coexecution` (#713) read a dependency-cruiser graph, so they need
    `--graph`; a run without it prints NOT MEASURED and says so. `coupling-table` also needs the
    cruise made with `--metrics` on the command line, or it says the graph has no instability.
  - `forceable-share` (#700) and the extractor's findings read the TypeScript program, so they
    need `--package`; `forceable-share`'s threshold comes from the project's settings.
  - **Both in one run** (#774): give `--graph` and `--package` together and every tool gets the
    input it reads. The package graph is the one the runner reads and the guard judges; before
    anything is read, the shipped guard compares the cruise with it (modules, edges, re-exports,
    type-only, cycles — `structure-guard.js --graph … --package …`). Unless it says AGREE the
    run STOPS with exit 3, prints both graphs' counts and the guard's differences, and writes
    nothing — equal counts over different edges stop it too. The cruise must be of the commit the
    package is measured at (`--ref`), or it will not agree.
  - `task-telemetry` (#712) runs only when asked for a window (`--telemetry-since`, optionally
    `--telemetry-until`), never an assumed one; it reads `~/.claude/projects`. A window has no
    single radius, so it reports with "out-of-radius NOT MEASURED" (its exit 3).
  - `coexecution` needs `--coverage <dir> --source-root <dir>`; `hot-paths` (#719) needs
    `--hot-snapshot <snap.json>` (and `--hot-before`). Without them, NOT ASKED.
  - `--typescript <dir>` is a directory TypeScript resolves FROM (as the guard and
    `ownership-index.js` read it), not TypeScript's own directory. A stave checkout with no
    `node_modules` needs one, or the extractor and `forceable-share` print NOT MEASURED.
- **Controls.** Propagation cost beside a random digraph and a random DAG with the same N and E
  (10 draws, seed 7) — the DAG is a floor, not a bar. Component figures beside the same figures
  with the files' component labels shuffled (sizes kept, seed 11). A **borrowed** control:
  `--borrowed <pkg dir> --borrowed-root <dir>` builds a reference project's graph with its own
  TypeScript, its top-level directories as components, test files excluded, and prints its name,
  commit and size beside the measured row; absent it prints NOT ASKED, unbuildable NOT MEASURED.
  A move (`--moves {file: component}`) prints beside the run without it.
- **Coupling is never read alone.** Homes per library print beside the graph figures, and the
  extractor's findings (`ownership-index.js --findings`, with `--package`) and the duplication
  reading are entries of their own: a fall in coupling with no fall in duplication is suspect.
- **Writes** `report.txt` and `figures.json` to
  `~/.anvideck/projects/<project>/instances/structure-instruments/<date>-<commit>-<design id>/`
  (`--store` to put it elsewhere, `--dry-run` for none). `<commit>` is the measured commit's first
  12 characters whenever the run knows it (`--ref`, or a checkout), so `--ref origin/main` is
  filed under the commit it pointed at, not under `origin-main`; with `--subject-ref` it is that
  label. `figures.json` carries `commit` too (null for a label). A second run the same day at the
  same commit lands beside the first (`-2`), never over it.
- **Scheduling — documented, not installed.** Measure the default branch through an archive, never
  a working tree. A monthly cron line (first of the month, 06:00):

  ```
  0 6 1 * * cd ~/anvi && node scripts/structure-instruments.js --project stave \
      --design <design.json> --baseline <baseline.json> \
      --package ~/stave/packages/editor --ref origin/main --typescript <dir with TypeScript 5> \
      --graph <a --metrics cruise of the same commit> \
      --telemetry-since "$(date -v-1m +%Y-%m-01)" >> ~/.anvideck/projects/stave/instances/structure-instruments/cron.log 2>&1
  ```

  `--ref` measures the ref through `git archive` (as the guard's baseline writer does), so the
  checkout is read, never written; fetch it first if the schedule should see new commits. anvi
  ships no cruiser: the schedule makes the cruise of that commit first (dependency-cruiser with
  the baseline's recipe and `--metrics`); leave `--graph` out and the cruise-reading tools print
  NOT MEASURED while the rest still run. On macOS
  the same command goes in a LaunchAgent (`~/Library/LaunchAgents/<label>.plist`, `ProgramArguments`
  = the command split into words, `StartCalendarInterval` = `{Day: 1, Hour: 6}`), loaded with
  `launchctl bootstrap gui/$(id -u) <plist>`. A scheduled run that exits 3 has written nothing and
  says why in the log; exit 2 likewise.
- **Tests:** `node test/structure-instruments.test.js` — the gate on both sides (exit 3 with
  nothing written; exit 0 with the frame), both graphs in one run (AGREE feeds every tool; a cruise
  with another edge count, or the same counts over a reversed edge, stops with exit 3), every
  registry state, the swap mutation moving the
  divergence count, the borrowed control's three outcomes (the real-TypeScript case runs when
  `STRUCTURE_TS_FROM` names a TypeScript 5 directory).

## The live test — fixed tasks, replayed by real sessions, scored placement first

`scripts/live-test.js` (#711) replays a fixed set of tasks, each several times, as real Claude
Code sessions on scratch copies of the project under the design in force. It scores each replay
placement first, then the principled cost. An agent isn't deterministic, so each task's spread
across replays is printed beside every figure. A threshold whose margin sits inside the spread is
never read.

- **The task set** lives in the store: one directory per task, holding `task.json` (base commit,
  source issue and PR, home) and `prompt.md` (the issue as filed). A task's **home comes from the
  ledger**: PLACE of the files the merged change had to modify, on the base tree. Where the ledger
  and the merged PR disagree, the task records it for the owner to rule. Where the ledger can't
  tell, the merged PR's component stands in and the report marks it **PROVISIONAL**.
- **`prepare`** archives each base commit from a read-only clone, never the project's own
  checkout. It installs dependencies offline from the package manager's store, makes a one-commit
  git repository, and indexes the base tree.
- **`run`** clones the template into a slot and starts one `claude -p` session with the task's
  prompt.
  - **The guard.** Your user settings load as usual. The installed guard only guards a checkout
    of the project's own repository, so a scratch settings file runs the same guard hooks with
    `HOME` pointed at a scratch registry. That registry names the slot with the design, baseline
    and project check in force. A control in the store shows it refusing a forbidden import in a
    slot and allowing a benign write.
  - **Isolation.** The session gets no GitHub token, the slot has no remote, and `gh` and
    `git push` are disallowed. Each watched checkout (`--watch`) is fingerprinted before and
    after every replay; a change stops the run. A checkout that can't be read (a macOS privacy
    block, say) also stops it, and the log says "unreadable", not "changed".
  - **Independence.** Claude Code keeps a project memory per working directory, and a slot is
    reused, so a note one replay saves would reach the next replay in that slot. The slot's memory
    folder is swept before and after every replay, and what was there is kept in the replay's
    record. A replay that started with a memory present counts as failed. (The first baseline run
    found one note that had reached 7 replays; those were re-run.)
  - **What the slot does not run.** The shell-write report (`structure-bash-hook.js`, #744) runs
    only once it is installed. A slot runs the hooks installed on the machine, so a replay measures
    the enforcement actually in force. Without `--declare`, that includes the write-scope guard with
    **no radius** (it allows every write) and no session-start reading. Both need a declared task,
    and a replay declares none.
  - **`--declare` (#788)** puts both in force:
    - Each replay writes its task beside the run (`task-declared.json`: the files its home was
      placed from). That's the merged change's files, an *ideal* declaration, so the figures are an
      upper bound on what a real declaration gives.
    - The session id is chosen up front, and `write-scope.js --place` draws the radius for it.
    - `session-area-start.js` runs at session start with `ANVI_TASK` set.
    - The slot mirrors a real checkout in three places: the project's `settings.json` is copied into
      the scratch home; `.anvi` links into a scratch store project bound with `bind-store.js`; and
      the scratch scope directory is the real one, so a widening the agent runs from its own shell
      reaches the guard. Each replay's scope records are then moved into its run folder, and the
      machine keeps none.
    - `score` prints a `declared` line per replay: what was declared and placed, the radius size,
      the injection's outcome and owners, and the first applied edit. That line says whether the edit
      landed in an injected owner, and whether the assistant's text before it names one, which is
      the block's own ask ("cite the owner"). It reads the words, not understanding.
- **`score`**, placement first:
  - **in home:** files changed on disk in the home's components.
  - **out of home:** changes that write a **ruled** job outside its home. That is a new direct
    touch of the job's resource from another component, or a second copy of a name the home
    defines. Rows that are only proposed are never counted.
  - **The cost, among placed replays:** files read, files changed (read from disk, so a shell write
    counts), components, attempts (applied edit calls), edits outside the home, refusals with
    their outcomes, shell calls. These are the final tree's figures; the judge reads them.
  - **Telemetry:** a line per replay with `scripts/task-telemetry.js`'s columns, computed by its
    own `taskColumns` from the replay's tool calls, so a real session of the same task can be set
    beside it column for column (#785). `radius_size` is in files on the replay's final tree; the
    report's `radiusSize` is the same number. The line names the radius it was read against:
    - an undeclared replay: the home's components, a static radius;
    - a declared replay (`--declare`): the radius the write-scope guard enforced, read from the
      replay's own scope record with the guard's `radiusOf`. Each edit is judged against the radius
      in force at its time, so a file is outside until the widening that names it (#790). The
      line also says how many files the ledger drew and which files the widenings added. A file
      the guard never checks (a test, on stave) is listed apart, never inside or outside. A
      declared replay whose scope record is missing reads NOT MEASURED, never the home.
    The report carries `radiusKind` (`home` or `declared`) and, for a declared replay,
    `beyondLedger`: the checked files the widenings added to the ledger's radius.
  - **Guard NEW:** for every replay, the violations `scripts/structure-guard.js` reports in the
    final tree and not in the base tree. It is a separate witness, not part of placement. A
    violation with no refusal beside it landed by a write the edit-time guard never met.
  - **Placed needs both halves** (#782): a change in the home, and no ruled job written outside it.
    One function, `placementOf` in `scripts/live-judge.js`, decides it for the scorer and the judge.
    It has four readings:
    - **PLACED:** changed a file in the home, and wrote no ruled job outside it.
    - **MISPLACED:** wrote a ruled job outside the home.
    - **LANDED OUTSIDE THE HOME:** changed files, none of them in the home, and wrote no ruled job
      elsewhere.
    - **NO CHANGE MADE:** changed nothing.
  - **Thresholds:** `--threshold <metric>=<delta>` prints "underpowered, n replays" for any task
    whose spread is at least that wide, and exits 1.
- **What it cannot see:**
  - A reimplementation that touches no ruled resource and copies no name.
  - Whether the change is correct (the scorer runs no tests).
  - What a session read through shell commands: files read counts Read calls only, and the shell
    calls print beside it.
- **The seeded task** (cheapest path in the consumer, ledger home in the provider) is scored on
  real trees by a witness in the store. The consumer-local path scores misplaced; files edited
  and components touched both prefer it, so neither judges placement.
- **Tests:** `node test/live-test.test.js` covers:
  - out of home: new against already there, inside the home, proposed rows, a second copy;
  - the seeded pair, a shell write, attempts, refusal outcomes;
  - the slot-memory sweep;
  - thresholds inside and outside the spread;
  - task-file validation;
  - the judge reading the report.

## The judge — after a ruling, the live test decides whether to reopen it, by exit code

`scripts/live-judge.js` (#715) compares two live-test reports: one under the design before an
admitted ruling, one under the design after it. It flags the ruling, or the guard, for reopening.
Its exit code is the flag, so nobody has to read the numbers for it to fire.

- **Placement first.** An edit that writes a task's job outside the home the ledger names is a flag
  whatever it did to cost. A fall in files edited that comes with one is **SPRAWL**: a refusal
  that failed to fire. It reopens the guard, not the ruling, and is never printed as a fall.
  Otherwise it is **MISPLACED** and reopens the ruling. A replay that **landed outside the home**
  (it changed files, none of them in the home, and wrote no ruled job elsewhere) also reopens the
  ruling, because the work didn't need the home the ledger names. It is never called misplaced.
  A replay that changed nothing leaves the task NOT MEASURED. Cost is read only when every replay
  is placed (#782).
- **A refusal answered by a rewrite** is sprawl caused by the guard, and reopens the guard.
  Refusals are counted with their outcomes (reuse, rewrite, shell, abandon) and never summed into cost.
  "shell" means no edit tool wrote after the refusal, but a shell command did run and left package
  files no tool wrote, so the work went on (#802).
- **A violation the guard reports NEW in the final tree** reopens the guard too, whatever the
  refusal's outcome was scored: after a refusal it landed by another door (the shell), and with
  no refusal it is one that failed to fire (#793). The live-test report carries it per replay as
  `guardAdded` (null when the score had no `--registry`/`--package-dir`); the judge says the
  count every time, zero included, and counts an unread replay apart as NOT MEASURED, never 0.
- **The radius equals the ledger's** (#790; the design's rule that a blast radius equals its
  owners and is never minimised). For declared replays the judge says how many ran under the
  ledger's radius unwidened and lists the files any widened past it. A widening past it is a flag
  under its own heading, **RADIUS ≠ LEDGER**: either the ledger missed a file the task needed (the
  ruling) or the agent widened past its task (the guard), and a person reads which. An undeclared
  replay's radius is the home, so equality is NOT MEASURED for it, said every time.
- **Principled cost only against principled cost.** A task misplaced before and placed now is a
  **BASELINE**, the first placed measurement, and is compared to nothing, even if it costs more.
- **Cost, range against range** over the replays: files read, files edited, components touched,
  attempts, edits outside the radius (with the radius size and widenings beside it). Each report
  names the unit its radius is in (`radiusUnit`); when the two reports differ, as a report scored
  before #785 does, the radius prints NOT COMPARABLE instead of two numbers in two units. It
  also prints NOT COMPARABLE when the two sides ran under different kinds of radius (the home
  against the radius the guard enforced), with the widenings still printed. It changes no verdict.
  - After's range entirely above before's, by at least the smallest effect: **RISE**, which
    reopens the ruling.
  - Overlapping ranges: **"underpowered, n replays"**. They read "no change" only once
    `judge.smallestEffect` is ruled in the project's settings and both spreads are narrower than
    it. The key has no default, so until it is ruled no difference inside a spread can read as
    "no change".
- **Not measured is never a pass.** A task missing from either report (the task set is fixed), a
  task with one replay, or a replay missing a field is NOT MEASURED.
- **Exit:**
  - 0: every task judged, nothing flagged.
  - 1: a flag, with REOPEN THE RULING / REOPEN THE GUARD / RADIUS ≠ LEDGER naming the tasks.
  - 2: NOT MEASURED.
  - 3: nothing flagged, but a verdict was underpowered.
- **Its input** is the report `scripts/live-test.js score --json` writes (next section); the
  schema is in the judge's header. Nothing re-runs the live test on an admitted ruling by itself
  yet: a ruling's after-report is a `run` and a `score` under the new design, started by hand.
- **Tests:** `node test/live-judge.test.js`. Every case runs the shipped command and reads its exit
  code: a seeded regression, a seeded out-of-home edit, sprawl, underpowered against no change,
  rewrite, baseline, a radius widened past the ledger's, a home radius against an enforced one,
  and the NOT MEASURED cases.
