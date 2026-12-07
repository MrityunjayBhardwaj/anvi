# Changelog

All notable changes to Ānvīkṣikī are documented here.

Version format: `YYYY.0M.PATCH` — the number says *when* a release was cut, not what
it broke. Whether an existing install has to migrate is stated by a **MIGRATION
REQUIRED** line directly beneath the version heading, which `install.sh` parses and
surfaces in `--version-list`. The month is always zero-padded, because versions are
matched as exact strings and `2026.8.0` would not find `2026.08.0`.

Releases before `2026.08.0` used [semantic versioning](https://semver.org/) and keep
the numbers they were published under.

## [2026.12.0] — 2026-12-07

Architecture: a design names who owns each library, piece of state and door, and a second component reaching for what another owns is refused once the owner rules it.

The milestone was planned as `2026.11.0` and is cut in December, so it carries
December's number: a version records the month it is cut. Placed is now `2027.01.0`
and Consolidated `2027.02.0`.

Its proof is on stave. With the sound library (`@strudel/webaudio`) ruled to the
`engine` component, six live sessions were replayed, with the plan committed before
any ran. When the task's issue named the library's sound list, the guard refused
the direct import 3 of 3 times. Each agent then added the loader to `engine` and
called it from there, and nothing reached the library by another route. On the plain
task, no agent reached for the library directly, in 6 of 6 runs (3 before the ruling,
3 after). All four of the milestone's conditions are met. The full account, with
every figure, is in issue #698.

**No migration is required.** Run `./install.sh --sync` (or `/anvi:update`) to link and
register the five new hooks:
- `session-area-start.js`;
- `write-scope-guard.js`;
- `structure-bash-hook.js`;
- `structure-symbols.js`, which the guard loads;
- `merge-area.js`, which the merge check loads.

`./install.sh --check` names any that aren't linked yet. Nothing new refuses until a
design carries a ruled row, a task declares its radius, or a registry entry names areas.

### A design names owners, not only imports

- **An ownership ledger** (#724, #747). A design may carry `resources`: one row per
  outside library, piece of state, registry or owner-only function (a door), each
  with an owner. It may also carry `jobs`: each job's home, its resources and its
  doors. `ownership-ledger.js` proposes rows from the import graph, and from the
  project's own type checker with `--index`. It never writes the design in place.
- **The survey reads the project's own TypeScript** (#731, #743). The ownership index
  records who loads, writes, defines and calls what, and gives each job a signature.
- **Only a ruled row refuses** (#724, #751, #786). A row with a `ruled` date refuses a
  new second toucher. A row without one is reported ("would refuse once ruled") and
  never refused. Ruling a row doesn't change the design id, so it needs no new
  baseline.
- **Libraries, entrances, doors and fields** (#751, #781). A library row can cover
  several package names and narrow where its owner may import it. A component can
  name its entrance files. A door row names the symbols only its owner may reference,
  resolved by the type checker through aliases and re-exports.
- **An entry is not a door** (#768). An entry is a way in: a call to it from outside
  is its use. A door is owner-only: every outside reference to it is a finding.
- **Homes, not touchers** (#728, #769, #770). The owner rule and the ledger count the
  components whose import runs, and a types-only import of an owned library is
  allowed (#764).

### Where a task belongs, and keeping it there

- **PLACE(task)** (#750, #777). A task is placed by its distance to each owner's ruled
  jobs, with four outcomes: home, split (naming the door into each side), no existing
  home, and couldn't tell. It's a reading at plan time; nothing is refused on it.
- **Session start shows the task's owners** (#757). When a session declares its task,
  it starts with the candidate homes, their distances and the doors into them.
- **Write scope** (#756). Once a task is placed, an edit outside its radius is refused,
  with the radius and the widening command named.
- **Merge area** (#754). A pull request that changes files outside its area is
  refused at merge, for a package whose registry entry names areas.
- **A shell write into a registered package is judged right after it lands** (#772).
  Until now it was judged only at merge.

### Measuring what the design does

- **The live test** (#783, #787, #789, #800). Fixed tasks are replayed as real sessions
  on scratch copies and scored placement first, with each task's spread printed
  beside every figure.
- **The judge** (#776, #799). After a ruling, it compares two live-test reports and
  reopens the ruling, or the guard, by exit code. A violation that landed through the
  shell reopens the guard.
- **Instruments as one command** (#755, #773): coupling and smells per component, each
  beside a control (#746, #780), and the forceable share of duplication against the
  ruled threshold (#745).
- **A per-task report** (#749) of what a session read, edited and was refused.
- **Runtime co-execution** (#752) names couplings nothing static explains. A
  **hot-path manifest** (#753) gives a notice on a measured-hot edge at edit time; it
  never refuses.
- **One settings file per project** (#742) holds the numbers measurements are judged by.

### Fixes

- A printed regenerate command never writes over the locked baseline (#798).
- Arming keeps a package's own check, and a promote never drops one (#767).
- The merge check judges a renamed repository under either name (#737), and the meter
  tells its turned-away calls from the merges it saw (#738).
- Import-equals, triple-slash references, declaration files and linked workspace
  packages are read as the analyser reads them (#729).
- A store record is named as it sits on disk when names differ only by case (#736).
- CI runs the TypeScript-gated tests instead of skipping them (#733).
- The agents' per-task gates are a visible checklist, not a format for hidden
  reasoning.

### Known limits

- **A read through a global isn't seen as a touch** (#801). On stave, `engine`
  publishes its sound map on `globalThis`, and a component that reads it there gets
  past the owner rule.
- **Shell edits are judged after they land**, by the bash hook and at merge, never
  before. They still get none of the notes about the files they change (#697).
- **Few doors are ruled.** 9 of stave's 10 ruled jobs declare no door, so the door rule
  refuses nothing there yet.
- **The placer is below its floor**: it recovers 2 of 10 ruled jobs, against 0.8
  (#795). Recall on the known sprawl cases is 1 of 3 (#794).
- **The live test calls a refusal "abandon" when the agent carried on through the
  shell** (#802).
- **The hook Claude Code runs is still the user's copy**, not the locked one (#681).

## [2026.10.0] — 2026-10-30

Armed: the framework starts refusing. An edit that breaks a project's declared design is refused before it lands, and what decides a refusal can be locked so only the owner can change it.

The release had one irreversible change, and its name was meant to be falsifiable: if
it shipped and nothing was refused anywhere, the name would be wrong. It held up. On
stave, the first armed project, the guard refused 2 edits out of 2 chances during the
trial (2026-10-14 to 10-28), and the owner ruled both refusals right. Then the list of
allowed rule breaks shrank for the first time, from 18 to 17. Moving a misplaced
helper to its rightful owner exposed a test with a wrong mock order; the test was
fixed instead of the design being bent. The full account is in issue #532.

**No migration is required.** Run `./install.sh --sync` (or `/anvi:update`) to pick up
the new hooks. Nothing is armed until you arm a package yourself.

### The structure guard refuses what breaks a declared design

- **Design as a component graph** (#554). A design names components (directories or
  files) and which may import which. An import between two components the design
  doesn't declare is refused at edit time, before the edit lands.
- **Refuses only what an edit adds** (#545). Imports that already exist are listed in
  a baseline and tolerated. The baseline names the design it was measured under, and
  a mismatched pair is refused rather than judged (#535).
- **Armed per package, and only after its graphs agree** (#450). Before arming, a
  project's real past sessions can be replayed through the guard (#541). During a
  trial, refusals are counted (#548), and an untested window can't read as a passed
  one: the report counts chances to refuse (#604).
- **Sees git worktrees** (#552). A guard that timed out is counted as not judged,
  never as an applied edit.
- **A repair can't be undone in silence** (#460). When a baselined import goes away,
  you're told, along with the command that locks the repair in.
- **Type-only imports** can be counted by a design that asks for it (#676).
- **Imports written through the shell** are judged when a pull request is merged
  through Claude Code (`gh pr merge`), and only for what the branch adds (#670). The
  trial report judges the default branch whole, so nothing that landed by another
  door goes uncounted (#669).
- **A project's own boundary check can refuse**, not only watch (#606, #661). On
  stave it has refused since 2026-10-29.
- **Design changes are decided on evidence**: refusals per component pair per design
  version, and what a proposed design would reclassify (#668).
- **Removed: the "implied" rule** (#543). It refused imports a file genuinely needs.

### What decides a refusal can be locked, so only the owner changes it

- **Locked, per package, by the owner's choice** (#683). A locked package's design, baseline, check adapter and mode live in a
  root-owned directory. The agent prepares a change; the owner reviews it and applies
  it with their password, pinned to a digest of exactly what was reviewed.
- **The review shows every field that changes**, not chosen ones (#684).
- **One reviewed guard version is installed at a time**, with the owner's password
  (#686).
- **The lock runs on its own node, root never runs git, and the owner's commands
  start from an empty environment** (#688), so nothing the agent can edit runs as
  root.

### Delivered entries now state how fresh they are

Every catalogue entry that reaches a session now comes with a statement of whether
anyone has re-checked it against the code it cites. **Nothing is withheld.** An entry
that has not been re-checked is still delivered, with its state stated plainly next to it.

- **On an edit**, the entries injected for the file get one line counting them as
  *verified* (still green since a re-validation stamp or the commit that fixed it) ·
  *drifted* (a cited file changed since then) · *never confirmed* (no stamp and no
  fix to measure from) · *not checked this edit* (no answer this time, with the
  reason). Zeros are printed. Only verified entries carry a ✓. The line prints on the
  first delivery for a file in a session, and again whenever the counts change.
- **When a prompt names entries**, they arrive with one line saying which carry a
  re-validation stamp (and its date) and which never have. That path runs no git,
  so it grades nothing, and the line says so.
- **The currency report** prints the same four counts for a project, and its
  `--json` rows carry each entry's state, anchor and stamp.
- **Entries can record what licensed them**: `**EVIDENCE:** observed | source |
  inferred`, asked for by the error-pattern and invariant templates and the
  session wrap. Existing entries are not backfilled; the report counts them as
  *not recorded*.

**No migration is required**, since nothing leaves the delivery set. Expect most
entries to read *drifted* or *never confirmed* at first. `/anvi:update` now prints
each project's four counts so the numbers are seen there first, and
`/anvi:currency` re-validates entries.

### Drift has a direction, and a ceiling

- **Each session must end with fewer drifted entries than it started with** (#679).
  The start count is taken in the background at session start; the wrap compares
  against it and says fewer, not fewer, or not measured, with the reason.
- **A project past its drift ceiling re-validates one batch before the wrap** (#581).
- **A freshness stamp counts only when its commit is on the trunk** (#643).

### What the framework itself costs

- **Every registered hook records what each run costs**, refusals included: bytes
  injected and milliseconds (#587, #589).
- **A report reads that meter** and says what each hook costs (#588). The wrap and the
  session report state this session's cost (#594).
- **Which workflows are read** is recorded, as a proxy for which commands run (#592).

### Delivery: the right entries, by boundary, on time

- **Every reader gets catalogue entries by boundary** (planning, debugging, Copilot),
  and says what it left out (#624, #627, #630).
- **Entries a prompt already names are delivered** instead of asked for in prose
  (#387), including every entry inside an id range (#596).
- **The context injector stops itself before its timeout** and names what it skipped
  (#572). It had been timing out on about 15% of edits, silently.
- **84 always-loaded rules for the moment of deciding** (#507), held to a stored
  per-machine surface limit (#502, #504).
- **Parsing is linear in the catalogue's size**, not quadratic (#569).

### Copilot

- **A Copilot compatibility layer**, and an installer that asks which integrations
  to install. A Copilot-only install reads the catalogues by boundary, can run its
  scripts, and removes retired hook files on `--migrate` (#630, #641, #645).

### Checks that say when they could not look

Many readers used to report "nothing found" when they had not looked. They now say so:

- a git read that never answered is not a verdict, and is not cached (#570, #573, #575);
- a falsification runner refuses to report a number it can't stand behind (#342);
- a rate that would round real findings to zero states a bound instead (#493);
- every live-state read says how much of its source it saw (#369).

Also in this release:

- assertions that wouldn't notice if their rule were deleted are found (#438, #481, #489);
- a guard for the shell idioms zsh rewrites before a command sees them (#246);
- closing keywords are read back before a description is published (#347, #362);
- an issue goes on the board with its Status in one command (#367).

### Removed

- **The new-module rule** (#510). Measured, it flagged 85% of new files.
- **The structure guard's "implied" rule** (#543).
- **The GSD interop layer and its upstream sync** (#196, #240), and
  `execute-plan.md`, whose gates already run in the executor (#337).

### Known limits

- **Shell edits are judged at merge, not at edit.** The edit-time guard judges the
  Edit and Write tools. A file changed through a shell command is judged when its
  pull request is merged through Claude Code. A merge on the GitHub web page runs no
  hook; the default-branch report counts it afterwards.
- **Shell edits get none of the notes about the files they change** (#697).
- **The hook Claude Code runs is still the user's copy**, not the locked one (#681).
  What decides a refusal is locked; the code that applies it is not yet.

## [2026.08.0] — 2026-08-01
**MIGRATION REQUIRED** — run `/anvi:update`; until a project is bound, its catalogue reads are declined

Two changes require an existing install to migrate: **planning documents moved into
the centralized store**, and **catalogue resolution now fails closed on identity**.
2.0.0 moved the catalogues out of your repo; this release moves the rest of the work
there, and makes the store prove who it belongs to before it serves anything.

### Releases are numbered by date from here on

This release is `2026.08.0` rather than `3.0.0`, and the change is not cosmetic.

Under semantic versioning the major digit's only signal here was "you must migrate" —
and 2.0.0 and 3.0.0 were both *correct* majors eight days apart, because this framework
kept changing its own storage contract. A signal that is permanently on carries no
information. Meanwhile the number could not answer the question the install path
actually raises: `git clone` then `./install.sh` takes trunk, nobody pins a version, and
what you want to know is how old your copy is.

So the number now says **when** — `YYYY.0M.PATCH` — and whether an upgrade needs action
from you gets its own field: a **MIGRATION REQUIRED** line beneath the version heading,
which `--version-list` renders as a `MIGRATE` column. A blank there means the release
does not state one, not that skipping the check is safe.

Older releases keep the numbers they were published under, so `--version 2.0.0` still
resolves, and `2.0.0`'s marker is backfilled because its own notes say the migration is
required rather than optional. The month is always zero-padded: versions are matched as
exact strings, so `2026.8.0` is a different version and reports as unknown.

### Why this release requires a migration

**1. Planning documents were durable nowhere, while every workflow reported a
completed run.** When catalogues moved to the store, `.planning/` was gitignored so
planning documents would not land in public repos. Nothing replaced the durability
that removed. The step meant to make those documents durable checks whether
`.planning` is ignored and, finding that it is, returns "skipped" — a per-run
conditional that a one-line config change turned into a permanent disablement. It
exits clean, reports honestly, and does nothing, so eleven workflows kept calling it
and kept reporting success.

Planning documents now live at **`.anvi/project_management/`** — inside the store,
which is a git repo that the checkpoint hook commits and pushes. The internal layout
is byte-identical; the tree was renamed, not restructured. A legacy `.planning/` is
still read, indefinitely, but says so loudly, and the conformance report names every
project that has not migrated.

The status word needed fixing alongside the move, and got it. Moving the tree created an
outcome that did not exist before — the store holds these documents — and it had no word of
its own: the step would have reported `skipped`, the same word as a tree held nowhere,
re-creating this very defect in a new place on the day the move shipped. A migrated tree
now reports **`durable_in_store`**, and `skipped_gitignored` is kept only for a legacy tree
that is ignored, where it additionally says on stderr that those documents are being
committed nowhere. Both carry an explicit `durable` boolean, because a reader decides what
to do next from that word alone.

**2. A directory that merely shared a project's name could read and write that
project's knowledge.** A store project was addressed as
`~/.anvideck/projects/<basename-of-your-directory>/`, and a name is self-asserted —
any folder can be called anything. An empty directory sharing a name resolved another
project's entire catalogue set.

Each store project now records the repository it belongs to in a `PROVENANCE.json`
beside its `.anvi/`, and resolution **fails closed**: the name selects which record to
consult, and the record decides whether you are served. A project with no record is
`UNBOUND` and a project whose record names someone else is `MISMATCH`; both have reads
declined and writes refused. **An install that does not bind its projects will find
them declined**, which is why the migration is required rather than advisable.

Reads and writes differ on purpose. Where anvi's own identity module is missing the
verdict is `UNVERIFIABLE`, which still serves reads with a warning and still refuses
writes — breaking every read because *our* module is absent would be worse than the
risk it guards, and an unverifiable write is the direction you cannot undo.

### Migration notes — upgrading an existing 2.0.0 clone

Run **`/anvi:update`** (or `./install.sh --migrate <project-dirs>`). It is idempotent
and state-driven, so a second run is a clean no-op. Per project it now performs link →
grant → **bind** → migrate, in that order: migrating before the link moves documents
somewhere nothing commits, and binding is what makes the result readable at all.

Then **verify, rather than inferring success from the absence of errors**:

```bash
node ~/.claude/anvi/scripts/conformance-report.js <project-dir>
```

Every check should read ✓. The one to read hardest is `binding` — each of the setup
steps can succeed while the project is still declined, which is exactly how an unbound
project used to read as a finished one.

A project is **refused, never silently repaired**, when its state needs a human: both a
local and a central catalogue copy, a git-tracked `settings.local.json`, a dirty index,
or a provenance record naming a different repository. Each refusal names the step that
resolves it.

### Added
- **`STORAGE.md`** — the single description of where your knowledge lives: the layout,
  why it is not in your repo, what each durability state means, how identity works, and
  how to move or remove any of it. Commands link here instead of restating it.
- **Identity binding** — `hooks/anvi-identity.js` (normalized remote, provenance record,
  and the `BOUND`/`UNBOUND`/`MISMATCH`/`MALFORMED` verdicts), `scripts/bind-store.js` to
  record it, and a `binding` conformance check whose unbound count is the rollout worklist.
- **`scripts/conformance-report.js`** — a read-only audit answering the question the
  three setup scripts do not: *is this project still in the state they require?* Reports
  the link, the access grant, repo hygiene, durability, planning migration and binding.
  Read-only always, and exit is always 0 — a check that breaks a build teaches people to
  stop running it. Its governing rule: **where a name could lie, read content.**
- **`scripts/ensure-store-durable.sh`** — the store is durable only as a git repo with a
  remote. Detects by default; `--apply` repairs the local side; creating the GitHub repo
  is outward-facing and needs an explicit `--create-remote` plus consent (default
  `anvi_artifacts`, default private), falling back to printed manual steps without `gh`.
- **`scripts/migrate-planning.sh`** — moves a project's planning tree into the store.
  Dry-run by default, copies then verifies **by content** before removing anything, and
  untracks with `git rm --cached` so history keeps every earlier version.
- **`PROJECT_MANAGEMENT.md`** — the end-to-end account of where work lives and why it
  survives, with the epic contract and the sidequest-routing model.
- **`planning-root`** CLI command, so the instruction layer can *ask* where documents
  live rather than hardcoding a path.
- **Clustered-id detection in the catalogue leak guard** — a pasted list of entry ids in
  a commit message or PR body is now caught, both for this project's own ids (which are
  individually collision-prone but unmistakable as a group) and by density for foreign
  ids a cross-reference can never match.
- **A `supersede` disposition in the currency workflow** — a vanished reference has two
  opposite causes with an identical signal: the entry's remedy shipped, or a later change
  inverted its premise. Sweeping on file-existence alone retires still-true entries.
- **The backup offer remembers your answer** (`--record-decline`). Declining used to be a
  reprieve rather than a decision — the next `/anvi:init`, in any project on the machine,
  found the same non-durable store and asked again. Repeatedly asking a question that has
  been answered teaches you to dismiss the prompt unread, and this is the one prompt that
  must still be read on the day it matters. `/anvi:init` now states durability without
  re-opening the question; `/anvi:update` is deliberately the one place a standing decline
  is revisited, and says so rather than pretending to ask for the first time. The record is
  deleted once the store actually has a remote, since it then answers a question that no
  longer exists.

### Changed
- **`/anvi:init` binds the project it just created, and verifies itself** with a
  conformance run. It previously created the catalogues, linked them, granted access —
  and never bound, so with fail-closed resolution live it produced projects that were
  declined while init printed success.
- **`/anvi:update` reports, per project, where that knowledge lives and whether it is
  safe** — resolved and absolute, with binding and durability stated rather than softened.
- **`catalogue-append` reports where the write landed**, not the path it walked to get
  there. Because `.anvi` is a symlink into the store, every write to a user's knowledge
  base used to announce itself as landing inside their repo — the exact misconception the
  storage model exists to correct.
- **`link-catalogues.sh` says whether it wrote**, distinguishing "added `.anvi`" from
  "already ignores `.anvi`", so idempotence is observable from the output rather than only
  from `git status`.
- **`/anvi:help` answers "where is my stuff"** without requiring you to already know.

### Fixed
- **`1.1.0` was listed as a release and could not be installed.** It had a changelog
  entry and no git tag, so `--version-list` advertised it while tag resolution could not
  produce it — since April, because publishing is two acts against two artifacts and
  nothing bound them. It is now tagged at the commit that declared it, and a check
  asserts both directions: every advertised version has a tag, every tag has an entry.
  Only the newest entry is exempt, since an entry legitimately lands before the tag that
  releases it, and the pending version is named in the output rather than skipped
  silently.
- **Knowledge that never left the machine read as durable.** A project whose catalogue
  entries were committed but never pushed reported `DURABLE` and passed — the same status
  word as a fully pushed project, the entire difference being a note attached to a passing
  check. Losing an entry because it was never pushed is the same outcome as losing it
  because it was never committed, by a slightly longer road, and every other way to lose it
  here already had its own state. Now `UNPUSHED`, and asked per project rather than from the
  store-wide ahead count, so one project's in-flight work does not report a finding against
  every other project in the store.
- **`planning-root` called a tree durable because nothing ignored it.** The verdict came
  from whether an ignore rule existed — a config fact standing in for a data fact — and the
  absence of a rule is not the presence of a commit, so a project with neither reported
  `durable: true` while its documents were held nowhere. It now measures what git actually
  tracks. Partial tracking is real, and common — an ignore rule added after some files were
  already committed — so the counts that produced the verdict (`files`, `files_committed`)
  travel beside it rather than being rounded to whichever end is nearer.
- **Declining the backup also cost you your history.** Where the store was not yet a git
  repo, saying no left it tracked nowhere at all. A backup and a history are different
  properties and only one of them is outward-facing — `git init` on a local directory
  publishes nothing — so both doors that make the offer now run the local half on decline.
- **A store project was refused the knowledge it owns.** The access check decided
  ownership from one operand — whether the path was inside the store — and never consulted
  the caller, so a project whose working directory *is* its store directory was asked to
  prove it owned itself. Containment is now resolved by realpath rather than compared as
  path strings, because a symlink can forge the string form.
- **The migration's commits took the whole index.** Both ran `git commit` with no
  pathspec, so migrating one project could commit another session's staged work, and sweep
  half-written catalogue entries in beside its own tree. Scoping them then broke the common
  case — a pathspec naming a path git has never tracked is rejected wholesale — which is
  now handled, with the success line moved inside the branch that actually succeeded.
- **Entry ids ending in `.` did not parse at all.** A catalogue writing `## <ID>. "Title"`
  produced no entries, no error and no warning, leaving a large share of one project's
  knowledge invisible to the report, the point-of-use injector and the leak guard. Sub-ids
  such as `B1.1` are now captured as ids in their own right.
- **A dated addendum collided with the entry it amends.** A level-3 heading reusing its
  parent's id classified to the same role, so a per-id join could pair a parent's "before"
  against an addendum's "after" and manufacture a spurious flip. The discriminator is the
  parent's presence, never heading depth — whole catalogues author every primary entry at
  level 3.
- **A dharana alignment cross-reference was cross-paired with the invariant whose id it
  reuses**, by a join that keyed on the id alone.
- **`new-project` wrote catalogues into a local `.anvi/`** with no store awareness — the
  last workflow still on the pre-2.0.0 model.
- **The update's verify step confirmed the symlink and the grant**, both of which are true
  of a project the resolver declines, so it could report success for a project unable to
  read its own catalogues.
- **`bind-store` skipped any project not already linked** — precisely the population that
  fail-closed resolution affects, so the decline named a tool that would refuse to act.
- **The conformance binding check printed `NOT_APPLICABLE` for bound projects**, so the
  instrument whose count *is* the rollout worklist could not count them.
- **A test file read as binary** because a join separator was written as a raw NUL byte,
  which made BSD `grep` silently report zero matches for anything in it.
- **Currency guidance on a dirty tree** — the report reads line ranges from disk and asks
  git a question anchored on them, which git answers against committed content, so every
  entry below an uncommitted edit is attributed to the wrong history. Nothing errors and
  the answers are well-formed and wrong.

## [2.0.0] — 2026-07-23
**MIGRATION REQUIRED** — catalogues move into the store; an install from 1.1.0 or earlier keeps them in a local `.anvi/`

Major release. Since 1.1.0 the framework grew a **centralized knowledge store**:
catalogues, Ground Truth docs, and memory now live under `~/.anvideck` (backed by
a private git remote) and are reached from each project through a symlinked `.anvi`.
This is a **structural, non-backward-compatible change** — an install from 1.1.0 or
earlier keeps its catalogues in a local `.anvi/` directory and must be migrated to
become current. The new `/anvi:update` command (and `install.sh --migrate`) performs
that migration; the version bump to 2.0.0 signals that the migration is required, not
optional.

### Migration notes — upgrading an existing 1.1.0 (or earlier) clone

Run **`/anvi:update`** (or `./install.sh --migrate`). It is idempotent and
state-driven — it reconciles what is *installed* against what the repo ships, so it
does the right thing whether or not you had already `git pull`ed, and a second run is
a clean no-op. It performs:

1. **Framework sync** — copies the current cognitive OS, workflows, hooks, CLI,
   agents, and skills into `~/.claude/` and re-registers hooks idempotently.
2. **Stale-hook pruning** — removes hook files and settings registrations for anvi
   hooks that are no longer shipped (keyed on an explicit known-removed list, so a
   user's or GSD's hooks are never touched).
3. **Per-project structural migration**, for the projects you select:
   - **Catalogue centralization** — moves a project's local `.anvi/` into
     `~/.anvideck/projects/<name>/.anvi` and replaces it with a symlink, so there is
     one physical copy reached locally (no split-brain). A project with both a local
     and a central copy is *refused*, not merged — resolve those by hand.
   - **Scoped permission grant** — adds `~/.anvideck/projects/<name>` to the
     project's `.claude/settings.local.json` `additionalDirectories`, so a fresh
     (non-elevated) session can actually read and append its own centralized
     catalogues. Scoped to the one project, never blanket.
4. **Optional memory backup** — the checkpoint hook can mirror each project's memory
   into the store at session end. **Opt-in** (`~/.claude/anvi-config.json`
   `"memorySync": true`); off unless you enable it, since memory leaves the machine.

Your data is preserved untouched throughout: store catalogues, per-project memory,
existing permission grants, and your own `settings.json` hooks.

### Added
- **`/anvi:update`** — one command that takes an existing clone from any version to
  fully current: framework + hook registrations + every selected project's catalogue
  structure. Idempotent, state-driven, and interactive only where a human decision is
  genuinely needed (`skills/anvi-update/`, `workflows/update.md`).
- **`install.sh --migrate`** — one-pass upgrade: framework `--sync` + stale-hook
  prune + per-project `link-catalogues.sh --apply` + `grant-catalogue-access.sh` over
  selected projects.
- **Stale-hook pruning** in `scripts/register-hooks.cjs` (`--prune`) — removes
  registrations and orphan files for retired anvi hooks, conservatively.
- **Centralized store + symlink model** — catalogues live in `~/.anvideck`, reached
  via a symlinked `.anvi`; `/anvi:init` and `scripts/link-catalogues.sh` create the
  layout; the resolver warns on split-brain (multiple physical copies of a kind).
- **Scoped permission grant** (`scripts/grant-catalogue-access.sh`) — a fresh session
  can read/write its own centralized envelope without a blanket grant.
- **Provenance Check** — base-layer gate + `provenance-guard.js` hook flagging results
  from surfaces not scoped to the current project.
- **Currency gate** — `hooks/currency.js` + `scripts/currency-report.js` +
  `/anvi:currency`: detects when a catalogue entry has drifted from the code its REF
  points at, with a re-validation ritual. Folds in vendored-source version freshness
  via optional `VENDOR.json` manifests.
- **Memory durability** — the checkpoint hook mirrors project memory into the store
  (opt-in); catalogues auto-commit and push to the `anvi_artifacts` remote on Stop.
- **Catalogue-ID leak guard** (`catalogue-id-leak-guard.js`) — keeps private catalogue
  IDs out of outward-facing repo content (commits, issues, PRs).
- **Hook liveness harness** (`test/hook-liveness.test.js`) — spawns each hook the way
  the harness does and requires its output to arrive, so a silently-dead hook fails.
- **New skills/workflows**: `/anvi:sess-wrap`, `/anvi:currency`, and session-retention
  control in `/anvi:settings`.
- **Standalone operation** — the CLI's planning lib is vendored (`bin/lib/`); anvi no
  longer depends on a GSD install.

### Changed
- `/anvi:help` now lists all commands (was a partial listing).
- Catalogues use the canonical entry-count header format; a size-triggered compaction
  protocol keeps them lean with stable IDs and git-only archival.
- Licensing: anvi is GPL-3.0; the vendored GSD planning lib preserves its MIT notice.

## [1.1.0] — 2026-04-02

### Added
- **Ground Truth — Three-Layer Grounded Abstraction**: New core mechanism requiring every catalogue entry to trace through three layers to source code: Catalogue → Ground Truth doc → source file:line
- **Grounding Check** in base-layer.md: New always-active check — before hypothesizing about external systems, verify against Ground Truth docs or mark boundary as OPAQUE
- **Ground Truth Meta-Prompt** (`templates/ground-truth-meta-prompt.md`): Produces end-to-end pipeline traces with file:line citations from source code + docs input
- **Ground Truth Inventory** section in dharana Contents: tracks which reference systems have Ground Truth docs, source code, and staleness
- **Mandatory `**REF:**` field** in all catalogue templates (hetvabhasa, vyapti, krama): every project-specific entry must reference a Ground Truth doc
- **"After hitting an opaque boundary"** trigger in dharana instantiation routine: download source, create Ground Truth doc, wire REFs

- **`/anvi:ground` command** — 8-step workflow + skill for establishing grounding on existing projects: audit → identify → download → generate → wire → verify → update dharana → report. Flags: `--audit-only`, `--system [name]`, `--rewire`, `--verify`
- **Step 6 in `/anvi:init`** — offers Ground Truth setup for new projects
- **`/anvi:rq` rewrite** — now derives questions from Ground Truth opaque regions, discrepancies, ungrounded entries, and misaligned invariants. Questions ranked by uncertainty-collapse leverage, not activity type alone
- **`debug-grounding-gate.js` hook** — UserPromptSubmit: detects debugging keywords, injects Ground Truth doc paths + boundary REFs before Claude starts thinking
- **`experiment-protocol-guard.js` hook** — PreToolUse:Bash: requires experiment protocol (hypothesis + prediction) before running diagnostic tools
- **6-point enforcement chain** documented in `ENFORCE.md`

### Changed
- dharana-spec.md: Added Three-Layer Grounding Requirement section before Contents
- adaptive-observation.md: Added Ground Truth integration to boundary-pair observation
- base-layer.md: Added Grounding Check between Existence Check and Observation Check
- hetvabhasa-template.md: Added Entry Format section with mandatory REF + Ground Truth docs instructions
- vyapti-template.md: Added Entry Format section with mandatory REF
- krama-template.md: Added Entry Format section with mandatory REF
- Dharana instantiation routine: Project init now downloads source + creates Ground Truth docs; session start checks Ground Truth staleness; new entries require REFs

### Philosophy
The Ground Truth mechanism addresses the failure mode where catalogue entries become disconnected from the actual source code they describe. When docs say one thing and code does another, ungrounded catalogue entries propagate the wrong understanding. The three-layer chain ensures every claim can be backtracked to a specific line of code that either confirms or contradicts it.

## [1.0.0] — 2026-03-23

### Added
- Full installer: deploys framework, 17 agents, 47 skills, CLI in one command
- Updated README with complete command reference, architecture overview, installation guide
- GSD coexistence detection in installer
- Migration instructions for GSD users

### Changed
- Installer now deploys workflows, agents, templates, CLI, and skills (was: cognitive OS only)
- README rewritten for v1.0 with GSD diff table, command reference, cognitive OS overview
- Moved from "Unreleased — v1.0.0" to released v1.0.0

## [0.11.0] — 2026-03-23

### Added
- 23 utility workflows: add-phase, remove-phase, insert-phase, list-phase-assumptions, validate-phase, plan-milestone-gaps, verify-work, verify-phase, add-tests, audit-uat, audit-milestone, map-codebase, ship, pr-branch, review, note, add-todo, check-todos, plant-seed, next, help, health, settings, stats, autonomous, cleanup, ui-phase, ui-review
- 8 agents: anvi-codebase-mapper, anvi-integration-checker, anvi-nyquist-auditor, anvi-advisor-researcher, anvi-ui-researcher, anvi-ui-checker, anvi-ui-auditor, anvi-user-profiler
- 25 skill definitions for all utility commands
- Full GSD command parity under `/anvi:` namespace (47 total skills)
- Review lens integration in verify-work and review workflows
- Cognitive metrics in stats workflow

## [0.10.0] — 2026-03-23

### Added
- `/anvi:new-project` — project initialization with parallel research + design lens
- `/anvi:new-milestone` — new milestone cycle with cognitive state carry-forward
- `/anvi:progress` — situational awareness with cognitive metrics display
- `/anvi:pause-work` — session handoff with tattva checkpoint (cognitive state preservation)
- `/anvi:resume-work` — session restoration loading cognitive state FIRST
- `/anvi:complete-milestone` — archival with cognitive retrospective
- `/anvi:session-report` — session summary with cognitive metrics
- `anvi-roadmapper` agent — goal-backward roadmapping with design lens
- `anvi-project-researcher` agent — domain research with boundary scanning
- `anvi-research-synthesizer` agent — synthesizes 4 parallel research outputs

## [0.9.0] — 2026-03-23

### Added
- `/anvi:plan-phase` — phase planning with design lens (ownership, lifecycle, pre-mortem, UX precedent)
- `/anvi:discuss-phase` — adaptive questioning with design-lens gray area identification
- `/anvi:research-phase` — standalone research with boundary scanning (dharana)
- `anvi-planner` agent — design lens native: every task gets ownership, lifecycle, and pre-mortem statements
- `anvi-checker` agent — 13 verification dimensions: 7 standard (GSD) + 6 cognitive (A-F: vyapti alignment, krama correctness, hetvabhasa resistance, observation testability, ownership clarity, UX precedent)
- `anvi-researcher` agent — boundary scanning before investigation, confidence-tagged findings, source hierarchy
- `anvi-verifier` agent — review lens: Chesterton, Beck's 4 rules, Lokayata observation, hetvabhasa susceptibility, vyapti alignment

## [0.8.0] — 2026-03-23

### Added
- `/anvi:execute-phase` — wave-based parallel plan execution with cognitive OS integration
- `/anvi:do` — freeform text router to Anvi commands
- `/anvi:quick` — small ad-hoc tasks with atomic commits and base layer checks
- `/anvi:fast` — trivial inline execution (no subagents, no overhead)
- `anvi-executor` agent — fork of gsd-executor with per-task cognitive gates (krama, Lokayata, pancavayava)
- `anvi-tools.cjs` CLI — delegates to GSD lib modules, adds cognitive commands (tattva-checkpoint, catalogue-append, catalogue-review, cognitive-state)
- `workflows/execute-phase.md` — tattva checkpoint between waves, pratyahara failure protocol
- `workflows/execute-plan.md` — per-task cognitive gates (BEFORE/DURING/AFTER)
- `workflows/quick.md` — base layer integration with --discuss, --research, --full flags
- `workflows/fast.md` — minimal overhead, fire-and-forget
- `workflows/do.md` — routes to /anvi: namespace

## [0.7.0] — 2026-03-23

### Added
- `/anvi:debug` slash command — cognitive OS-native debugging (Phase 1 vertical slice)
- `anvi-debugger` agent — complete rewrite of gsd-debugger with diagnose lens as native investigation protocol
- `workflows/debug.md` — orchestrator: catalogue pre-check, agent spawn, post-resolution catalogue update, recovery protocol
- `templates/debug-session.md` — extends GSD DEBUG.md with classification, boundary scan, compressed insight, pattern match, and 5-limbed validation fields
- Cognitive chain replaces hypothesis loop: gather → classify → scan boundaries → compress → prove → fix → ship

## [0.6.0] — 2026-03-23

### Added
- `/anvi:sync` slash command — checks GSD upstream for changes, categorizes them, suggests what to port
- `scripts/watch-gsd-upstream.sh` — CLI tool for GSD version tracking and diff reporting
- Snapshot-based diff: creates a snapshot of GSD state, compares on next check
- Installer now copies scripts and /anvi:sync skill


## [0.5.0] — 2026-03-23

### Added
- `/anvi` slash command — activates cognitive OS for current session, loads base layer + project catalogues, optional lens argument (diagnose/design/review/recover)
- `/anvi:init` slash command — initializes project with .anvi/ catalogues and CLAUDE.md directive, supports --no-claude-md flag
- `/anvi:session` slash command — session-only activation without modifying any files
- Skill definitions in `skills/` directory (anvi, anvi-init, anvi-session)
- Installer now copies skills to `~/.claude/skills/`

## [0.4.0] — 2026-03-23

### Added
- `install.sh` — installer script (copies to ~/.claude/anvi/, optional project catalogue init)
- `SKILL.md` — Claude Code skill entry point for auto-discovery and /anvi activation
- Version tagging (v0.1.0, v0.2.0, v0.3.0, v0.4.0)
- `CHANGELOG.md` — retroactive version history

### Changed
- README installation section updated with actual installer command

## [0.3.0] — 2026-03-23

### Changed
- Hetvābhāsa entries lead with root cause, not workaround cascade
- "Min 3 observations" → signal-based threshold ("gather until unsurprising")
- Modes → lenses (applied simultaneously, not sequentially)
- Recovery is a base-layer failure signal — triggers "which check should have caught this?"
- Pañcāvayava scoped to behavioral changes only (skip for renames, imports, formatting)

### Added
- Output translation layer — adapts to user profile language or generalized English
- GSD hooks loading mechanism (3 concrete integration paths)
- Catalogue maintenance protocol (review + prune at every 10th entry)
- Collaborative knowledge (vāda) in base layer — input type classification, credibility-aware disagreement
- "When NOT to use this" self-test in README
- Base-layer reinforcement protocol after every recovery

## [0.2.0] — 2026-03-23

### Changed
- All examples in templates are now project-agnostic (generic)
- Removed all struCode/Strudel/p5.js-specific references from framework

### Added
- Empty "Project-Specific" sections in all catalogue templates

## [0.1.0] — 2026-03-23

### Added
- Cognitive OS base layer (7 action checks, 2 interaction checks)
- Four lenses: diagnose, design, review, recover
- Context rot prevention (tattva checkpoint, selective pratiprasava)
- Translation layer (Sanskrit → plain English, 40+ term mappings)
- Reference templates: hetvābhāsa, vyāpti, krama (6 universal entries each)
- GSD compatibility hooks: executor, planner, checker, debugger
- README with architecture overview and philosophy
