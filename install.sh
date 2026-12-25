#!/usr/bin/env bash
set -euo pipefail

# Ānvīkṣikī v1.1 Installer
# Installs the full cognitive OS + workflow system into ~/.claude/anvi/
# Copies agents to ~/.claude/agents/ and skills to ~/.claude/skills/
#
# Usage:
#   ./install.sh              Interactive install (prompts before overwrite)
#   ./install.sh --sync       Silent sync from repo → live (no prompts). On a dev
#                             install it copies nothing: it relinks hooks, skills and
#                             agents added since, and registers the hooks.
#   ./install.sh --migrate [project-dir ...]
#                             One-pass upgrade of an existing clone: framework sync
#                             + stale-hook prune + per-project catalogue migration
#                             (link-catalogues --apply + grant) for each project-dir.
#                             Idempotent; no prompts (the /anvi:update skill asks).
#   ./install.sh --dev        Symlink instead of copy (live edits = repo edits)
#   ./install.sh --no-dev     Break symlink, copy files (back to standalone mode)
#   ./install.sh --check      Show version diff only, don't install
#   ./install.sh --version-list
#                             List all anvi versions (date + short description),
#                             marking the installed one and the latest available.
#   ./install.sh --version <v> [--migrate|--sync] [project-dir ...]
#                             Install/upgrade to a SPECIFIC version. Upgrade-only:
#                             refuses to go below the installed version. Latest =
#                             this clone's tree; an older tagged version is taken
#                             from `git archive <tag>` into a temp dir (your clone
#                             is never checked out or mutated).
#   ./install.sh --only=<list>
#                             Install only the given integration(s), comma-separated:
#                             claude (native agents/skills/hooks), copilot
#                             (copilot-compat/), or all. Combine freely, e.g.
#                             --only=claude,copilot. Skips the interactive picker.
#                             The shared framework (cognitive-os, workflows, CLI)
#                             always installs — every integration reads it.
#
# Exit status — the only thing an automated caller can read, so each outcome has
# its own:
#   0  installed, or a choice the user made deliberately (declining an overwrite)
#   2  refused before installing anything: a bad flag, a version that cannot be
#      installed, or a prompt with no terminal to answer it (use --sync)
#   3  refused before writing anything: this machine is a dev install linked to a
#      DIFFERENT tree, and copying from here would write through those links into it
#   *  an underlying command failed, and its status is passed through unchanged

ANVI_DIR="$HOME/.claude/anvi"
AGENTS_DIR="$HOME/.claude/agents"
SKILLS_DIR="$HOME/.claude/skills"
HOOKS_DIR="$HOME/.claude/hooks"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
VERSION=$(cat "$SCRIPT_DIR/VERSION" 2>/dev/null || echo "unknown")

# Ask a question and put the answer in ANSWER. Returns 0 if someone answered,
# 1 if nothing was there to answer.
#
# A bare `read` returns 1 at end-of-input, and under `set -euo pipefail` that
# return code ends the script. So an install with no terminal on stdin did not
# finish and report a failure — it STOPPED at the first prompt, part-way, and the
# 1 it exited with was the unanswered question rather than anything that went
# wrong. An unanswerable prompt is a fact for the caller to act on, not an error:
# ANSWER is left empty and each prompt decides what silence means for it.
ANSWER=""
ask() {
  ANSWER=""
  printf '%s' "$1"
  # Plain `read`, default IFS: a single variable is trimmed of surrounding
  # whitespace, so a typed " y " still matches ^[Yy]$ the way it always has.
  # Preserving it with IFS= would turn an answered yes into a silent no.
  read -r ANSWER && return 0
  printf '\n'                    # the prompt carried no newline of its own
  # End of input. A last line with no trailing newline still arrived, and that is
  # an answer; only an empty read means nobody was on the other end.
  [ -n "$ANSWER" ]
}

MODE="interactive"
PROJECTS=()          # positional args = project dirs to migrate (--migrate only)
TARGET_VERSION=""    # --version <v>: pin to a specific release (upgrade-only)
ONLY_ARG=""          # --only=<list>: which integration(s) to install
while [ $# -gt 0 ]; do
  case "$1" in
    --sync)         MODE="sync" ;;
    --migrate)      MODE="migrate" ;;
    --dev)          MODE="dev" ;;
    --no-dev)       MODE="no-dev" ;;
    --check)        MODE="check" ;;
    --version-list) MODE="version-list" ;;
    --version=*)    TARGET_VERSION="${1#--version=}" ;;
    --version)      shift; TARGET_VERSION="${1:-}"
                    [ -n "$TARGET_VERSION" ] || { echo "--version needs a version, e.g. --version 2.0.0" >&2; exit 2; } ;;
    --only=*)       ONLY_ARG="${1#--only=}" ;;
    --only)         shift; ONLY_ARG="${1:-}"
                    [ -n "$ONLY_ARG" ] || { echo "--only needs a value, e.g. --only=claude,copilot" >&2; exit 2; } ;;
    -*)             echo "unknown flag: $1" >&2; exit 2 ;;
    *)              PROJECTS+=("$1") ;;
  esac
  shift
done

# Which integration(s) to install. The shared framework (cognitive-os,
# workflows, templates, CLI) always installs underneath — every integration
# reads it. Default is both; --only=<list> or the interactive picker
# below narrow that.
INSTALL_CLAUDE=true
INSTALL_COPILOT=true
if [ -n "$ONLY_ARG" ]; then
  INSTALL_CLAUDE=false; INSTALL_COPILOT=false
  IFS=',' read -ra ONLY_CHOICES <<< "$ONLY_ARG"
  for choice in "${ONLY_CHOICES[@]}"; do
    case "$choice" in
      all)     INSTALL_CLAUDE=true; INSTALL_COPILOT=true ;;
      claude)  INSTALL_CLAUDE=true ;;
      copilot) INSTALL_COPILOT=true ;;
      *) echo "✗ unknown --only value: '$choice' (choices: claude, copilot, all)" >&2; exit 2 ;;
    esac
  done
fi

# --migrate prunes retired hooks; every other mode stays additive-only.
PRUNE_FLAG=""
[ "$MODE" = "migrate" ] && PRUNE_FLAG="--prune"

# Directories anvi shipped in a PAST version and no longer ships at all. This is
# the ONLY authorization to delete a directory nothing derives, and it is the
# exact analogue of the retired-hook list in scripts/register-hooks.cjs — same
# rule, same gate: a still-shipped name never appears here, and removal happens
# only under --migrate. The CONTENTS of a directory anvi still ships need no
# list: installing it replaces it, so anything no longer shipped goes with it.
RETIRED_ANVI_DIRS="gsd-compat"

# Skills and agents anvi shipped in a PAST version and no longer ships at all.
# These need a list for a different reason than the directories above. `~/.claude/
# anvi/` is anvi's own tree, so the shipped set is the manifest and a replace
# authorizes itself. `~/.claude/skills/` and `~/.claude/agents/` are SHARED —
# other tools' skills and other agents sit right beside ours, and no derivation
# says which artifact is whose — so removal there can only be authorized by
# naming the artifact. Same gate as the other two lists: a still-shipped name
# never appears here, and removal happens only under --migrate.
#
# Skills are named by DIRECTORY (`anvi-sync`), agents by FILE (`anvi-thing.md`),
# because that is the shape each is installed as.
RETIRED_SKILLS="anvi-sync"
RETIRED_AGENTS=""

# ── Version helpers (CHANGELOG is the version catalogue; git tags are the
#    installable refs for older releases) ─────────────────────────────────────
norm_ver() { echo "${1#v}"; }   # strip a leading 'v'

# All versions declared in CHANGELOG.md, newest-first, as
# "ver<TAB>date<TAB>desc<TAB>migrate", where migrate is "yes" or "no".
#
# A `**MIGRATION REQUIRED**` line directly beneath the heading is the marker. It is
# consumed here rather than falling through to `desc` — left alone it would BE the
# summary, since desc takes the first non-empty line after the heading. Absence of
# the marker is reported as "no" and rendered as blank, never as a claim that no
# migration is needed: releases predating the marker simply do not state it.
changelog_versions() {
  awk '
    /^## \[/ {
      if (ver != "") print ver "\t" date "\t" desc "\t" migrate
      match($0, /\[[^]]+\]/); ver = substr($0, RSTART+1, RLENGTH-2)
      rest = $0; sub(/^[^—]*—[[:space:]]*/, "", rest); date = rest
      desc = ""; migrate = "no"; capture = 1; next
    }
    capture == 1 {
      l = $0; gsub(/^[[:space:]]+|[[:space:]]+$/, "", l)
      if (l == "" || l ~ /^###/ || l ~ /^>/) next
      if (l ~ /^\*\*MIGRATION REQUIRED\*\*/) { migrate = "yes"; next }
      sub(/^- /, "", l); gsub(/\*\*/, "", l); gsub(/`/, "", l)
      desc = l; capture = 0
    }
    END { if (ver != "") print ver "\t" date "\t" desc "\t" migrate }
  ' "$SCRIPT_DIR/CHANGELOG.md"
}

# Is $1 a version present in the CHANGELOG?
version_known() {
  changelog_versions | cut -f1 | grep -qxF "$1"
}

# True (0) if $1 < $2 by semantic version order.
version_lt() {
  [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | head -1)" = "$1" ]
}

list_versions() {
  local installed; installed=$(cat "$ANVI_DIR/VERSION" 2>/dev/null | tr -d '[:space:]' || true)
  echo "  Installed: v${installed:-none}     Latest in this clone: v${VERSION}"
  echo ""
  printf "  %-11s %-12s %-8s %s\n" "VERSION" "RELEASED" "MIGRATE" "SUMMARY"
  printf "  %-11s %-12s %-8s %s\n" "-------" "--------" "-------" "-------"
  local ver date desc migrate tag mark mig
  while IFS=$'\t' read -r ver date desc migrate; do
    [ -n "$ver" ] || continue
    mark="  "
    [ "$ver" = "$installed" ] && mark="◀ installed"
    [ "$ver" = "$VERSION" ] && [ "$ver" != "$installed" ] && mark="◀ latest"
    # Blank, not "no": a release predating the marker does not state whether it
    # needs a migration, and printing "no" would answer a question it never asked.
    mig=""; [ "$migrate" = "yes" ] && mig="yes"
    # trim the summary so the table stays readable
    [ "${#desc}" -gt 52 ] && desc="${desc:0:49}..."
    # ASCII in the padded columns on purpose — printf pads by bytes, so a
    # multibyte glyph here would shift every row after it. Markers go last.
    printf "  v%-10s %-12s %-8s %s  %s\n" "$ver" "$date" "$mig" "$desc" "$mark"
  done < <(changelog_versions)
}

# Per-project structural migration (used by --migrate). Applies catalogue-
# centralization + the permission grant to each selected project. Both helpers
# auto-detect state and are idempotent; a refusal (split-brain, tracked settings)
# is surfaced and skipped, not fatal. No prompts — the /anvi:update skill asks.
migrate_projects() {
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo " Per-project catalogue migration"
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo ""
  if [ "${#PROJECTS[@]}" -eq 0 ]; then
    echo "  No project dirs given — framework + hooks are current; nothing per-project to migrate."
    echo "  (Pass project dirs to migrate their catalogues: ./install.sh --migrate <dir> ...)"
    echo ""
  else
    local link_sh="$SCRIPT_DIR/scripts/link-catalogues.sh"
    local grant_sh="$SCRIPT_DIR/scripts/grant-catalogue-access.sh"
    local bind_js="$SCRIPT_DIR/scripts/bind-store.js"
    local plan_sh="$SCRIPT_DIR/scripts/migrate-planning.sh"
    local proj
    for proj in "${PROJECTS[@]}"; do
      echo "▶ $proj"
      if [ ! -d "$proj" ]; then
        echo "  ✗ not a directory — skipping"
        echo ""
        continue
      fi
      bash "$link_sh"  --apply "$proj" || echo "  ⚠ link-catalogues refused for $proj (resolve by hand — see message above)"
      bash "$grant_sh" --apply "$proj" || echo "  ⚠ grant refused for $proj (resolve by hand — see message above)"
      # Bind BEFORE the documents move. Resolution now fails closed on a store
      # project whose identity cannot be verified, so a project that is linked
      # but unbound resolves to nothing — linking it without binding it would
      # hand back a project that reads as migrated and serves nothing.
      #
      # This is not the auto-binding the design forbids. What must never bind
      # automatically is a directory that merely READ a project, because that
      # lets a stranger claim one by looking at it. Here an operator has named
      # this directory on the command line, which is the confirmation. A record
      # belonging to a different repository is still refused, untouched.
      node "$bind_js"  --apply "$proj" || echo "  ⚠ bind-store refused for $proj (resolve by hand — see message above)"
      # The project-management tree, AFTER the link: it is durable because it
      # lands inside .anvi, so migrating it before .anvi points at the store
      # would move documents somewhere nothing commits. Ordering is the
      # precondition, which is why this is last and not first.
      #
      # Every unmigrated project's notice says "Migrate to
      # .anvi/project_management: anvi update". Until this call existed, that
      # instruction pointed at a command that only linked catalogues.
      bash "$plan_sh"  --apply "$proj" || echo "  ⚠ project-management migration refused for $proj (resolve by hand — see message above)"
      echo ""
    done
  fi

  # Report store durability (DETECT only — never creates a remote here; that's
  # outward-facing and belongs to the interactive /anvi:update flow). A migrated
  # project's catalogues are worthless if the store they live in is backed up
  # nowhere (knowledge that isn't committed doesn't exist), so surface the state
  # even though we don't fix it.
  local durable_sh="$SCRIPT_DIR/scripts/ensure-store-durable.sh"
  if [ -f "$durable_sh" ]; then
    echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
    echo " Store durability"
    echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
    echo ""
    bash "$durable_sh" "$HOME/.anvideck" || true
    echo ""
  fi
}

echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo " Ānvīkṣikī v${VERSION} — Installer"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo ""

# Where a directory really is, links resolved — empty when it cannot be reached.
# A dev install is recognised by where `~/.claude/anvi` LANDS, never by the text of
# the link: the same clone can be spelled many ways (a symlinked parent, /tmp vs
# /private/tmp), and a string comparison reads each of those as a different tree.
resolved_dir() { (cd "$1" 2>/dev/null && pwd -P) || true; }

# --check mode: just show version diff
if [ "$MODE" = "check" ]; then
  EXISTING_VERSION=$(cat "$ANVI_DIR/VERSION" 2>/dev/null || echo "not installed")
  echo "  Repo:      v${VERSION}"
  echo "  Installed: v${EXISTING_VERSION}"
  if [ "$VERSION" = "$EXISTING_VERSION" ]; then
    echo "  Status:    up to date"
  else
    echo "  Status:    UPDATE AVAILABLE — run ./install.sh --sync"
  fi
  # On a dev install the version always matches — the framework IS the clone — so
  # "up to date" says nothing about what a merge added. What can be stale is the
  # per-file links: a hook merged since the last --dev/--sync is not linked, and
  # nothing else on this screen would say so.
  if [ -L "$ANVI_DIR" ]; then
    echo "  Mode:      dev (${ANVI_DIR} → $(resolved_dir "$ANVI_DIR"))"
    UNLINKED=""
    for hook_file in "$SCRIPT_DIR/hooks/"*.js; do
      [ -f "$hook_file" ] || continue
      [ -e "$HOOKS_DIR/$(basename "$hook_file")" ] || UNLINKED="${UNLINKED} $(basename "$hook_file")"
    done
    if [ -n "$UNLINKED" ]; then
      echo "  Not linked:${UNLINKED} — run ./install.sh --sync"
    fi
  fi
  exit 0
fi

# --version-list: show the release catalogue (read-only)
if [ "$MODE" = "version-list" ]; then
  echo "Anvi versions:"
  echo ""
  list_versions
  echo ""
  echo "  Install a specific version:  ./install.sh --version <v> [--migrate]"
  echo "  (upgrade-only — it refuses to go below the installed version)"
  exit 0
fi

# --version <v>: pin the install to a specific release. Upgrade-only; latest =
# this clone's tree; an older tagged release is materialized via `git archive`
# into a temp dir and its OWN installer is run there — the clone is never mutated.
if [ -n "$TARGET_VERSION" ]; then
  TARGET_VERSION="$(norm_ver "$TARGET_VERSION")"
  INSTALLED_VERSION="$(cat "$ANVI_DIR/VERSION" 2>/dev/null | tr -d '[:space:]' || true)"

  if ! version_known "$TARGET_VERSION"; then
    echo "✗ Unknown version '$TARGET_VERSION'. Run ./install.sh --version-list to see the choices." >&2
    exit 2
  fi
  # Upgrade-only: never install a version below what's already installed.
  if [ -n "$INSTALLED_VERSION" ] && version_lt "$TARGET_VERSION" "$INSTALLED_VERSION"; then
    echo "✗ Refusing to downgrade: installed v${INSTALLED_VERSION} → requested v${TARGET_VERSION}." >&2
    echo "  /anvi:update only moves forward. To go back, check out that tag by hand." >&2
    exit 2
  fi

  if [ "$TARGET_VERSION" = "$VERSION" ]; then
    # The requested version IS this clone's tree — fall through to the normal
    # flow below (no checkout needed). Clear the pin so the rest proceeds as-is.
    echo "Target v${TARGET_VERSION} is this clone's current version — installing from here."
    TARGET_VERSION=""
  else
    # Resolve an installable git tag for the requested version.
    TAG=""
    for cand in "v$TARGET_VERSION" "$TARGET_VERSION"; do
      if git -C "$SCRIPT_DIR" rev-parse -q --verify "refs/tags/$cand" >/dev/null 2>&1; then TAG="$cand"; break; fi
    done
    if [ -z "$TAG" ]; then
      echo "✗ No installable git tag for v${TARGET_VERSION} in this clone." >&2
      echo "  Installable: the latest (v${VERSION}) and any tagged release:" >&2
      git -C "$SCRIPT_DIR" tag 2>/dev/null | sort -V | sed 's/^/    /' >&2
      exit 2
    fi
    echo "Materializing v${TARGET_VERSION} from tag ${TAG} (your clone is left untouched)..."
    TMP_TREE="$(mktemp -d)"
    trap 'rm -rf "$TMP_TREE"' EXIT
    git -C "$SCRIPT_DIR" archive "$TAG" | tar -x -C "$TMP_TREE"
    # Hand off to THAT version's own installer with the same mode + projects.
    # `${PROJECTS[@]+...}` keeps an empty array safe under `set -u` on bash 3.2.
    MODE_FLAG=""
    case "$MODE" in
      migrate) MODE_FLAG="--migrate" ;;
      sync)    MODE_FLAG="--sync" ;;
    esac
    set +e
    bash "$TMP_TREE/install.sh" $MODE_FLAG "${PROJECTS[@]+"${PROJECTS[@]}"}"
    rc=$?
    set -e
    exit "$rc"
  fi
fi

# --no-dev mode: break symlink, switch to copy mode
if [ "$MODE" = "no-dev" ]; then
  if [ -L "$ANVI_DIR" ]; then
    echo "Breaking dev symlink..."
    rm "$ANVI_DIR"
    # Also break skill symlinks
    for skill_dir in "$SKILLS_DIR/"anvi*/; do
      [ -L "$skill_dir" ] && rm "$skill_dir"
    done
    for agent_file in "$AGENTS_DIR/"anvi-*.md; do
      [ -L "$agent_file" ] && rm "$agent_file"
    done
    # Break hook symlinks — only ours (targets inside this repo's hooks/),
    # never a user's unrelated symlinked hooks
    for hook_file in "$HOOKS_DIR/"*.js; do
      [ -L "$hook_file" ] || continue
      case "$(readlink "$hook_file")" in
        "$SCRIPT_DIR/hooks/"*) rm "$hook_file" ;;
      esac
    done
    echo "  Symlinks removed. Running copy install..."
    MODE="sync"
  else
    echo "  Not in dev mode (no symlink found). Nothing to do."
    exit 0
  fi
fi

# ─── A dev install: ~/.claude/anvi is a link ────────────────────────────────
# The copy path below knows nothing about links, and on a dev install every target
# it writes is one: `~/.claude/anvi` points at a clone, and each installed hook,
# skill and agent points into it. Reached anyway, two things happen, and neither
# says so honestly (#455, #456):
#
#   - From the LINKED clone, the first `cp` copies the framework onto itself; macOS
#     refuses ("are identical") and `set -e` ends the run before any hook is linked
#     or registered. A hook merged since the dev install is never installed.
#   - From a DIFFERENT tree — a worktree, another clone, the temporary checkout
#     `--version` installs from — nothing refuses. Every `cp` writes THROUGH the
#     links into the linked clone's working files, and the run prints "Done." with
#     exit 0. On a dev machine that clone's hooks/ are what every session runs.
#
# So decide BEFORE anything is written, by where the link lands. The same tree is a
# dev install: there is nothing to copy, only links a merge may have added and
# registrations to refresh. A different tree is refused — repointing a machine at
# another clone is a real choice, and --dev / --no-dev are how to make it.
if [ -L "$ANVI_DIR" ] && { [ "$MODE" = "sync" ] || [ "$MODE" = "migrate" ] || [ "$MODE" = "interactive" ]; }; then
  LINKED_TO="$(resolved_dir "$ANVI_DIR")"
  if [ -z "$LINKED_TO" ] || [ "$LINKED_TO" != "$(resolved_dir "$SCRIPT_DIR")" ]; then
    echo "✗ Refusing to install: this machine is a dev install linked to a different tree."
    echo "    ${ANVI_DIR} → ${LINKED_TO:-$(readlink "$ANVI_DIR") (does not resolve)}"
    echo "    this installer: ${SCRIPT_DIR}"
    echo "  Installing from here would copy through those links into that tree's working files."
    echo "  To update the linked clone, run its own installer${LINKED_TO:+: ${LINKED_TO}/install.sh}."
    echo "  To point this machine at this tree instead, deliberately: ./install.sh --dev"
    echo "  To switch to a standalone copy: ./install.sh --no-dev"
    # 3, its own status: 2 is reserved for an unanswered prompt, and a caller must be
    # able to tell "nobody said yes" from "this would have overwritten another tree".
    exit 3
  fi

  # --migrate: the framework and hooks are already live, so skip the copy; register
  # (with prune) and migrate the projects directly.
  if [ "$MODE" = "migrate" ]; then
    echo "Dev-mode install detected — framework is already live via symlink; skipping copy."
    node "$SCRIPT_DIR/scripts/register-hooks.cjs" --prune
    echo ""
    migrate_projects
    echo "Done."
    exit 0
  fi

  # --sync: relink what a merge may have added, and register it — the dev path,
  # without re-pointing the framework link that already lands here.
  if [ "$MODE" = "sync" ]; then
    echo "Dev-mode install detected — framework is already live via symlink; relinking skills, agents and hooks."
    MODE="dev"
    DEV_RELINK=1
  else
    # Interactive over a dev install used to ask to overwrite and then die at the
    # same `cp`. There is no copy to offer here; say which command does which job.
    echo "Dev-mode install detected (${ANVI_DIR} → ${LINKED_TO})."
    echo "  To link hooks, skills and agents added since: ./install.sh --sync"
    echo "  To switch to a standalone copy:               ./install.sh --no-dev"
    exit 0
  fi
fi

# Check if already installed
if [ -d "$ANVI_DIR" ]; then
  EXISTING_VERSION=$(cat "$ANVI_DIR/VERSION" 2>/dev/null || echo "unknown")
  if [ "$MODE" = "interactive" ]; then
    echo "Existing installation found: v${EXISTING_VERSION}"
    # Silence here is not a decline. An unanswered overwrite gate installs
    # nothing, and a caller that reads 0 would carry on believing it upgraded —
    # so this exits with a status of its own, and names the flag that does the
    # same job without asking.
    if ! ask "Overwrite with v${VERSION}? [y/N] "; then
      echo "  ✗ No answer — stdin is not a terminal, so nothing was installed."
      echo "    Re-run with --sync to upgrade without prompting."
      exit 2
    fi
    if [[ ! "$ANSWER" =~ ^[Yy]$ ]]; then
      echo "Aborted."
      exit 0
    fi
  elif [ "$MODE" = "sync" ]; then
    echo "Syncing v${EXISTING_VERSION} → v${VERSION}..."
  fi
fi

# Interactive picker: which integration(s)? Skipped if --only was given, or
# in non-interactive modes (--sync/--migrate/--dev default to installing all
# three, matching prior behavior; pass --only explicitly to narrow those too).
if [ "$MODE" = "interactive" ] && [ -z "$ONLY_ARG" ]; then
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo " Which integration(s) do you want to install?"
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo ""
  echo "  1) Claude Code    — native agents/skills/hooks (~/.claude/agents, ~/.claude/skills)"
  echo "  2) Copilot compat — cognitive hooks + .github templates for VS Code Copilot Chat (copilot-compat/)"
  echo ""
  echo "  Pick any combination (e.g. '1,2' or '1 2'). Leave blank to install both."
  # `read` returns non-zero at EOF and this script runs under `set -e`, so an
  # unguarded read KILLS a non-interactive install right here — piped from curl,
  # in CI, in a Docker build, or with stdin redirected. It would die after
  # printing the prompt and before installing anything, which looks like a run
  # that happened.
  #
  # `ask` is the shared prompt helper: it leaves ANSWER empty and returns
  # non-zero when nobody is on the other end. Unlike the overwrite gate, silence
  # here is NOT misleading and so does not earn its own exit status — the prompt
  # above already promises that blank means both, so an unanswered picker
  # installs exactly what the caller would have got before this prompt existed.
  UNPICKED=0; ask "  Install: " || UNPICKED=1
  PICKS="$ANSWER"
  [ "$UNPICKED" = 1 ] && echo "  No terminal to answer — installing both."
  if [ -n "$PICKS" ]; then
    INSTALL_CLAUDE=false; INSTALL_COPILOT=false
    for pick in $(echo "$PICKS" | tr ',' ' '); do
      case "$pick" in
        1) INSTALL_CLAUDE=true ;;
        2) INSTALL_COPILOT=true ;;
        *) echo "  ⚠ ignoring unrecognized choice '$pick'" ;;
      esac
    done
    if [ "$INSTALL_CLAUDE" = false ] && [ "$INSTALL_COPILOT" = false ]; then
      echo "  No valid choice recognized — installing both."
      INSTALL_CLAUDE=true; INSTALL_COPILOT=true
    fi
  fi
  echo ""
fi

# ─── What counts as an installable skill ────────────────────────────────────
# A skill IS its SKILL.md. The directory is packaging; the manifest is the thing
# Claude Code reads, and a directory without one would deploy a command with no
# body — the same dead-pointer shape the skill→workflow check exists to catch,
# one layer further out.
#
# Both install modes call this, which is the point. They used to disagree: copy
# mode ran an unguarded `cp "$skill_dir/SKILL.md"` and, under `set -euo
# pipefail`, took the whole install down with it — AFTER the framework, the
# hooks, their settings registrations and every agent had been written. So the
# outcome was a machine carrying anvi's hooks and none of its commands: a
# half-installed state rather than a refused one. Dev mode, meanwhile, symlinked
# such a directory happily and counted it, so the two modes shipped different
# answers to the same question. That divergence is exactly what the owned-
# directory comment further down warns about, arrived at from the other side.
#
# Skipped rather than fatal, following the precedent set by the hook-import
# audit (scripts/hook-imports.cjs): a diagnosis must not abort an otherwise
# healthy install. But loudly, and NOT counted as installed — a silent skip
# would leave the summary claiming commands the user does not have, and a count
# over a quietly shrinking set is the most reassuring output an installer can
# produce.
SKILL_SKIPPED=0
skill_installable() {
  [ -f "$1/SKILL.md" ] && return 0
  echo "  ⚠ skills/$(basename "$1")/ has no SKILL.md — skipped, not installed."
  echo "    A skill is its manifest; this directory would deploy a command with no body."
  SKILL_SKIPPED=$((SKILL_SKIPPED + 1))
  return 1
}

# --dev mode: symlink repo dirs instead of copying
if [ "$MODE" = "dev" ]; then
  echo "DEV MODE: symlinking repo → live installation"
  # The link's own parent first: the skills/agents mkdir used to create it as a side effect,
  # and a Copilot-only install skips that one.
  mkdir -p "$(dirname "$ANVI_DIR")"
  [ "$INSTALL_CLAUDE" = true ] && mkdir -p "$AGENTS_DIR" "$SKILLS_DIR"

  # Remove existing anvi dir and symlink — unless this is a --sync relink, where the
  # link was just resolved to this very tree and replacing it would only rewrite
  # whichever spelling of the path the developer chose.
  if [ "${DEV_RELINK:-0}" != 1 ]; then
    rm -rf "$ANVI_DIR"
    ln -sf "$SCRIPT_DIR" "$ANVI_DIR"
  fi
  echo "  ✓ ${ANVI_DIR} → ${SCRIPT_DIR}"

  # Skills, agents and hook registration are Claude Code's, so --only decides them here
  # exactly as it does in copy mode (#642). Dev mode used to wire all three whatever was
  # selected, so `--dev --only=copilot` registered 17 hooks in a Claude Code nobody asked
  # for. The Copilot layer needs nothing extra: it lives under ${ANVI_DIR}, which is the
  # repo itself in this mode.
  if [ "$INSTALL_CLAUDE" = true ]; then
    # Symlink skills
    SKILL_COUNT=0
    for skill_dir in "$SCRIPT_DIR/skills/"anvi*/; do
      [ -d "$skill_dir" ] || continue
      skill_installable "$skill_dir" || continue
      skill_name=$(basename "$skill_dir")
      rm -rf "$SKILLS_DIR/$skill_name"
      ln -sf "$skill_dir" "$SKILLS_DIR/$skill_name"
      SKILL_COUNT=$((SKILL_COUNT + 1))
    done
    echo "  ✓ ${SKILL_COUNT} skills symlinked"

    # Symlink agents
    AGENT_COUNT=0
    for agent_file in "$SCRIPT_DIR/agents/"anvi-*.md; do
      [ -f "$agent_file" ] || continue
      ln -sf "$agent_file" "$AGENTS_DIR/$(basename "$agent_file")"
      AGENT_COUNT=$((AGENT_COUNT + 1))
    done
    echo "  ✓ ${AGENT_COUNT} agents symlinked"
  else
    echo "  – skills and agents not linked (Claude Code was not selected)"
  fi

  # Symlink hooks (live edits to hook logic)
  mkdir -p "$HOOKS_DIR"
  HOOK_COUNT=0
  for hook_file in "$SCRIPT_DIR/hooks/"*.js; do
    [ -f "$hook_file" ] || continue
    ln -sf "$hook_file" "$HOOKS_DIR/$(basename "$hook_file")"
    HOOK_COUNT=$((HOOK_COUNT + 1))
  done
  # Linked for every install, registered only for Claude Code — the copy-mode rule (#630).
  if [ "$INSTALL_CLAUDE" = true ]; then
    echo "  ✓ ${HOOK_COUNT} hooks symlinked"
    node "$SCRIPT_DIR/scripts/register-hooks.cjs"
  else
    echo "  ✓ ${HOOK_COUNT} hooks symlinked for the scripts (not registered — Claude Code was not selected)"
  fi

  echo ""
  echo "Dev mode active. Edits to ${SCRIPT_DIR} are immediately live."
  echo "Run ./install.sh --sync after pulling a change that adds a hook, skill or agent."
  echo "Run ./install.sh --no-dev to switch back to copy mode."
  exit 0
fi

# Create target directories
mkdir -p "$ANVI_DIR" "$AGENTS_DIR" "$SKILLS_DIR"

# ─── Core framework ────────────────────────────────────────────────────────

echo "Installing framework to ${ANVI_DIR}..."

# Install a directory anvi WHOLLY OWNS, by replacing it rather than copying over
# it. `~/.claude/anvi/` is anvi's own tree — nothing else installs there — so the
# shipped directory IS the manifest for its contents, and a file in the installed
# copy that anvi no longer ships is retired by definition, with no list needed to
# say so. Copying over the top leaves those files answering forever: an
# `@~/.claude/anvi/<dir>/<file>.md` reference still resolves, against a frozen
# copy that will never be updated again, and a dev-mode install (a symlink to the
# repo) tracks the removal immediately — so the two install modes diverge in what
# the user actually has, invisibly. `bin/lib` has always been installed this way;
# this is that, generalized to every directory in the tree.
#
# Deliberately NOT used for the SHARED directories — hooks, skills, agents — where
# other tools' artifacts sit beside ours and nothing derives which is which. There
# removal stays authorized by an explicit retired list.
install_owned_dir() {
  src="$1"
  name="$(basename "$src")"
  # Two guards on a `rm -rf`, both about paths this function must never touch.
  # Empty: with no target the join would reach up out of the tree. Symlink: in
  # dev mode $ANVI_DIR IS the repo, so removing "$ANVI_DIR/$name" would delete
  # the developer's own source directory. The copy path is not reached in dev
  # mode today — --no-dev breaks the link first and --migrate skips the copy —
  # but `--sync` over a dev install does arrive here, where it has always
  # stopped at cp's "are identical". Leaving that path exactly as it was is the
  # point: reclaiming is skipped, the cp still runs, and the outcome is
  # unchanged from before this function existed.
  [ -n "$ANVI_DIR" ] || return 0
  [ -L "$ANVI_DIR" ] || rm -rf "$ANVI_DIR/$name"
  cp -r "$src" "$ANVI_DIR/"
}

# Cognitive OS (base layer, lenses, translation, context rot)
install_owned_dir "$SCRIPT_DIR/cognitive-os"

# Workflows (the command bodies every skill points at)
install_owned_dir "$SCRIPT_DIR/workflows"

# Templates (debug session + future templates)
install_owned_dir "$SCRIPT_DIR/templates"

# References (if exists)
[ -d "$SCRIPT_DIR/references" ] && install_owned_dir "$SCRIPT_DIR/references"

# Copilot compatibility layer (if exists and selected — additive only).
# Reclaimed only when we are actually installing it: a run that did not select
# this integration has said nothing about it, and treating silence as "remove"
# would uninstall it from under anyone whose upgrade command omits --only.
if [ "$INSTALL_COPILOT" = true ] && [ -d "$SCRIPT_DIR/copilot-compat" ]; then
  install_owned_dir "$SCRIPT_DIR/copilot-compat"
  echo "  ✓ Copilot compat installed"
fi

# CLI tool + vendored planning lib (see bin/lib/VENDORED.md)
mkdir -p "$ANVI_DIR/bin"
cp "$SCRIPT_DIR/bin/anvi-tools.cjs" "$ANVI_DIR/bin/"
chmod +x "$ANVI_DIR/bin/anvi-tools.cjs"
[ -L "$ANVI_DIR" ] || rm -rf "$ANVI_DIR/bin/lib"
cp -r "$SCRIPT_DIR/bin/lib" "$ANVI_DIR/bin/"

# Scripts (.sh helpers + .js tools like currency-report.js). Owned the same way,
# reclaimed the same way — it is populated by two globs rather than one directory
# copy, so the replace is spelled out here instead of going through the helper.
[ -d "$SCRIPT_DIR/scripts" ] && {
  [ -L "$ANVI_DIR" ] || rm -rf "$ANVI_DIR/scripts"
  mkdir -p "$ANVI_DIR/scripts"
  cp "$SCRIPT_DIR/scripts/"*.sh "$ANVI_DIR/scripts/" 2>/dev/null || true
  cp "$SCRIPT_DIR/scripts/"*.js "$ANVI_DIR/scripts/" 2>/dev/null || true
  # The registrar too (#836): the session-start banner loads it to compare this list with what the
  # machine registers. The .js glob above predates any .cjs here, so it was never shipped.
  cp "$SCRIPT_DIR/scripts/"*.cjs "$ANVI_DIR/scripts/" 2>/dev/null || true
  chmod +x "$ANVI_DIR/scripts/"*.sh 2>/dev/null || true
}

# Directories anvi no longer ships at all. Nothing derives these — the tree above
# cannot reclaim what it never copies — so they need the explicit retired list,
# and they follow the retired-hook rule exactly: removal only under --migrate,
# and never a name the install above just wrote. That last clause is the guard
# against a maintainer listing a live directory: it would otherwise be installed
# and deleted on every run.
if [ -n "$PRUNE_FLAG" ] && [ -n "$ANVI_DIR" ] && [ ! -L "$ANVI_DIR" ]; then
  for retired in $RETIRED_ANVI_DIRS; do
    [ -d "$SCRIPT_DIR/$retired" ] && continue   # still shipped → never removed
    [ -d "$ANVI_DIR/$retired" ] || continue
    rm -rf "$ANVI_DIR/$retired"
    echo "  ✓ Removed retired directory: ${retired}/"
  done
fi

# Hooks (enforcement chain — see ENFORCE.md). The FILES are copied on every install;
# REGISTERING them in Claude Code's settings.json is the Claude-specific step.
#
# The two used to share the Claude flag, but half the installed scripts load their
# shared modules (currency.js, anvi-paths.js, …) from this folder, so a Copilot-only
# install shipped 12 scripts that crashed on first run (#629). An unregistered hook
# file does nothing — Claude Code runs only what settings.json lists — so copying
# them for every integration changes no behaviour except that the scripts now load.
if [ -d "$SCRIPT_DIR/hooks" ]; then
  mkdir -p "$HOOKS_DIR"
  HOOK_COUNT=0
  for hook_file in "$SCRIPT_DIR/hooks/"*.js; do
    [ -f "$hook_file" ] || continue
    cp "$hook_file" "$HOOKS_DIR/"
    HOOK_COUNT=$((HOOK_COUNT + 1))
  done
  if [ "$INSTALL_CLAUDE" = true ]; then
    echo "  ✓ ${HOOK_COUNT} hooks installed to ${HOOKS_DIR}"
    # Register them in settings.json (idempotent; preserves existing hooks).
    # --migrate also prunes registrations + orphan files for retired anvi hooks.
    node "$SCRIPT_DIR/scripts/register-hooks.cjs" $PRUNE_FLAG
  else
    echo "  ✓ ${HOOK_COUNT} hook modules copied to ${HOOKS_DIR} for the scripts (not registered — Claude Code was not selected)"
    # The files are copied for every install, so retired ones must be deleted for every
    # install too (#631) — only the settings half of the prune is Claude's.
    if [ -n "$PRUNE_FLAG" ]; then
      node "$SCRIPT_DIR/scripts/register-hooks.cjs" --prune --files-only
    fi
  fi
fi

# Metadata
cp "$SCRIPT_DIR/VERSION" "$ANVI_DIR/"
cp "$SCRIPT_DIR/CHANGELOG.md" "$ANVI_DIR/"
cp "$SCRIPT_DIR/README.md" "$ANVI_DIR/"

FRAMEWORK_COUNT=$(find "$ANVI_DIR" -type f | wc -l | tr -d ' ')
echo "  ✓ ${FRAMEWORK_COUNT} framework files installed"

# ─── Agents ─────────────────────────────────────────────────────────────────
# Claude Code subagents — only relevant to the Claude Code integration.

AGENT_COUNT=0
if [ "$INSTALL_CLAUDE" = true ]; then
  echo "Installing agents to ${AGENTS_DIR}..."
  for agent_file in "$SCRIPT_DIR/agents/"anvi-*.md; do
    [ -f "$agent_file" ] || continue
    cp "$agent_file" "$AGENTS_DIR/"
    AGENT_COUNT=$((AGENT_COUNT + 1))
  done
  echo "  ✓ ${AGENT_COUNT} agents installed"
fi

# ─── Skills ─────────────────────────────────────────────────────────────────
# Claude Code slash commands — only relevant to the Claude Code integration.

SKILL_COUNT=0
if [ "$INSTALL_CLAUDE" = true ]; then
  echo "Installing skills to ${SKILLS_DIR}..."
  for skill_dir in "$SCRIPT_DIR/skills/"anvi*/; do
    [ -d "$skill_dir" ] || continue
    skill_installable "$skill_dir" || continue
    skill_name=$(basename "$skill_dir")
    mkdir -p "$SKILLS_DIR/$skill_name"
    cp "$skill_dir/SKILL.md" "$SKILLS_DIR/$skill_name/"
    SKILL_COUNT=$((SKILL_COUNT + 1))
  done
  echo "  ✓ ${SKILL_COUNT} skills installed"
fi

# ─── Retired skills and agents ──────────────────────────────────────────────
# The shared-directory half of the retirement contract. Both loops run AFTER the
# installs above, so "still shipped" is not merely read from the repo — the
# artifact the guard protects has just been written, and removing it would undo
# work from this same run. Only under --migrate, matching the retired-hook and
# retired-directory rules exactly.
#
# Dev mode never reaches here: it exits before the copy path, so a skill retired
# while a developer is symlinked leaves a dangling link until they reinstall
# without --dev. Named in ENFORCE.md rather than silently handled, because the
# whole lesson of this contract is that an absent mechanism announces nothing.
if [ -n "$PRUNE_FLAG" ] && [ "$INSTALL_CLAUDE" = true ]; then
  for retired in $RETIRED_SKILLS; do
    [ -d "$SCRIPT_DIR/skills/$retired" ] && continue   # still shipped → never removed
    [ -d "$SKILLS_DIR/$retired" ] || [ -L "$SKILLS_DIR/$retired" ] || continue
    rm -rf "$SKILLS_DIR/$retired"
    echo "  ✓ Removed retired skill: ${retired}"
  done
  for retired in $RETIRED_AGENTS; do
    [ -f "$SCRIPT_DIR/agents/$retired" ] && continue   # still shipped → never removed
    [ -e "$AGENTS_DIR/$retired" ] || [ -L "$AGENTS_DIR/$retired" ] || continue
    rm -f "$AGENTS_DIR/$retired"
    echo "  ✓ Removed retired agent: ${retired}"
  done
fi

# ─── Summary ────────────────────────────────────────────────────────────────

echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo " ✓ Ānvīkṣikī v${VERSION} installed"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo ""
echo "  Framework:  ${ANVI_DIR}"
echo "  CLI:        ${ANVI_DIR}/bin/anvi-tools.cjs"
if [ "$INSTALL_CLAUDE" = true ]; then
  echo "  Agents:     ${AGENT_COUNT} in ${AGENTS_DIR}"
  echo "  Skills:     ${SKILL_COUNT} in ${SKILLS_DIR}"
  # Named in the summary as well as inline, because the summary is the part people
  # read. Only when non-zero: the inline warning above already fires unconditionally,
  # so silence here is backed by a louder silence there rather than standing alone.
  #
  # Spelled as if/then rather than a `&&` list. Under `set -e` a trailing `&&` list
  # whose test fails is exempt only because the failing command is not the last in the
  # list — true here, and true until someone appends to the line. An if/then does not
  # depend on that rule holding.
  if [ "$SKILL_SKIPPED" -gt 0 ]; then
    if [ "$SKILL_SKIPPED" -eq 1 ]; then SKIPPED_NOUN="directory"; else SKIPPED_NOUN="directories"; fi
    echo "  Skipped:    ${SKILL_SKIPPED} skill ${SKIPPED_NOUN} with no SKILL.md — see above"
  fi
fi
[ "$INSTALL_COPILOT" = true ] && echo "  Copilot compat: ${ANVI_DIR}/copilot-compat/ (templates: copy copilot-compat/templates/.github/ into a project)"
echo ""
if [ "$INSTALL_CLAUDE" = true ]; then
  echo "Available commands:"
  echo "  /anvi:help              Show all commands"
  echo "  /anvi:new-project       Start a new project"
  echo "  /anvi:debug             Debug with cognitive OS"
  echo "  /anvi:init              Initialize project catalogues"
  echo ""
fi

# ─── Migrate: per-project structural migration ──────────────────────────────
# --migrate is a one-pass upgrade. The framework + prune are done above; now
# apply catalogue-centralization + the permission grant to each selected project.
# Both helper scripts auto-detect state and are idempotent, so this is safe to
# re-run (a fully-migrated project reports "nothing to do"). No prompts here —
# the /anvi:update skill collects the project list and answers the questions.

if [ "$MODE" = "migrate" ]; then
  migrate_projects
  echo "Done."
  exit 0
fi

# ─── Optional: Project catalogues ───────────────────────────────────────────
# Interactive install only — a silent --sync must not prompt for this.

if [ "$MODE" = "interactive" ]; then
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo " Optional: Initialize project catalogues"
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo ""
  # Three outcomes, not two: created, declined, and never asked. Reporting the
  # last two together would say "skipped" twice for the same prompt.
  UNASKED=0; ask "Create .anvi/ catalogues in current directory? [y/N] " || UNASKED=1
  if [[ "$ANSWER" =~ ^[Yy]$ ]]; then
    PROJ_DIR=".anvi"
    mkdir -p "$PROJ_DIR"
    PROJ_NAME=$(basename "$(pwd)")

    for template in hetvabhasa-template.md vyapti-template.md krama-template.md; do
      target="${template%-template.md}.md"
      if [ -f "$ANVI_DIR/references/$template" ]; then
        sed "s/\[Project Name\]/${PROJ_NAME}/g" "$ANVI_DIR/references/$template" > "$PROJ_DIR/$target"
      fi
    done

    echo "  ✓ Project catalogues created in ${PROJ_DIR}/"
  elif [ "$UNASKED" = 1 ]; then
    echo "  Skipped — no terminal to answer. Run /anvi:init in any project to create them."
  else
    echo "  Skipped. Run /anvi:init in any project to create them."
  fi
fi

echo ""

# ─── Optional: Memory backup (opt-in) ───────────────────────────────────────
# Machine-global consent for mirroring auto-memory to the remote. OFF unless the
# user explicitly says yes — memory can hold personal notes, so pushing it off
# the machine is a choice, not a default. Interactive mode only; --sync/--dev
# preserve whatever the user already chose.

if [ "$MODE" = "interactive" ]; then
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo " Optional: Back up your project memory"
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo ""
  echo "  Claude keeps per-project 'memory' notes in ~/.claude/projects/<project>/."
  echo "  That folder has no backup — a disk loss loses all of it."
  echo ""
  echo "  If you enable this, the checkpoint hook will mirror each project's memory"
  echo "  into your centralized store (~/.anvideck) at session end, so it's committed"
  echo "  and pushed to your anvi_artifacts repo — the same place your catalogues go."
  echo ""
  echo "  Consider what this means: your memory notes leave this machine and land in"
  echo "  that git remote. Only enable it if that's where you want them. It's one"
  echo "  direction (live → backup); the backup is never read back. You can change"
  echo "  this any time by editing ~/.claude/anvi-config.json (\"memorySync\": true|false)."
  echo ""
  CURRENT_MEMSYNC=$(node -e 'try{process.stdout.write(String(JSON.parse(require("fs").readFileSync(process.env.HOME+"/.claude/anvi-config.json","utf8")).memorySync===true))}catch{process.stdout.write("false")}' 2>/dev/null || echo false)
  if ask "  Back up project memory to your anvi_artifacts remote? [y/N] (currently: ${CURRENT_MEMSYNC}) "; then
    if [[ "$ANSWER" =~ ^[Yy]$ ]]; then MEMSYNC=true; else MEMSYNC=false; fi
    CFG="$HOME/.claude/anvi-config.json" MEMSYNC="$MEMSYNC" node -e '
      const fs=require("fs"), f=process.env.CFG;
      let o={}; try{const r=fs.readFileSync(f,"utf8").trim(); if(r) o=JSON.parse(r);}catch{}
      if(typeof o!=="object"||o===null||Array.isArray(o)) o={};
      o.memorySync = process.env.MEMSYNC==="true";
      fs.writeFileSync(f, JSON.stringify(o,null,2)+"\n");
    '
    if [ "$MEMSYNC" = true ]; then
      echo "  ✓ Memory backup ON — each project mirrors to ~/.anvideck as its next session ends."
    else
      echo "  Memory backup OFF. Enable later in ~/.claude/anvi-config.json."
    fi
  else
    # Nobody answered, so nothing is written. Defaulting to false here would
    # turn an existing "yes" off without anyone having said so — a consent
    # question is the last place to answer on the user's behalf.
    echo "  Skipped — no terminal to answer. Memory backup unchanged (currently: ${CURRENT_MEMSYNC})."
  fi
  echo ""
fi

# ─── Optional: GSD coexistence ──────────────────────────────────────────────

if [ -d "$HOME/.claude/get-shit-done" ]; then
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo " GSD detected — coexistence mode"
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo ""
  echo "  GSD and Anvi can coexist. /gsd: commands still work alongside /anvi: ones."
  echo "  They no longer share a planning directory: GSD writes .planning/,"
  echo "  Anvi writes .anvi/project_management/. To move a project's planning tree:"
  echo "    ./install.sh --migrate <project-dir>"
  echo "  Anvi is standalone — its CLI uses a vendored planning lib (bin/lib/)."
  echo ""
  echo "  To switch over: replace /gsd: with /anvi: in your workflow."
  echo ""
fi

echo "Done."
# State the status instead of inheriting whatever the last line happened to leave.
# A trailing `[ -d x ] && cp …` whose test is false returns 1, and a complete
# install would report a failure for a directory that was merely absent.
exit 0
