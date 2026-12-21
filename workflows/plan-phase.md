<purpose>
Orchestrate phase planning with design lens integration.
Forked from GSD plan-phase.md. Research → planner → checker verification loop.

Cognitive integration points (per BUILD_v1.md):
- Design lens in planner prompt (ownership mapping, lifecycle, pre-mortem, UX precedent)
- 6 cognitive dimensions (A-F) in checker alongside existing GSD dimensions
- Boundary scanning (dharana) in researcher prompt
</purpose>

<cli_resolution>
```bash
CLI_PATH="$HOME/.claude/anvi/bin/anvi-tools.cjs"
PM="$(node "$CLI_PATH" planning-root --raw)"   # resolved, never spelled (invariant 2)
echo "$PM"                                     # the value the steps below use
```
</cli_resolution>

<core_principle>
**Plans are prompts, not documents.**

A plan that tells the executor "implement authentication" will produce inferior results to one that says "Create JWT auth with refresh rotation using jose library, store refresh tokens in httpOnly cookies, add /auth/login and /auth/refresh endpoints."

The design lens ensures plans are grounded in structural analysis, not wishful thinking.
</core_principle>

<process>

<step name="initialize">
Load config and phase context:
```bash
CLI_PATH="$HOME/.claude/anvi/bin/anvi-tools.cjs"
INIT=$(node "$CLI_PATH" init plan-phase "${PHASE}")
if [[ "$INIT" == @file:* ]]; then INIT=$(cat "${INIT#@file:}"); fi
```

Also load cognitive state — **by boundary, never whole.** The catalogues are far too
large to read in a planning turn, and reading "some of them" is a selection nobody
stated. The selection is the boundary index in `dharana.md`: each boundary names the
entries that belong to it, and the command below delivers those entries by id and says
what it left out. Nothing is matched against the plan's text.

```bash
node "$HOME/.claude/anvi/scripts/boundary-entries.js" --list; echo "exit=$?"
```

From that list, name the boundaries this phase touches — from the phase goal and the
files it will change. Call the chosen ids `{BOUNDARY_IDS}` (boundary ids as `--list` prints them, space-separated); every
step below uses them. Then:

```bash
node "$HOME/.claude/anvi/scripts/boundary-entries.js" {BOUNDARY_IDS}; echo "exit=$?"
```

- **Exit 0** — the output opens with its own counts: entries indexed, delivered,
  withheld (each withheld id named), and the index's coverage of the whole catalogue.
  **Tell the user those counts before planning, every time — including when they are
  zero.** A count said only when it is alarming lets silence read as safety.
- **"No entries are indexed"** is an absence in the index, not a finding that no
  lessons apply. Say it that way, and plan knowing the pre-mortem has no catalogue input.
- **Exit 1** — read the message: `NO SUCH BOUNDARY` or a usage line means an id was
  wrong, so re-read `--list`; `Cannot find module` means the script is not installed
  here (run `/anvi:update`) — that is "could not look", not "no lessons".
- **Exit 2** — `NOT LOOKED`, with one of two causes named in the message: the install
  cannot run the delivery (run `/anvi:update`), or this project's catalogues could not be
  read (read the entries yourself, or fix the project's `.anvi` link). Say which. Do not
  plan as though the project had no lessons.
- Entries that belong to no boundary are **not reachable** this way; the coverage line
  counts them. If one is known to matter, name it and read it directly.
</step>

<step name="read_previous_phase_outcome">
`INIT` already carries `previous_phase` and `previous_phase_notice` — no extra
command to run, and nothing to remember to fetch. Act on them:

- **`previous_phase_notice` is non-null → say it to the user, before planning.**
  It means the previous phase's outcome is missing, unanswered, contested, or
  unknown. Do not plan silently past it.
- **`state: "scored"`** → read `outcomes`. Every row with
  `bit-and-nobody-predicted-it` is the most informative line available to this
  plan: it is what actually bit that the last plan did not see coming. Shape the
  new plan's pre-mortem around those first.
- **`state: "unscored"`** → the record exists and nobody has answered it. This is
  **not** "the last phase found nothing". Read the record and fill in the
  verdicts, or say plainly that this plan is being made without that input.
- **`state: "unstructured"`** → the previous phase left a record, but it has no
  outcomes table, so nothing can be scored from it. This is what a hand-written
  summary looks like, and it is the common case. **Read the record** — it is
  usually full of what happened — and do not report it as "predicted nothing";
  no count was taken. `outcomes` is empty here because it is unknown, not zero.
- **`state: "absent"`** → offer `anvi-tools phase-close <prev>`, which derives the
  record from git in one command. Do not block on it; say what is missing.
- **`state: "multiple"` / `"unreadable"`** → do not choose between records and do
  not treat "cannot tell" as "nothing there". Surface it and let the user resolve.
- **`state: "none"`** → there is no previous phase. Nothing to do.

Records are read from the phase's own directory only. A summary sitting beside a
milestone's other documents is not read — those are imported from the previous
tool and their trees are frozen, so nothing live writes there. If you find one
that matters, say so rather than assuming the reader saw it.
</step>

<step name="check_existing_context">
Check for existing CONTEXT.md from /anvi:discuss-phase:
```bash
CLI_PATH="$HOME/.claude/anvi/bin/anvi-tools.cjs"
ls "$(node "$CLI_PATH" planning-root --raw)"/phases/*/CONTEXT.md 2>/dev/null
```
If exists: load as locked decisions for planner. User vision is sacrosanct.
</step>

<step name="research_phase">
**Skip if --skip-research flag is set.**

Spawn researcher with boundary scanning:
```
Agent(
  prompt = """
  Research phase {N}: {phase_description}

  <cognitive_context>
  Before researching, apply boundary scan (dharana):
  1. What are the boundaries of this phase?
  2. What systems does it interact with?
  3. What do I not know about each boundary?
  4. What transforms inputs at each boundary?

  Known invariants, lifecycles and error patterns at this phase's boundaries:
  run `node "$HOME/.claude/anvi/scripts/boundary-entries.js" {BOUNDARY_IDS}` and read
  its whole output, counts first. It states what it delivered and what it withheld;
  a withheld id is not below — read it yourself if it bears on the research.
  </cognitive_context>

  <files_to_read>
  - $PM/ROADMAP.md
  - $PM/STATE.md
  - {CONTEXT.md if exists}
  </files_to_read>
  """,
  subagent_type = "anvi-researcher",  // fallback to gsd-phase-researcher
  description = "Research: phase {N}"
)
```
</step>

<step name="plan_creation">
Spawn planner with design lens:
```
Agent(
  prompt = """
  Create PLAN.md for phase {N}: {phase_description}

  <cognitive_context>
  Apply the design lens before creating the plan:

  1. Boundary scan: What are the boundaries? Who owns each piece of data?
  2. Invariant check: What invariants must the implementation respect?
     Known project invariants: the "Invariants" section of the boundary entries (below)
  3. Lifecycle sequence: What's sync vs async? What ordering matters?
     Known project lifecycles: the "Lifecycles" section of the boundary entries
  4. Entanglement check: Is this simple or just familiar?
  5. Interface depth: Is complexity in the right place?
  6. Pre-mortem: What reasoning error is most likely for this plan?
     Known project error patterns: the "Error patterns" section of the boundary entries
  7. Existence check: What already exists? What must be understood first?
  8. UX precedent: Does this feature exist in a reference system?

  The boundary entries: run
  `node "$HOME/.claude/anvi/scripts/boundary-entries.js" {BOUNDARY_IDS}` and read its
  whole output, counts first. Withheld ids are named there and are NOT in the output.

  Jobs before files: write the plan's Placement table first (your agent file's
  <placement> section): one row per job, one verdict (extend / reuse / new), the home,
  the ledger resources it touches, and the reason. The checker confirms it against
  the code and the ledger.

  Every task must include:
  - Ownership statement: who creates, transforms, consumes each piece of data
  - Lifecycle statement: execution sequence for timing-sensitive operations
  - Pre-mortem: most likely error pattern + mitigation
  </cognitive_context>

  <files_to_read>
  - $PM/ROADMAP.md
  - $PM/STATE.md
  - {RESEARCH.md if exists}
  - {CONTEXT.md if exists}
  </files_to_read>
  """,
  subagent_type = "anvi-planner",  // fallback to gsd-planner
  description = "Plan: phase {N}"
)
```
</step>

<step name="plan_check">
**Skip if --skip-check flag is set.**

First, find the registered package this checkout holds and its design (the ledger):
```bash
node -e 'const r=require(process.env.HOME+"/.claude/anvi/hooks/structure-lock.js").registryInForce(); for (const e of r.packages||[]) console.log(e.dir+"\t"+e.design)'; echo "exit=$?"
```
Pick the row whose package is this checkout (or the same package in this worktree:
then use this worktree's path for `--package`). Call them `{PACKAGE}` and `{DESIGN}`.
The placement check (#648) is then:
```bash
node "$HOME/.claude/anvi/scripts/ownership-index.js" --package {PACKAGE} --design {DESIGN} \
  --project {STORE_PROJECT} --plan {PLAN.md path}; echo "exit=$?"
```
`{STORE_PROJECT}` is the store project's name (its settings hold the placer's floor).
Exit 0 confirmed · 1 refused · 3 not checked · 2 NOT MEASURED. The run also records the plan as
this session's plan in force (#649); execute-phase records it again in the session that edits. **No registered package
here** means the table cannot be checked against the code: say so to the user, never
report it as confirmed. Pass the command (or the reason it could not run) to the checker.

Spawn checker with cognitive dimensions:
```
Agent(
  prompt = """
  Verify this plan will achieve the phase goal.

  <cognitive_dimensions>
  In addition to standard GSD dimensions (1-7), check these cognitive dimensions:

  Known invariants, lifecycles and patterns for A–C: run
  `node "$HOME/.claude/anvi/scripts/boundary-entries.js" {BOUNDARY_IDS}` and read its
  whole output, counts first. Judge A–C against what it delivered, and say which ids
  it withheld rather than treating them as checked.

  A. Vyapti alignment — do plans respect known invariants?
  B. Krama correctness — is lifecycle ordering specified for timing-sensitive tasks?
  C. Hetvabhasa resistance — do plans mitigate known error patterns?
  D. Observation testability — are all criteria verifiable by direct observation?
  E. Ownership clarity — is data ownership unambiguous for all state?
  F. UX precedent — do features follow reference system UX or justify deviation?
  G. Placement — run `{PLACEMENT COMMAND}` and judge by its exit code (your agent
     file's dimension G); or, if it could not run: {WHY}
  </cognitive_dimensions>

  <files_to_read>
  - {PLAN.md path}
  - $PM/ROADMAP.md
  - {CONTEXT.md if exists}
  </files_to_read>
  """,
  subagent_type = "anvi-checker",  // fallback to gsd-plan-checker
  description = "Check: phase {N} plan"
)
```

**Revision loop:** Max 3 iterations. If checker finds issues:
1. Pass issues back to planner for revision
2. Re-check revised plan
3. If still failing after 3: accept with documented caveats
</step>

<step name="requirements_coverage_gate">
Same as GSD: verify all phase requirements mapped to plan tasks.
</step>

<step name="ui_design_gate">
Same as GSD: if frontend phase, check for UI-SPEC.md.
</step>

<step name="commit_plan">
```bash
CLI_PATH="$HOME/.claude/anvi/bin/anvi-tools.cjs"
node "$CLI_PATH" commit "docs(${PHASE}): create phase plan" --files "$(node "$CLI_PATH" planning-root --raw)"/phases/XX-name/
```
</step>

<step name="offer_next">
Present options:
- Execute this phase: `/anvi:execute-phase {N}`
- Plan next phase: `/anvi:plan-phase {N+1}`
- Review plan: (read the PLAN.md)
</step>

</process>

<success_criteria>
- [ ] Research completed (unless --skip-research)
- [ ] Planner received design lens context + the boundary entries for `{BOUNDARY_IDS}`
- [ ] The user was told the delivered / withheld / coverage counts (zero included)
- [ ] Plan checked with cognitive dimensions A-F (unless --skip-check)
- [ ] The Placement table was checked (`--plan` exit code told to the user), or why it could not be
- [ ] Requirements coverage verified
- [ ] Plan committed
- [ ] No Sanskrit terms in user-facing output
</success_criteria>
