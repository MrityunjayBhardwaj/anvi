#!/usr/bin/env node
// Test: the edit-time structure guard refuses a NEW eroding import that starts in the edited
// file, allows everything else, and never blocks on its own ignorance (issue #443).
//
// HERMETIC. Every spawned run gets its own HOME, so the machine's real registry, cache and
// notices cannot colour a result, and nothing here writes into them. The package's imports
// are extracted by a line scanner named in the registry entry — the same contract the
// TypeScript extractor meets, which is observed separately against a real package.
//
// BOTH DIRECTIONS. A guard that refuses what it must is half a witness; one stuck ON refuses
// that too, and is the failure that gets a guard uninstalled. So each refusal is paired with
// a release, and every release that could be silence-for-the-wrong-reason is paired with the
// in-process decision that says how much was examined.

'use strict';
require('./meter-sandbox');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

let pass = 0, fail = 0;
const ok = (cond, msg) => cond ? (pass++, console.log(`  ✓ ${msg}`)) : (fail++, console.log(`  ✗ ${msg}`));

const HOOKS = path.join(__dirname, '..', 'hooks');
const HOOK = path.join(HOOKS, 'structure-guard-hook.js');
const H = require(HOOK);
const R = require(path.join(HOOKS, 'structure-rules.js'));
const S = require(path.join(HOOKS, 'structure-graph.js'));

const DIR = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'anvi-structure-hook-')));
const HOME = path.join(DIR, 'home');
const PKG = path.join(DIR, 'pkg');
const STATE = path.join(HOME, '.claude', 'structure-guard-cache');
fs.mkdirSync(path.join(HOME, '.claude'), { recursive: true });

const put = (rel, text) => { const f = path.join(PKG, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
put('src/low/a.ts', "export const a = 1;\n");
put('src/low/b.ts', "import { a } from './a';\nexport const b = a;\n");
put('src/mid/m.ts', "import { b } from '../low/b';\nexport const m = b;\n");
put('src/mid/n.ts', "export const n = 1;\n");
put('src/mid/old.ts', "import { up } from '../top/t';\nexport const old = up;\n");   // a grandfathered violation
put('src/top/t.ts', "export const up = 1;\n");
put('src/low/a.test.ts', "export const t = 1;\n");

const EXTRACTOR = path.join(DIR, 'line-extractor.js');
fs.writeFileSync(EXTRACTOR, `
const fs = require('fs'), path = require('path');
module.exports = { create: (pkgDir, entry) => entry.broken === 'unmeasured' ? { notMeasured: 'fixture extractor declines' } : ({
  id: 'lines@1', configFiles: [],
  edges(rel, content) {
    if (entry.broken === 'throw') throw new Error('fixture extractor exploded');
    const found = new Map(); let unresolved = 0;
    for (const m of content.matchAll(/^(import|export)\\b[^'"]*?(?:from\\s+)?['"](\\.[^'"]+)['"]/gm)) {
      const base = path.posix.join(path.posix.dirname(rel), m[2]);
      const t = [base + '.ts', base + '/index.ts'].find(x => fs.existsSync(path.join(pkgDir, x)));
      if (!t) { unresolved++; continue; }
      found.set(t, m[1] === 'export' && (found.get(t) !== false));
    }
    // Top-level definitions (#794), by line: \`function x(\` and \`const x = (\` at column 0.
    // A registry entry with \`noDefines\` reads none, as a named extractor that does not read them.
    const defines = [...new Set([...content.matchAll(/^(?:export\\s+)?(?:function\\s+(\\w+)\\s*\\(|const\\s+(\\w+)\\s*=\\s*\\()/gm)].map(m => m[1] || m[2]))].sort();
    return { edges: [...found], unresolved, ...(entry.noDefines ? {} : { defines }) };
  },
}) };
`);
const DESIGN = path.join(DIR, 'design.json');
// A component graph (#554): top may import mid and low, mid may import low, low imports nothing.
fs.writeFileSync(DESIGN, JSON.stringify({ root: 'src', excludes: ['.test.'],
  components: { low: { dirs: ['low'] }, mid: { dirs: ['mid'] }, top: { dirs: ['top'] } },
  allowed: [['mid', 'low'], ['top', 'mid'], ['top', 'low']] }));
const BASELINE = path.join(DIR, 'baseline.json');
fs.writeFileSync(BASELINE, JSON.stringify({ rules: { divergence: ['src/mid/old.ts -> src/top/t.ts'], cycle: [] } }));

const REGISTRY = path.join(HOME, '.claude', 'structure-guard.json');
const register = extra => fs.writeFileSync(REGISTRY, JSON.stringify({ packages: [{
  dir: PKG, design: DESIGN, baseline: BASELINE, extractor: EXTRACTOR, cache: path.join(DIR, 'cache.json'), ...extra }] }));

const readFile = f => fs.readFileSync(f, 'utf8');
const decide = (payload, registry) => H.evaluate(payload, { registry, readFile, rules: R, graph: S, stateDir: STATE });
const registryNow = () => JSON.parse(fs.readFileSync(REGISTRY, 'utf8'));

function hook(payload, home = HOME) {
  const r = spawnSync('node', [HOOK], { input: typeof payload === 'string' ? payload : JSON.stringify(payload),
    encoding: 'utf8', timeout: 20000, env: { ...process.env, HOME: home } });
  let out = {};
  try { out = JSON.parse(r.stdout || '{}'); } catch { out = {}; }
  const hs = out.hookSpecificOutput || {};
  return { exit: r.status, denied: hs.permissionDecision === 'deny', reason: hs.permissionDecisionReason || '',
           context: hs.additionalContext || '', stdout: r.stdout || '' };
}
const edit = (rel, from, to, session = 'sess-1') => ({ session_id: session, cwd: PKG, tool_name: 'Edit',
  tool_input: { file_path: path.join(PKG, rel), old_string: from, new_string: to, replace_all: false } });
const write = (rel, content, session = 'sess-1') => ({ session_id: session, cwd: PKG, tool_name: 'Write',
  tool_input: { file_path: path.join(PKG, rel), content } });

console.log('\nTHE PROPOSED FILE — rebuilt exactly as the tool would leave it:');
{
  const f = path.join(PKG, 'src/low/a.ts');
  ok(H.proposedContent('Write', { file_path: f, content: 'X' }, readFile) === 'X', 'a Write proposes its content');
  ok(H.proposedContent('Edit', { file_path: f, old_string: '= 1', new_string: '= 2' }, readFile) === 'export const a = 2;\n',
     'an Edit proposes the file with its one match replaced');
  ok(H.proposedContent('Edit', { file_path: f, old_string: 'absent', new_string: 'x' }, readFile) === null,
     'an Edit whose old_string is absent proposes nothing to judge');
  put('src/low/twice.ts', 'k k\n');
  const tw = path.join(PKG, 'src/low/twice.ts');
  ok(H.proposedContent('Edit', { file_path: tw, old_string: 'k', new_string: 'j' }, readFile) === null,
     'an Edit whose old_string matches twice proposes nothing — the tool refuses that itself');
  ok(H.proposedContent('Edit', { file_path: tw, old_string: 'k', new_string: 'j', replace_all: true }, readFile) === 'j j\n',
     'with replace_all, every match is replaced');
  ok(H.proposedContent('Edit', { file_path: f, old_string: '1', new_string: "'$&'" }, readFile) === "export const a = '$&';\n",
     'a replacement containing $& is taken literally, as the tool writes it');
  fs.unlinkSync(tw);
  // With replace_all, so the uniqueness check cannot be what answers: an empty needle "matches"
  // between every character, and splitting on it would interleave new_string through the file.
  ok(H.proposedContent('Edit', { file_path: f, old_string: '', new_string: 'x', replace_all: true }, readFile) === null,
     'an empty old_string proposes nothing, even with replace_all');
  // Carries an Edit's fields, so only the tool name can be what refuses it.
  ok(H.proposedContent('NotebookEdit', { file_path: f, old_string: '= 1', new_string: '= 2' }, readFile) === null,
     'a tool it does not model proposes nothing, even with an Edit\'s fields');
}

console.log('\nWHICH PACKAGE — the deepest registered directory, through symlinks:');
{
  const reg = { packages: [{ dir: DIR }, { dir: PKG }] };
  const hit = H.packageFor(path.join(PKG, 'src/low/a.ts'), reg);
  ok(hit && hit.dir === PKG && hit.rel === 'src/low/a.ts', 'the deepest registered directory owns the file, with a package-relative path');
  ok(H.packageFor(path.join(PKG, 'src/low/not-yet.ts'), reg).rel === 'src/low/not-yet.ts', 'a file that does not exist yet still has an owner');
  const link = path.join(DIR, 'link-to-pkg');
  fs.symlinkSync(PKG, link);
  ok((H.packageFor(path.join(link, 'src/low/a.ts'), { packages: [{ dir: PKG }] }) || {}).rel === 'src/low/a.ts',
     'a path reached through a symlink belongs to the package it resolves into');
  // A new file cannot be resolved itself; only its nearest existing parent can.
  ok((H.packageFor(path.join(link, 'src/low/brand-new/x.ts'), { packages: [{ dir: PKG }] }) || {}).rel === 'src/low/brand-new/x.ts',
     'so does a file that does not yet exist, reached through a symlink');
  ok(H.packageFor(path.join(os.tmpdir(), 'elsewhere.ts'), { packages: [{ dir: PKG }] }) === null, 'a file outside every registered package has no owner');
}

console.log('\nNO REGISTRY — nothing is guarded, and nothing is loaded:');
{
  const r = hook(edit('src/low/a.ts', "export const a = 1;\n", "import { m } from '../mid/m';\nexport const a = m;\n"));
  ok(r.exit === 0 && r.stdout === '', 'with no registry file, even an upward import passes in silence');
}

register();

console.log('\nREFUSED — a new violation that starts in the edited file:');
{
  const up = edit('src/low/a.ts', "export const a = 1;\n", "import { m } from '../mid/m';\nexport const a = m;\n");
  const r = hook(up);
  ok(r.exit === 2 && r.denied, `an upward import is REFUSED — exit 2 and a deny payload (got exit ${r.exit})`);
  ok(/divergence: src\/low\/a\.ts -> src\/mid\/m\.ts/.test(r.reason), 'the refusal names the edge and the rule');
  ok(/Remedies:/.test(r.reason), 'and carries the remedy');
  // Refusals are counted per design version, and the transcript is the only record one leaves (#536).
  ok(r.reason.includes(`(judged under design ${R.designId(JSON.parse(fs.readFileSync(DESIGN, 'utf8')))}, against its baseline over `),
     'and names the design it was judged under, by id');
  // The whole command, flag by flag, from the registry entry — so a remedy that names the script
  // but not the files it needs, or names the wrong one, reddens here.
  ok(!/in a worktree/.test(r.reason), 'a refusal in the registered checkout says nothing about worktrees');
  ok(r.reason.includes(`structure-guard.js --package '${PKG}' --design '${DESIGN}' --extractor '${EXTRACTOR}' ` +
                       `--baseline '${BASELINE}' --write-baseline '${BASELINE}' --allow-growth`),
     'including the exact command that grandfathers a deliberate edge, built from the registry entry');
  ok(/measured from the repository's default branch, not the working tree, so running this before the import has merged there records nothing/.test(r.reason) &&
     /user's decision/.test(r.reason),
     'and says the import must merge first, by the user\'s decision — the baseline is measured from the default branch (#562)');
  // Both remedies for a divergence (#554): the code's, naming where low may reach, and the design's.
  ok(/either change the code: low may import no other component, so move the code into a component that may depend on mid;/.test(r.reason),
     'the code remedy names what the source component may import (here, nothing)');
  // mid → low is declared, so declaring low → mid would close a cycle: the design remedy must not
  // offer a design the guard would then refuse whole (found by following it literally).
  ok(/declaring low -> mid would close a cycle with the edges already declared \(low -> mid, mid -> low\)/.test(r.reason) &&
     /invert one direction through a port or registry/.test(r.reason) && !r.reason.includes('add ["low", "mid"]'),
     'where declaring the edge would close a cycle, the design remedy says so and offers the cycle\'s three answers instead');

  // A path with a space and an apostrophe must still be ONE shell word, and a package with no
  // registered extractor must not print an empty --extractor.
  const odd = H.refusalText('p', 'src/x.ts', [{ rule: 'divergence', key: 'k', pair: 'a -> b', detail: 'd' }], { modules: 1, edges: 1 },
    "/tmp/it's a pkg", { design: '/d.json', baseline: '/b.json' }, { components: { a: {}, b: {}, c: {} }, allowed: [['a', 'c']] });
  ok(/a may import c, so reach b/.test(odd), 'the code remedy lists the components the source may import');
  // THE ONE-IMPORT EXCEPTION IS LAST, AND SAYS WHAT IT IS (#558).
  const at = (text, re) => text.search(re);
  ok(at(r.reason, /either change the code/) < at(r.reason, /or revise the design/) &&
     at(r.reason, /or revise the design/) < at(r.reason, /ONE-IMPORT EXCEPTION/) &&
     at(r.reason, /ONE-IMPORT EXCEPTION/) < at(r.reason, /--allow-growth/),
     'a divergence refusal lists change the code, then revise the design, then the one-import exception and its command');
  ok(/narrower than revising the design/.test(r.reason) && /keeps exactly this import, not the whole arrow/.test(r.reason),
     'and words the exception as narrower than declaring the arrow');
  ok(!/If the edge is deliberate/.test(r.reason), 'the old catch-all "if the edge is deliberate" wording is gone');
  const cyc = H.refusalText('p', 'src/x.ts', [{ rule: 'cycle', key: 'src/x.ts -> src/y.ts', detail: 'part of a cycle' }], { modules: 2, edges: 2 },
    '/pkg', { design: '/d.json', baseline: '/b.json' }, { components: { a: {} }, allowed: [] });
  ok(/If the cycle is deliberate, the only way to keep it is a ONE-IMPORT EXCEPTION/.test(cyc) && !/narrower than revising/.test(cyc) &&
     /--allow-growth/.test(cyc), 'a cycle-only refusal offers the exception as the only way to keep a deliberate cycle');
  // A LEDGER FINDING IS NOT A CYCLE (#818): the exception's wording follows the rules present.
  const OWN = { rule: 'owner', key: 'src/a/x.ts -> lib', pair: 'a -> b', package: 'lib', owner: 'b', row: 'lib', detail: 'b owns lib' };
  const DOOR = { rule: 'door', key: 'src/a/x.ts -> door b#d: f', row: 'b#d', owner: 'b', symbol: 'f', detail: 'b owns the door' };
  const ENT = { rule: 'entrance', key: 'src/a/x.ts -> src/b/deep.ts', pair: 'a -> b', component: 'b', entrance: ['src/b/index.ts'], detail: 'past the entrance' };
  const REF = (fresh) => H.refusalText('p', 'src/a/x.ts', fresh, { modules: 2, edges: 2 }, '/pkg', { design: '/d.json', baseline: '/b.json' },
    { components: { a: { dirs: ['a'] }, b: { dirs: ['b'] } }, allowed: [] });
  const own = REF([OWN]);
  ok(!/cycle/i.test(own) && /Last, narrower than revising the ledger: a ONE-IMPORT EXCEPTION\. It keeps exactly this import, not the whole row/.test(own) &&
     /--allow-growth/.test(own), 'an owner-only refusal says nothing of a cycle, and words the exception against the ledger row');
  const door = REF([DOOR]);
  ok(!/cycle/i.test(door) && /a ONE-REACH EXCEPTION\. It keeps exactly this reach/.test(door) && /before the reach has merged/.test(door),
     'a door-only refusal names a reach, not an import, and no cycle');
  const ent = REF([ENT]);
  ok(!/cycle/i.test(ent) && /narrower than revising the design: a ONE-IMPORT EXCEPTION\. It keeps exactly this import, not the whole entrance/.test(ent),
     'an entrance-only refusal words the exception against the design\'s entrance');
  const mixed = REF([{ rule: 'divergence', key: 'src/a/x.ts -> src/b/y.ts', pair: 'a -> b', detail: 'd' }, OWN]);
  ok(/narrower than revising the design: a ONE-IMPORT EXCEPTION\. It keeps exactly this import, not the whole arrow/.test(mixed) &&
     /For the owner finding: narrower than revising the ledger/.test(mixed) && !/cycle is deliberate/.test(mixed),
     'a divergence with an owner finding says both, the divergence first, and no cycle');
  const entOwn = REF([ENT, OWN]);
  ok(/narrower than revising the ledger or the design: a ONE-IMPORT EXCEPTION\. It keeps exactly this import, not the whole row or entrance/.test(entOwn) &&
     /while the ledger or the design still says no/.test(entOwn), 'an entrance beside an owner finding names both the ledger and the design');
  const divCyc = REF([{ rule: 'divergence', key: 'src/a/x.ts -> src/b/y.ts', pair: 'a -> b', detail: 'd' }, { rule: 'cycle', key: 'src/a/x.ts -> src/b/y.ts', detail: 'part of a cycle' }]);
  ok(/not the whole arrow/.test(divCyc) && !/If the cycle is deliberate/.test(divCyc),
     'a divergence that is also on a cycle reads as before: the arrow sentence alone, the exception keeping that one import either way');
  const cycOwn = REF([{ rule: 'cycle', key: 'src/a/x.ts -> src/a/y.ts', detail: 'part of a cycle' }, OWN]);
  ok(/If the cycle is deliberate/.test(cycOwn) && /For the owner finding: narrower than revising the ledger/.test(cycOwn),
     'a real cycle beside an owner finding keeps its cycle sentence and adds the ledger one');
  // The --package word alone: the extractor case below owns what sits between the other flags.
  ok(odd.includes("--package '/tmp/it'\\''s a pkg' "),
     'the command quotes a path with a space and an apostrophe as one shell word');
  ok(!/--extractor/.test(odd), 'and names --extractor only when the package registers one');

  // What the removed implied rule refused (#542): m reaches a through b, and imports a directly
  // because it USES a. Real use, so it passes — and the refusal text no longer offers that remedy.
  const direct = edit('src/mid/m.ts', "import { b } from '../low/b';\n", "import { b } from '../low/b';\nimport { a } from '../low/a';\n");
  const di = hook(direct);
  const dd = decide(direct, registryNow());
  ok(di.exit === 0 && !di.denied && dd.decision === 'allow' && /nothing new/.test(dd.why),
     `a direct import of something also reachable through another module is ALLOWED (${dd.decision}: ${dd.why})`);
  ok(!/implied/.test(r.reason), 'and no refusal names an implied rule or its remedy');

  const w = hook(write('src/low/fresh.ts', "import { up } from '../top/t';\nexport const f = up;\n"));
  ok(w.exit === 2 && /src\/low\/fresh\.ts -> src\/top\/t\.ts/.test(w.reason), 'a Write creating a new file with an upward import is REFUSED');
}

console.log('\nALLOWED — each release paired with what was examined:');
{
  const down = edit('src/mid/n.ts', "export const n = 1;\n", "import { a } from '../low/a';\nexport const n = a;\n");
  const r = hook(down);
  const d = decide(down, registryNow());
  ok(r.exit === 0 && r.stdout === '', 'an import along a declared edge passes in silence' + (r.stdout ? ' GOT ' + r.stdout : ''));
  ok(d.decision === 'allow' && d.examined.modules === 6, `and the silence is a judgement over the package (${d.examined && d.examined.modules} modules examined)`);

  const note = edit('src/mid/old.ts', "export const old = up;\n", "// still grandfathered\nexport const old = up;\n");
  const g = hook(note);
  const gd = decide(note, registryNow());
  ok(g.exit === 0 && gd.decision === 'allow' && gd.examined.edges >= 1,
     `editing a file whose violation is in the baseline passes — the ratchet, not a missed edge (${gd.examined.edges} edges examined)`);

  // Closing a cycle puts TWO edges on it: the one this edit adds (refused — it starts here) and
  // b's existing import of a, which starts in ANOTHER file: counted, never refused on b's behalf.
  const closes = edit('src/low/a.ts', "export const a = 1;\n", "import { b } from './b';\nexport const a = 1;\n");
  const cd = decide(closes, registryNow());
  ok(cd.decision === 'deny' && cd.fresh.map(f => f.key).join() === 'src/low/a.ts -> src/low/b.ts' && cd.elsewhere === 1,
     `a cycle closed by this edit refuses only the edge that starts here, and counts the other file's (${cd.decision}, ${cd.elsewhere} elsewhere)`);

  const outside = hook(edit('src/low/a.test.ts', "export const t = 1;\n", "import { up } from '../top/t';\nexport const t = up;\n"));
  const od = decide(edit('src/low/a.test.ts', "export const t = 1;\n", "import { up } from '../top/t';\n"), registryNow());
  ok(outside.exit === 0 && od.why === 'outside the package corpus', 'an excluded file is not judged, and says why');

  // A declaration file is judged (#726): what it names is an import, whatever it compiles to.
  const declUp = decide(write('src/low/types.d.ts', "import { up } from '../top/t';\nexport declare const x: typeof up;\n"), registryNow());
  ok(declUp.decision === 'deny' && /src\/low\/types\.d\.ts -> src\/top\/t\.ts/.test(JSON.stringify(declUp.fresh)),
     `a declaration file that imports upward is refused, not passed as "compiles to nothing" (got ${declUp.decision}: ${declUp.why || ''})`);
  const declDown = decide(write('src/mid/types.d.ts', "import { a } from '../low/a';\nexport declare const x: typeof a;\n"), registryNow());
  ok(declDown.decision === 'allow' && declDown.examined && declDown.examined.edges >= 1,
     `one importing along a declared edge is judged and passes (got ${declDown.decision}: ${declDown.why || ''})`);
  const data = decide(write('src/low/table.json', '{"up":"../top/t"}\n'), registryNow());
  ok(data.decision === 'allow' && data.why === 'a file that is not a script carries no imports', `a JSON module is not judged, and says why (got ${data.why})`);

  const absent = edit('src/low/a.ts', 'NOT IN THE FILE', "import { up } from '../top/t';\n");
  ok(hook(absent).exit === 0 && decide(absent, registryNow()).why === 'edit shape not judged',
     'an Edit whose old_string does not match is allowed, not guessed at');

  // The reason as well as the exit: the proposal step also declines an unmodelled tool, so a
  // missing tool gate would still exit 0 — only the stated reason tells the two apart.
  const reading = { tool_name: 'Read', tool_input: { file_path: path.join(PKG, 'src/low/a.ts') } };
  ok(hook(reading).exit === 0 && decide(reading, registryNow()).why === 'not an edit', 'a tool that is not an edit passes');
  const garbled = hook('not json at all{{');
  ok(garbled.exit === 0 && garbled.stdout === '', 'malformed stdin exits 0 in silence — unreadable input is not the guard failing');
}

console.log('\nTHE REGISTERED MATCHER — every tool it names is judged, or declared unjudged and said (#533):');
{
  // Derived from the registration, not restated: widening the matcher without deciding what the
  // hook does with the new tool reddens here, instead of reaching the hook as "not an edit".
  const REG = require(path.join(__dirname, '..', 'scripts', 'register-hooks.cjs'));
  const rows = REG.REGISTRATIONS.filter(r => r[2] === 'structure-guard-hook.js');
  ok(rows.length === 1, `the guard is registered once (${rows.length})`);
  const tokens = [...REG.matcherTools(rows[0][1])].sort();
  const handled = [...H.JUDGED_TOOLS, ...Object.keys(H.UNJUDGED_TOOLS)].sort();
  ok(tokens.join('|') === handled.join('|'), `the matcher's tools (${tokens.join('|')}) are exactly the judged plus the declared-unjudged (${handled.join('|')})`);
  ok(!H.JUDGED_TOOLS.some(t => t in H.UNJUDGED_TOOLS), 'and no tool is both');

  // MultiEdit is registered but not offered by Claude Code 2.1.270 or 2.1.282, so its edit shape
  // has never been observed. Silence would read as approval; guessing the shape could refuse wrongly.
  const multi = (session, file = path.join(PKG, 'src/low/a.ts')) => ({ session_id: session, cwd: PKG, tool_name: 'MultiEdit',
    tool_input: { file_path: file, edits: [{ old_string: "export const a = 1;\n", new_string: "import { up } from '../top/t';\nexport const a = up;\n" }] } });
  const d = decide(multi('sess-me'), registryNow());
  ok(d.decision === 'unmeasured' && /MultiEdit/.test(d.why) && /not judged/.test(d.why),
     `a MultiEdit in a registered package is NOT MEASURED, and says which tool (${d.decision}: ${d.why})`);
  const first = hook(multi('sess-me'));
  ok(first.exit === 0 && !first.denied && /NOT MEASURED/.test(first.context) && /MultiEdit/.test(first.context),
     'the spawned hook allows it and tells the session so');
  ok(hook(multi('sess-me')).stdout === '', 'once per session');
  // Its own notice kind: being told about MultiEdit must not use up the package's real NOT MEASURED.
  register({ broken: 'unmeasured' });
  const real = hook(edit('src/low/a.ts', "export const a = 1;\n", "import { up } from '../top/t';\nexport const a = up;\n", 'sess-me'));
  register();
  ok(/NOT MEASURED/.test(real.context) && !/MultiEdit/.test(real.context),
     'a real NOT MEASURED later in the same session is still said');
  const outsideMulti = hook(multi('sess-me2', path.join(DIR, 'elsewhere.ts')));
  ok(outsideMulti.exit === 0 && outsideMulti.stdout === '', 'a MultiEdit outside every registered package stays silent');
}

console.log('\nFIXED SINCE THE BASELINE — said once per session on an allowed edit; never refused, never rewritten (#451):');
{
  const OLD_SRC = "import { up } from '../top/t';\nexport const old = up;\n";
  const OLD_KEY = 'src/mid/old.ts -> src/top/t.ts';
  const repair = s => edit('src/mid/old.ts', OLD_SRC, 'export const old = 1;\n', s);
  const baselineBefore = fs.readFileSync(BASELINE, 'utf8');

  const r = hook(repair('sess-fix'));
  const d = decide(repair('sess-fix'), registryNow());
  ok(r.exit === 0 && !r.denied && d.decision === 'allow' && (d.fixed || []).map(f => f.key).join() === OLD_KEY,
     `an edit that repairs a baselined violation is allowed, and the decision carries it as fixed (got exit ${r.exit})`);
  ok(/1 violation in pkg fixed since its baseline/.test(r.context) && r.context.includes(OLD_KEY),
     'the hook says so, naming the fixed violation');
  ok(/comes back.*allowed in silence/.test(r.context) && /user's (decision|call)/.test(r.context),
     'and says a return would pass in silence, and that regenerating is the user\'s decision');
  ok(r.context.includes(`--write-baseline '${BASELINE}'`) && !/--allow-growth/.test(r.context),
     'with the exact regenerate command, and without --allow-growth');
  ok(fs.readFileSync(BASELINE, 'utf8') === baselineBefore, 'the hook leaves the baseline file byte-identical');

  // Land the repair first: while it is only proposed, the next edit's graph has nothing fixed, and
  // "quiet" would be true for that reason instead of the marker's.
  put('src/mid/old.ts', 'export const old = 1;\n');
  const nextEdit = edit('src/mid/n.ts', "export const n = 1;\n", "import { a } from '../low/a';\nexport const n = a;\n", 'sess-fix');
  const again = hook(nextEdit);
  const ad = decide(nextEdit, registryNow());
  ok(again.exit === 0 && again.stdout === '' && ad.decision === 'allow' && (ad.fixed || []).length === 1,
     `the second allowed edit in the same session is quiet, though it still sees the repair (${(ad.fixed || []).length} fixed)`);

  // Its own marker: being told about a repair must not use up the NOT MEASURED notice.
  register({ broken: 'unmeasured' });
  const told = hook(edit('src/low/a.ts', "export const a = 1;\n", "import { up } from '../top/t';\nexport const a = up;\n", 'sess-fix'));
  ok(/NOT MEASURED/.test(told.context), 'a NOT MEASURED notice later in that session is still said');
  register();

  // With the repair on disk, refuse an unrelated upward edit: a refused edit never lands, so it
  // says nothing about fixes.
  const upward = edit('src/low/a.ts', "export const a = 1;\n", "import { m } from '../mid/m';\nexport const a = m;\n", 'sess-deny');
  const denied = hook(upward);
  const dd = decide(upward, registryNow());
  ok(denied.exit === 2 && denied.context === '' && !fs.existsSync(path.join(STATE, 'notices', 'sess-deny.fixed')),
     `a refused edit carries no fixed notice and writes no marker for one (got exit ${denied.exit})`);
  ok(dd.decision === 'deny' && dd.notice === undefined,
     'and the refusal decision itself carries no notice — only an allowed edit reports repairs');

  // The ruling's accepted trade-off, asserted by name: the violation coming back while the
  // baseline still holds it is grandfathered — allowed, and silent.
  const readd = edit('src/mid/old.ts', 'export const old = 1;\n', OLD_SRC, 'sess-readd');
  const back = hook(readd);
  const bd = decide(readd, registryNow());
  ok(back.exit === 0 && back.stdout === '' && bd.decision === 'allow' && Array.isArray(bd.fixed) && bd.fixed.length === 0 && bd.examined.edges >= 1,
     `re-adding it before the baseline is regenerated is allowed in silence — grandfathered, as ruled (${bd.examined && bd.examined.edges} edges examined)`);

  put('src/mid/old.ts', OLD_SRC);
}

console.log('\nTHE COMPONENT GRAPH — unmapped files are said, a design remedy works as printed, a layer design is refused (#554):');
{
  // A file no component claims: allowed (its cross-component edges are judged by nothing), and SAID,
  // once per session per file. Its twin is every mapped-file allow above, which prints nothing.
  put('src/other/u.ts', 'export const u = 1;\n');
  put('src/other/v.ts', 'export const v = 1;\n');
  const un = e => edit(e, 'export const', "import { m } from '../mid/m';\nexport const", 'sess-unmapped');
  const u1 = hook(un('src/other/u.ts'));
  ok(u1.exit === 0 && !u1.denied && /src\/other\/u\.ts belongs to no component of pkg's design/.test(u1.context) && /cycles still are/.test(u1.context),
     `an edit to a file in no component is allowed and SAID — its imports are not being judged (exit ${u1.exit})`);
  ok(u1.context.includes(DESIGN), 'naming the design file the mapping would go in');
  const u2 = hook(un('src/other/u.ts'));
  ok(u2.exit === 0 && u2.stdout === '', 'the same file again in the same session is quiet');
  const v1 = hook(un('src/other/v.ts'));
  ok(v1.exit === 0 && /src\/other\/v\.ts belongs to no component/.test(v1.context), 'a DIFFERENT unmapped file in that session is still told');
  const mapped = hook(edit('src/mid/n.ts', "export const n = 1;\n", "export const n = 2;\n", 'sess-unmapped'));
  ok(mapped.exit === 0 && mapped.stdout === '', 'and a mapped file in that session is not — the notice keys on the mapping, not on the session');
  fs.rmSync(path.join(PKG, 'src/other'), { recursive: true, force: true });

  // The design remedy, followed literally: parse the pair the refusal names, declare it, and the
  // same edit passes. A copy of the design with a component nothing leads back from, so declaring
  // an edge into it closes no cycle.
  put('src/side/s.ts', 'export const s = 1;\n');
  const D3 = path.join(DIR, 'design-revise.json');
  const base3 = JSON.parse(fs.readFileSync(DESIGN, 'utf8'));
  fs.writeFileSync(D3, JSON.stringify({ ...base3, components: { ...base3.components, side: { dirs: ['side'] } } }));
  const reg3 = { packages: [{ ...registryNow().packages[0], design: D3 }] };
  const upEdit = edit('src/low/a.ts', "export const a = 1;\n", "import { s } from '../side/s';\nexport const a = s;\n", 'sess-revise');
  const before = decide(upEdit, reg3);
  const m = /add (\["[^"]+", "[^"]+"\]) to "allowed" in (\S+)\./.exec(before.reason || '');
  ok(before.decision === 'deny' && m && m[2] === D3, `refused, with a design remedy naming this design (${before.decision})`);
  const dd = JSON.parse(fs.readFileSync(D3, 'utf8'));
  dd.allowed.push(JSON.parse(m[1]));
  fs.writeFileSync(D3, JSON.stringify(dd));
  const after = decide(upEdit, reg3);
  ok(after.decision === 'allow', `with the named edge declared, the same edit is allowed (${after.decision}: ${after.why})`);
  // Declaring the reverse too would make a cycle between components: that design is refused whole.
  dd.allowed.push(['side', 'low']);
  fs.writeFileSync(D3, JSON.stringify(dd));
  const cyc = decide(upEdit, reg3);
  ok(cyc.decision === 'unmeasured' && /form a cycle/.test(cyc.why), `a design whose declared edges form a cycle is NOT MEASURED, not judged (${cyc.why})`);

  const DL = path.join(DIR, 'design-layers.json');
  fs.writeFileSync(DL, JSON.stringify({ root: 'src', layers: [{ n: 0, dirs: ['low'] }, { n: 1, dirs: ['mid'] }] }));
  const lay = decide(upEdit, { packages: [{ ...registryNow().packages[0], design: DL }] });
  ok(lay.decision === 'unmeasured' && /retired layer format \(#554\)/.test(lay.why), `a design in the retired layer format is NOT MEASURED and named (${lay.decision})`);
  fs.rmSync(path.join(PKG, 'src/side'), { recursive: true, force: true });
}

console.log('\nTHE DESIGN ID — no verdict across two designs (#535):');
{
  const designObj = JSON.parse(fs.readFileSync(DESIGN, 'utf8'));
  const ID = R.designId(designObj);
  const rules = JSON.parse(fs.readFileSync(BASELINE, 'utf8')).rules;
  const D2 = path.join(DIR, 'design-id-2.json');       // src/low/a.ts moved to the top component
  const d2 = { ...designObj, components: { ...designObj.components, top: { ...designObj.components.top, files: ['low/a.ts'] } } };
  fs.writeFileSync(D2, JSON.stringify(d2));
  const ID2 = R.designId(d2);
  const SB = path.join(DIR, 'baseline-stamped.json');
  const stamp = id => fs.writeFileSync(SB, JSON.stringify({ designId: id, rules }));
  const reg = (design, extra = {}) => ({ packages: [{ dir: PKG, design, baseline: SB, extractor: EXTRACTOR, cache: path.join(DIR, 'cache.json'), ...extra }] });
  const upward = s => edit('src/low/b.ts', "import { a } from './a';\n", "import { a } from './a';\nimport { up } from '../top/t';\n", s);

  stamp(ID);
  ok(decide(upward('sess-d1'), reg(DESIGN)).decision === 'deny', 'a baseline stamped with the design in force judges as before');

  const moved = decide(upward('sess-d2'), reg(D2));
  ok(moved.decision === 'unmeasured' && moved.why.includes(ID) && moved.why.includes(ID2) && /--write-baseline/.test(moved.why),
     `a design that moved a file since the baseline is NOT MEASURED, naming both ids and the command (${moved.decision})`);
  fs.writeFileSync(REGISTRY, JSON.stringify(reg(D2)));
  const spawned = hook(upward('sess-d2'));
  ok(spawned.exit === 0 && !spawned.denied && /NOT MEASURED/.test(spawned.context) && spawned.context.includes(ID2),
     'the spawned hook allows the edit and says why, instead of refusing across two frames');

  ok(decide(upward('sess-d3'), reg(DESIGN, { designId: ID })).decision === 'deny', 'armed under the design in force, it judges');
  stamp(ID2);   // design AND baseline swapped together after arming — only the registry's id can tell
  const swapped = decide(upward('sess-d4'), reg(D2, { designId: ID }));
  ok(swapped.decision === 'unmeasured' && /since the package was armed/.test(swapped.why) && /re-arm/.test(swapped.why),
     'a design and baseline swapped together after arming are caught by the id the registry recorded');
  fs.writeFileSync(SB, JSON.stringify({ rules }));
  const bare = decide(upward('sess-d5'), reg(DESIGN, { designId: ID }));
  ok(bare.decision === 'unmeasured' && /names no design/.test(bare.why), 'an armed package whose baseline names no design is not judged');
  ok(decide(upward('sess-d6'), reg(DESIGN)).decision === 'deny',
     'a package armed before designs were identified, with an unstamped baseline, is judged as given');
  register();
}

console.log('\nNOT MEASURED AND FAILED — allowed, and said once per session:');
{
  register({ broken: 'unmeasured' });
  const up = s => edit('src/low/a.ts', "export const a = 1;\n", "import { up } from '../top/t';\nexport const a = up;\n", s);
  const first = hook(up('sess-u'));
  ok(first.exit === 0 && !first.denied && /NOT MEASURED/.test(first.context),
     'an extractor that cannot run allows the edit and SAYS it is not measuring');
  const second = hook(up('sess-u'));
  ok(second.exit === 0 && second.stdout === '', 'the second time in the same session it is quiet');
  ok(/NOT MEASURED/.test(hook(up('sess-v')).context), 'a different session is told again');

  register({ broken: 'throw' });
  const crash = hook(up('sess-c'));
  ok(crash.exit === 0 && !crash.denied && /FAILED and allowed the edit/.test(crash.context),
     'a crash inside the guard allows the edit and says so — it never blocks on its own bug');
  ok(fs.existsSync(path.join(STATE, 'errors.log')) && /fixture extractor exploded/.test(fs.readFileSync(path.join(STATE, 'errors.log'), 'utf8')),
     'and the failure is recorded where it can be read');

  fs.writeFileSync(BASELINE.replace('.json', '-bad.json'), JSON.stringify({ grandfathered: [] }));
  fs.writeFileSync(REGISTRY, JSON.stringify({ packages: [{ dir: PKG, design: DESIGN, baseline: BASELINE.replace('.json', '-bad.json'), extractor: EXTRACTOR }] }));
  ok(/NOT MEASURED/.test(hook(up('sess-b')).context), 'a baseline with no rules section is not measured, rather than read as empty');
}

console.log('\nBOUNDED STATE — old notice markers and an overgrown log are trimmed, only on the rare write:');
{
  const NOTICES = path.join(STATE, 'notices');
  const DAY = 24 * 60 * 60 * 1000;
  const plant = (name, ageMs) => {
    const f = path.join(NOTICES, name);
    fs.mkdirSync(NOTICES, { recursive: true });
    fs.writeFileSync(f, 'planted\n');
    const t = new Date(Date.now() - ageMs);
    fs.utimesSync(f, t, t);
    return f;
  };
  const stale = plant('stale-sess', 2 * DAY);
  const recent = plant('recent-sess', 60 * 60 * 1000);

  // The hot path first: a judged allow and a judged refusal must leave a stale marker alone.
  register();
  const up = s => edit('src/low/a.ts', "export const a = 1;\n", "import { up } from '../top/t';\nexport const a = up;\n", s);
  const judged = hook(edit('src/mid/n.ts', "export const n = 1;\n", "import { a } from '../low/a';\nexport const n = a;\n", 'sess-hot'));
  const refused = hook(up('sess-hot'));
  ok(judged.exit === 0 && refused.exit === 2 && fs.existsSync(stale),
     `an ordinary judged edit — allowed or refused — prunes nothing (exits ${judged.exit}/${refused.exit}, stale marker still there)`);

  register({ broken: 'unmeasured' });
  const told = hook(up('sess-prune'));
  ok(/NOT MEASURED/.test(told.context) && fs.existsSync(path.join(NOTICES, 'sess-prune')),
     'a new notice is still said, and its own marker written');
  ok(!fs.existsSync(stale), 'writing a new marker removes one older than a day');
  ok(fs.existsSync(recent), 'and keeps one from the last day');

  // A session already told writes no marker, so it prunes nothing either.
  const stale2 = plant('stale-again', 2 * DAY);
  const quiet = hook(up('sess-prune'));
  ok(quiet.stdout === '' && fs.existsSync(stale2), 'a session already told is quiet and prunes nothing');

  ok(H.pruneNotices(path.join(DIR, 'no-such-dir'), 'x') === 0, 'pruning a directory that does not exist removes nothing and does not throw');

  // A clock that jumps forward makes every marker look old — the one just written must survive it.
  const own = plant('own-sess', 0);
  ok(H.pruneNotices(NOTICES, 'own-sess', Date.now() + 3 * DAY) >= 1 && fs.existsSync(own),
     'the marker being written is never pruned, even when every marker reads as old');

  // The log, in-process with a small cap so the trim is exercised many times over.
  const LOGF = path.join(DIR, 'capped', 'errors.log');
  for (let i = 1; i <= 60; i++) H.recordFailure(LOGF, `entry-${i}\tsome failure text\n`, 300);
  const kept = fs.readFileSync(LOGF, 'utf8');
  ok(Buffer.byteLength(kept) <= 300, `the log stays under its cap (${Buffer.byteLength(kept)} of 300 bytes after 60 writes)`);
  ok(kept.endsWith('entry-60\tsome failure text\n'), 'the newest entry is kept');
  ok(!/^entry-1\t/m.test(kept), 'the oldest entry is dropped');
  ok(kept.split('\n').slice(0, -1).every(l => /^entry-\d+\tsome failure text$/.test(l)), 'every kept line is whole — the trim cuts at line boundaries');

  const SMALL = path.join(DIR, 'small', 'errors.log');
  H.recordFailure(SMALL, 'one\n', 300);
  H.recordFailure(SMALL, 'two\n', 300);
  ok(fs.readFileSync(SMALL, 'utf8') === 'one\ntwo\n', 'under the cap, entries are appended and nothing is dropped');

  // And the spawned hook's crash path goes through the cap.
  const REAL_LOG = path.join(STATE, 'errors.log');
  fs.writeFileSync(REAL_LOG, 'OLDEST-LINE\n' + 'x'.repeat(H.LOG_MAX_BYTES) + '\n');
  register({ broken: 'throw' });
  const crashed = hook(up('sess-crash-cap'));
  const after = fs.readFileSync(REAL_LOG, 'utf8');
  ok(crashed.exit === 0 && /FAILED and allowed the edit/.test(crashed.context), 'a crash is still allowed and said');
  ok(Buffer.byteLength(after) <= H.LOG_MAX_BYTES && /fixture extractor exploded/.test(after) && !after.includes('OLDEST-LINE'),
     `the hook's own crash record holds the log under ${H.LOG_MAX_BYTES} bytes, newest kept, oldest dropped (${Buffer.byteLength(after)} bytes)`);
}

console.log('\nLANDED OUTSIDE THE HOOK — refuse only what the edit adds, say what is already on disk (#544):');
{
  register();
  // Written straight to disk, as a Bash heredoc or a `git pull` would: the hook never saw it,
  // so the baseline does not hold it.
  const N_ORIG = fs.readFileSync(path.join(PKG, 'src/mid/n.ts'), 'utf8');
  const LANDED = "import { up } from '../top/t';\nexport const n = up;\n";
  const LANDED_KEY = 'src/mid/n.ts -> src/top/t.ts';
  put('src/mid/n.ts', LANDED);
  put('src/top/u.ts', "export const u = 1;\n");

  const comment = s => edit('src/mid/n.ts', 'export const n = up;\n', '// a comment, nothing else\nexport const n = up;\n', s);
  const d = decide(comment('sess-landed'), registryNow());
  ok(d.decision === 'allow' && (d.onDisk || []).map(f => f.key).join() === LANDED_KEY,
     `a comment-only edit to a file carrying a violation that landed outside the hook is allowed, and the decision names it (${d.decision}${d.reason ? ': ' + d.reason.split('\n')[0] : ''})`);
  const r = hook(comment('sess-landed'));
  ok(r.exit === 0 && !r.denied, `the spawned hook allows it (exit ${r.exit})`);
  ok(r.context.includes(LANDED_KEY) && /already on disk/.test(r.context) && /outside the hook/.test(r.context),
     'and says the violation is already on disk and landed outside the hook');
  ok(/user's decision/.test(r.context) && r.context.includes('--allow-growth') && r.context.includes(`--write-baseline '${BASELINE}'`),
     'that grandfathering it is the user\'s decision, with the exact command');
  ok(!/adds \d+ import/.test(r.context), 'and never claims this edit added it');
  ok(hook(comment('sess-landed')).stdout === '', 'once per session');

  // The file already carries a landed violation; an edit that adds ANOTHER is still refused, and
  // the refusal names only the edge this edit adds.
  const more = edit('src/mid/n.ts', LANDED, "import { up } from '../top/t';\nimport { u } from '../top/u';\nexport const n = up + u;\n", 'sess-landed-2');
  const md = decide(more, registryNow());
  ok(md.decision === 'deny' && md.fresh.map(f => f.key).join() === 'src/mid/n.ts -> src/top/u.ts',
     `an edit that adds a new violation beside a landed one is still refused, naming only what it adds (${md.decision}: ${(md.fresh || []).map(f => f.key).join(', ')})`);
  const mr = hook(more);
  ok(mr.exit === 2 && mr.reason.includes('src/mid/n.ts -> src/top/u.ts') && !mr.reason.includes(LANDED_KEY),
     'the spawned refusal lists the added edge and not the landed one');

  // A Write replacing the whole file with the same imports adds nothing either.
  const rewrite = write('src/mid/n.ts', '// rewritten\n' + LANDED, 'sess-landed-3');
  ok(decide(rewrite, registryNow()).decision === 'allow', 'a Write that keeps the landed import and adds none is allowed');

  // Its own notice kind: being told about a landed violation must not use up NOT MEASURED.
  register({ broken: 'unmeasured' });
  const told = hook(edit('src/low/a.ts', "export const a = 1;\n", "export const a = 2;\n", 'sess-landed'));
  register();
  ok(/NOT MEASURED/.test(told.context), 'a NOT MEASURED notice later in that session is still said');

  // Both notices due on one edit — a baselined violation repaired elsewhere, and this file's
  // landed one: a hook prints ONE JSON object, so the two are joined into it.
  const OLD_SRC = fs.readFileSync(path.join(PKG, 'src/mid/old.ts'), 'utf8');
  put('src/mid/old.ts', 'export const old = 1;\n');
  const both = hook(comment('sess-both'));
  let objects = 0;
  try { JSON.parse(both.stdout); objects = 1; } catch { objects = both.stdout.split('}{').length; }
  ok(both.exit === 0 && objects === 1 && /fixed since its baseline/.test(both.context) && /already on disk/.test(both.context),
     `a repair and a landed violation due on the same edit are said in ONE hook output (${objects} object${objects === 1 ? '' : 's'})`);
  put('src/mid/old.ts', OLD_SRC);

  put('src/mid/n.ts', N_ORIG);
  fs.unlinkSync(path.join(PKG, 'src/top/u.ts'));
}

console.log('\nA GIT WORKTREE of the registered repository is the same package (#546):');
{
  // A real repository and a real `git worktree add`, so the `.git` file and `commondir` are git's
  // own, not a model of them. The package sits below the root, as stave's does.
  const git = (cwd, ...a) => spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' });
  const REPO = path.join(DIR, 'grepo'), WT = path.join(DIR, 'gwt'), OTHER = path.join(DIR, 'gother');
  for (const root of [REPO, OTHER]) {
    fs.cpSync(PKG, path.join(root, 'packages', 'app'), { recursive: true });
    git(root, 'init', '-q'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'init');
  }
  const added = git(REPO, 'worktree', 'add', '-q', WT);
  ok(added.status === 0 && fs.statSync(path.join(WT, '.git')).isFile(), `a real linked worktree exists, its .git a file (${(added.stderr || '').trim() || 'ok'})`);
  const GPKG = path.join(REPO, 'packages', 'app');
  const REPO_CACHE = path.join(DIR, 'grepo-cache.json');
  const reg = { packages: [{ dir: GPKG, design: DESIGN, baseline: BASELINE, extractor: EXTRACTOR, cache: REPO_CACHE }] };
  fs.writeFileSync(REGISTRY, JSON.stringify(reg));

  const inWt = H.packageFor(path.join(WT, 'packages/app/src/low/a.ts'), reg);
  ok(inWt && inWt.checkout === 'worktree' && inWt.dir === path.join(WT, 'packages', 'app') && inWt.rel === 'src/low/a.ts',
     `a file in the worktree belongs to the package, in the worktree's own copy of it (${inWt && inWt.checkout} ${inWt && inWt.rel})`);
  ok((H.packageFor(path.join(GPKG, 'src/low/a.ts'), reg) || {}).checkout === 'registered', 'the registered checkout is still itself');
  ok(H.packageFor(path.join(OTHER, 'packages/app/src/low/a.ts'), reg) === null,
     'the same path in an UNRELATED repository is not the package');
  ok(H.packageFor(path.join(WT, 'packages/elsewhere/x.ts'), reg) === null, 'a file of the worktree outside the package is not the package');
  // A submodule's .git file names .git/modules/<sub>, which has no commondir: its own repository.
  const SUB = path.join(DIR, 'gsub');
  fs.cpSync(PKG, path.join(SUB, 'packages', 'app'), { recursive: true });
  fs.mkdirSync(path.join(REPO, '.git', 'modules', 'sub'), { recursive: true });
  fs.writeFileSync(path.join(SUB, '.git'), `gitdir: ${path.join(REPO, '.git', 'modules', 'sub')}\n`);
  ok(H.packageFor(path.join(SUB, 'packages/app/src/low/a.ts'), reg) === null, 'a submodule-shaped checkout is not a worktree of the repository');
  // ONE IDENTITY RULE, THE SHARED ONE (#555). A `.git` file anyone can write; git records a
  // worktree from the repository's side too, and the shared resolver checks that back-pointer.
  // The guard's own former copy did not, and treated both of these as the armed package.
  const FORGED = path.join(DIR, 'gforged');
  fs.cpSync(PKG, path.join(FORGED, 'packages', 'app'), { recursive: true });
  const wtRecord = fs.readFileSync(path.join(WT, '.git'), 'utf8').match(/^gitdir:\s*(.+?)\s*$/m)[1];
  fs.writeFileSync(path.join(FORGED, '.git'), `gitdir: ${wtRecord}\n`);
  ok(H.packageFor(path.join(FORGED, 'packages/app/src/low/a.ts'), reg) === null,
     'a .git file borrowing a real worktree\'s record is not that worktree, so not the package');
  ok(H.packageFor(path.join(WT, 'packages/app/src/low/a.ts'), reg) !== null, 'while the worktree that record belongs to still is');
  const WT_B = path.join(DIR, 'gwt-b');
  ok(git(REPO, 'worktree', 'add', '-q', WT_B).status === 0, 'a second real worktree');
  const recordB = path.resolve(WT_B, fs.readFileSync(path.join(WT_B, '.git'), 'utf8').match(/^gitdir:\s*(.+?)\s*$/m)[1]);
  const backB = fs.readFileSync(path.join(recordB, 'gitdir'), 'utf8');
  fs.writeFileSync(path.join(recordB, 'gitdir'), path.join(DIR, 'elsewhere', '.git') + '\n');
  ok(H.packageFor(path.join(WT_B, 'packages/app/src/low/a.ts'), reg) === null,
     'a worktree whose record in the repository names another checkout is not the package');
  fs.writeFileSync(path.join(recordB, 'gitdir'), backB);
  ok(H.packageFor(path.join(WT_B, 'packages/app/src/low/a.ts'), reg) !== null, 'and is again once the record points back at it');
  // The shared resolver costs about as much as the hook, so an edit in an unrelated project,
  // armed or not, must not load it.
  const loaded = spawnSync(process.execPath, ['-e', `
    const H = require(${JSON.stringify(path.join(__dirname, '..', 'hooks', 'structure-guard-hook.js'))});
    const key = require.resolve(${JSON.stringify(path.join(__dirname, '..', 'hooks', 'anvi-paths.js'))});
    H.packageFor(${JSON.stringify(path.join(OTHER, 'README.md'))}, ${JSON.stringify(reg)});
    const unrelated = !!require.cache[key];
    H.packageFor(${JSON.stringify(path.join(WT, 'packages/app/src/low/a.ts'))}, ${JSON.stringify(reg)});
    console.log(unrelated + ' ' + !!require.cache[key]);`], { encoding: 'utf8' });
  ok(loaded.stdout.trim() === 'false true', `the shared resolver is loaded for a worktree of the package, never for an unrelated edit (${loaded.stdout.trim() || loaded.stderr.trim()})`);
  // A package that IS its repository's root has no path below the root to look for, so the
  // checkout holding the file is found by walking up to its `.git` instead.
  const WT_ROOT = path.join(DIR, 'gwt-root');
  ok(git(OTHER, 'worktree', 'add', '-q', WT_ROOT).status === 0, 'a worktree of a repository registered at its root');
  const atRoot = { packages: [{ dir: OTHER }] };
  const rootHit = H.packageFor(path.join(WT_ROOT, 'packages/app/src/brand-new/x.ts'), atRoot);
  ok(rootHit && rootHit.checkout === 'worktree' && rootHit.dir === WT_ROOT && rootHit.rel === 'packages/app/src/brand-new/x.ts',
     `a package at its repository's root maps into the worktree too, even for a file not yet on disk (${rootHit && rootHit.rel})`);
  ok(H.packageFor(path.join(WT, 'packages/app/src/low/a.ts'), atRoot) === null, 'but not into a worktree of a different repository');
  ok(H.packageFor(path.join(DIR, 'vanished', 'packages/app/src/low/a.ts'), reg) === null,
     'a checkout that does not exist is not guessed into the package by the hook');
  ok(H.checkoutMatch(path.join(DIR, 'vanished', 'packages/app/src/low/a.ts'), GPKG, { gone: true }).checkout === 'gone',
     'but a reader of old transcripts may ask for it, and it is marked gone, not confirmed');

  const wtEdit = (rel, from, to, session) => ({ session_id: session, cwd: WT, tool_name: 'Edit',
    tool_input: { file_path: path.join(WT, 'packages', 'app', rel), old_string: from, new_string: to, replace_all: false } });
  const up = hook(wtEdit('src/low/a.ts', "export const a = 1;\n", "import { m } from '../mid/m';\nexport const a = m;\n", 'sess-wt'));
  ok(up.exit === 2 && up.denied && /BLOCKED: this edit to src\/low\/a\.ts adds \d+ imports?/.test(up.reason) && /divergence: src\/low\/a\.ts -> src\/mid\/m\.ts/.test(up.reason),
     `an upward import added in the worktree is REFUSED, named package-relative (exit ${up.exit})`);
  // THE PRINTED COMMAND RECORDS THE REGISTERED CHECKOUT, NEVER THE BRANCH (#560): a baseline is
  // written from the graph on disk at --package, so the worktree's path would record its branch.
  const WPKG = path.join(WT, 'packages', 'app');
  ok(up.reason.includes(`--package '${GPKG}' `) && !up.reason.includes(`--package '${WPKG}'`),
     'the refusal\'s command names the registered checkout, not the worktree the edit was in');
  ok(up.reason.includes(`This edit is in a worktree, ${WPKG}.`) && up.reason.includes("measures the repository's default branch, not this branch, so run it only after the change has merged"),
     'and says the edit was in a worktree, so the command is for after the merge');
  const wrongId = { packages: [{ ...reg.packages[0], designId: '000000000000' }] };
  const mis = decide(wtEdit('src/low/a.ts', "export const a = 1;\n", "// m\nexport const a = 1;\n", 'sess-wt3'), wrongId);
  ok(mis.decision === 'unmeasured' && mis.why.includes(`--package '${GPKG}' `) && !mis.why.includes(`'${WPKG}'`) &&
     /\n  \(This edit is in a worktree/.test(mis.why) && /\n  node \S+structure-guard\.js --package/.test(mis.why),
     'the design-mismatch notice in a worktree names the registered checkout too, its command on a line of its own');
  const quiet = hook(wtEdit('src/low/a.ts', "export const a = 1;\n", "// a comment\nexport const a = 1;\n", 'sess-wt'));
  ok(quiet.exit === 0 && !quiet.denied && quiet.stdout === '', 'a comment in the worktree passes in silence');
  const other = hook({ ...wtEdit('src/low/a.ts', "export const a = 1;\n", "import { m } from '../mid/m';\nexport const a = m;\n", 'sess-wt'),
    tool_input: { file_path: path.join(OTHER, 'packages/app/src/low/a.ts'), old_string: "export const a = 1;\n",
      new_string: "import { m } from '../mid/m';\nexport const a = m;\n", replace_all: false } });
  ok(other.exit === 0 && other.stdout === '', 'the same upward import in the unrelated repository is not judged');

  // Its own cache: the registry's `cache` belongs to the registered checkout.
  const d = decide(wtEdit('src/low/a.ts', "export const a = 1;\n", "// c\nexport const a = 1;\n", 'sess-wt2'), reg);
  const own = path.join(STATE, require('crypto').createHash('sha1').update(path.join(WT, 'packages', 'app')).digest('hex').slice(0, 16) + '.json');
  ok(d.decision === 'allow' && d.examined && d.examined.modules > 0 && !fs.existsSync(REPO_CACHE) && fs.existsSync(own),
     `the worktree was judged over ${d.examined && d.examined.modules} modules with a cache of its own, not the registered checkout's`);
  register();
}

console.log('\nOWNER — the hook refuses a second toucher of an owned library and allows a framework (#710):');
{
  const OP = path.join(DIR, 'owner-pkg');
  const putO = (rel, text) => { const f = path.join(OP, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  putO('src/a/a.ts', "import { parse } from 'lib';\nexport const a = parse;\n");
  putO('src/b/b.ts', "import { a } from '../a/a';\nexport const b = a;\n");
  const OX = path.join(DIR, 'owner-extractor.js');
  // Relative specifiers resolve to files; every bare specifier is a package record, as the TypeScript
  // extractor hands them on: [specifier, runs, types, target].
  fs.writeFileSync(OX, `
const fs = require('fs'), path = require('path');
module.exports = { create: pkgDir => ({ id: 'owner-lines@1', configFiles: [],
  edges(rel, content) {
    const edges = [], externals = []; let unresolved = 0;
    for (const m of content.matchAll(/^import\\b[^'"]*?from\\s+['"]([^'"]+)['"]/gm)) {
      if (!m[1].startsWith('.')) { externals.push([m[1], 'import', null, null]); continue; }
      const t = path.posix.join(path.posix.dirname(rel), m[1]) + '.ts';
      if (fs.existsSync(path.join(pkgDir, t))) edges.push([t, 'import', null]); else unresolved++;
    }
    return { edges, externals, unresolved };
  } }) };
`);
  const OD = path.join(DIR, 'owner-design.json');
  fs.writeFileSync(OD, JSON.stringify({ root: 'src',
    components: { A: { dirs: ['a'], purpose: 'parses the language' }, B: { dirs: ['b'], purpose: 'draws what was parsed' } },
    allowed: [['B', 'A']],
    resources: {
      lib: { kind: 'library', reach: 'process', owner: 'A', verifiedBy: 'imports', enforcedBy: 'static-guard', ruled: '2026-11-05' },
      fw: { kind: 'framework', reach: 'process', owner: null, verifiedBy: 'imports', enforcedBy: 'none' },
    } }));
  const OB = path.join(DIR, 'owner-baseline.json');
  const ORULES = { divergence: [], cycle: [], owner: [] };
  fs.writeFileSync(OB, JSON.stringify({ designId: R.designId(JSON.parse(fs.readFileSync(OD, 'utf8'))), rules: ORULES }));
  const oreg = { packages: [{ dir: OP, design: OD, baseline: OB, extractor: OX, cache: path.join(DIR, 'owner-cache.json') }] };
  const oedit = (from, to) => ({ session_id: 'sess-owner', cwd: OP, tool_name: 'Edit',
    tool_input: { file_path: path.join(OP, 'src/b/b.ts'), old_string: from, new_string: to, replace_all: false } });

  const lib = decide(oedit("import { a } from '../a/a';", "import { a } from '../a/a';\nimport { parse } from 'lib/sub';"), oreg);
  ok(lib.decision === 'deny' && lib.fresh.length === 1 && lib.fresh[0].rule === 'owner' && lib.fresh[0].key === 'src/b/b.ts -> lib',
     `B adding an import of A's library is refused as an owner finding (${lib.decision}: ${(lib.fresh || []).map(f => f.rule + ' ' + f.key).join()})`);
  ok(/owner: src\/b\/b\.ts -> lib/.test(lib.reason || '') && /owner lib — A owns it: either import what you need through A's door \(B may already import A\)/.test(lib.reason || ''),
     'the refusal names the owner and offers both remedies: through the owner, or revise the ledger');
  ok(/revise the ledger: if B should own lib[\s\S]*change resources\["lib"\]/.test(lib.reason || ''), 'the design remedy points at the ledger row');

  // The same import on a row nobody has ruled: found, allowed, and SAID — never refused (#695/#696).
  const odesign = JSON.parse(fs.readFileSync(OD, 'utf8'));
  const unruled = JSON.parse(JSON.stringify(odesign)); delete unruled.resources.lib.ruled;
  fs.writeFileSync(OD, JSON.stringify(unruled));
  const prop = decide(oedit("import { a } from '../a/a';", "import { a } from '../a/a';\nimport { parse } from 'lib/sub';"), oreg);
  ok(prop.decision === 'allow' && prop.proposed.length === 1 && /would refuse once its row is ruled[\s\S]*owner: src\/b\/b\.ts -> lib[\s\S]*PROPOSED, not ruled/.test(prop.proposedNotice || ''),
     `on an unruled row the same import is allowed and reported as a refusal-in-waiting (${prop.decision}: ${(prop.proposedNotice || 'no notice').split('\n')[0]})`);
  fs.writeFileSync(OD, JSON.stringify(odesign));
  const fw = decide(oedit("import { a } from '../a/a';", "import { a } from '../a/a';\nimport React from 'fw';"), oreg);
  ok(fw.decision === 'allow', `B adding a framework import is allowed (${fw.decision}: ${fw.why})`);
  const fwJudged = R.owners(S.buildGraph({ pkgDir: OP, design: JSON.parse(fs.readFileSync(OD, 'utf8')), extractor: S.loadExtractor({ extractor: OX }, OP),
    cachePath: null, proposed: { rel: 'src/b/b.ts', content: "import React from 'fw';\n" } }).graph, JSON.parse(fs.readFileSync(OD, 'utf8')));
  ok(fwJudged.framework === 1, `... and the framework import was judged, not skipped (${fwJudged.framework} framework import examined)`);

  // A grandfathered toucher passes; the same import, absent from the baseline, does not.
  fs.writeFileSync(OB, JSON.stringify({ designId: R.designId(JSON.parse(fs.readFileSync(OD, 'utf8'))), rules: { ...ORULES, owner: ['src/b/b.ts -> lib'] } }));
  const held = decide(oedit("import { a } from '../a/a';", "import { a } from '../a/a';\nimport { parse } from 'lib';"), oreg);
  ok(held.decision === 'allow', `a toucher the baseline holds is grandfathered (${held.decision})`);
  // A baseline written before the rule judges nothing for it: allowed, never refused on a measurement nobody made.
  fs.writeFileSync(OB, JSON.stringify({ designId: R.designId(JSON.parse(fs.readFileSync(OD, 'utf8'))), rules: { divergence: [], cycle: [] } }));
  const old = decide(oedit("import { a } from '../a/a';", "import { a } from '../a/a';\nimport { parse } from 'lib';"), oreg);
  ok(old.decision === 'allow', `a baseline with no owner section does not refuse an owner finding (${old.decision})`);
  ok(/has no "owner" section[\s\S]*1 owner finding is not judged[\s\S]*--write-baseline/.test(old.unbaselinedNotice || ''),
     `... and says it did not judge it, with the command that would (#725): ${(old.unbaselinedNotice || 'no notice').split('\n')[0]}`);
  const quiet = decide(oedit("export const b = a;", "export const b = a + 1;"), oreg);
  ok(quiet.decision === 'allow' && !quiet.unbaselinedNotice, 'an edit after which the owner rule finds nothing gives no notice: there is nothing unjudged to speak of');

  // Through the installed hook's own process, as Claude Code runs it: the deny decision is what lands.
  fs.writeFileSync(OB, JSON.stringify({ designId: R.designId(JSON.parse(fs.readFileSync(OD, 'utf8'))), rules: ORULES }));
  fs.writeFileSync(REGISTRY, JSON.stringify(oreg));
  const h = hook(oedit("import { a } from '../a/a';", "import { a } from '../a/a';\nimport { parse } from 'lib';"));
  ok(h.denied && /owner: src\/b\/b\.ts -> lib/.test(h.reason), `the hook process answers permissionDecision deny for the second toucher (exit ${h.exit})`);
  const hf = hook(oedit("import { a } from '../a/a';", "import { a } from '../a/a';\nimport React from 'fw';"));
  ok(!hf.denied && hf.exit === 0, `and allows the framework import (exit ${hf.exit})`);
  // With the section missing, the hook process says so once per session, and not again (#725).
  fs.writeFileSync(OB, JSON.stringify({ designId: R.designId(JSON.parse(fs.readFileSync(OD, 'utf8'))), rules: { divergence: [], cycle: [] } }));
  const u1 = hook({ ...oedit("import { a } from '../a/a';", "import { a } from '../a/a';\nimport { parse } from 'lib';"), session_id: 'sess-unbaselined' });
  const u2 = hook({ ...oedit("import { a } from '../a/a';", "import { a } from '../a/a';\nimport { parse } from 'lib';"), session_id: 'sess-unbaselined' });
  ok(!u1.denied && /has no "owner" section/.test(u1.context) && !/has no "owner" section/.test(u2.context),
     `the hook process allows, says the owner rule was not judged once, then not again (first: ${u1.context ? 'said' : 'silent'}, second: ${u2.context ? 'said' : 'silent'})`);
  register();
}

// ── NEVER OVER A LOCKED BASELINE (#791) ───────────────────────────────────────────────
// A baseline inside the root-owned lock gets a command that writes a proposal outside it and
// names the owner's promote step; any other baseline keeps the exact regenerate-in-place command.
{
  const LOCKDIR = path.join(DIR, 'lock-791');
  const base = (b, lock) => R.baselineCommand({ script: 'node-script', source: ['--package', '/p/pkg'], design: '/d.json', baseline: b, lock, proposalDir: '/props' });
  const inLock = base(path.join(LOCKDIR, 'packages', 'abc', 'baseline.json'), LOCKDIR);
  ok(!inLock.includes(`--write-baseline '${path.join(LOCKDIR, 'packages', 'abc', 'baseline.json')}'`) && inLock.includes("--write-baseline '/props/abc-baseline.json'"),
     'a baseline inside the lock is never the write target: the command writes a proposal outside the lock');
  ok(/structure-lock\.js promote --package '\/p\/pkg'/.test(inLock) && /installs only as root/.test(inLock),
     'and it names the owner\'s promote step for the package');
  const outside = base('/home/u/baseline.json', LOCKDIR);
  ok(outside.includes("--baseline '/home/u/baseline.json' --write-baseline '/home/u/baseline.json'") && !/promote/.test(outside),
     'a baseline outside the lock keeps the exact regenerate-in-place command');
  const sibling = base(LOCKDIR + '-other/baseline.json', LOCKDIR);
  ok(sibling.includes(`--write-baseline '${LOCKDIR}-other/baseline.json'`),
     'a folder that only shares the lock\'s name as a prefix is not inside the lock');
  ok(base(path.join(LOCKDIR, 'b.json'), null).includes(`--write-baseline '${path.join(LOCKDIR, 'b.json')}'`),
     'with no lock directory known, nothing is treated as locked');
  // The hook's own remedy (what an agent reads after a refusal) goes through the same rule.
  const H = require(path.join(HOOKS, 'structure-guard-hook.js'));
  const LOCKMOD = require(path.join(HOOKS, 'structure-lock.js'));
  const real = LOCKMOD.lockDir();
  if (real) {
    const hc = H.baselineCommand('/p/pkg', { design: '/d.json', baseline: path.join(real, 'packages', 'abc', 'baseline.json') }, false, null);
    ok(!hc.includes(`--write-baseline '${path.join(real, 'packages', 'abc', 'baseline.json')}'`) && /promote/.test(hc),
       `the hook's printed remedy for a locked baseline writes a proposal, not the lock's file (lock ${real})`);
  } else ok(false, 'no lock directory is defined on this platform, so the hook case could not be checked');
}

console.log('\nDUPLICATE DEFINITIONS — a name another component already defines is told, never refused (#794):');
{
  register();
  put('src/low/midi.ts', 'export function noteToMidi(n) { return 1 }\n');
  put('src/mid/panel.ts', 'export const p = 1;\n');
  const addCopy = s => edit('src/mid/panel.ts', 'export const p = 1;\n', 'export const p = 1;\nexport function noteToMidi(n) { return 2 }\n', s);
  const first = hook(addCopy('sess-dup'));
  ok(first.exit === 0 && !first.denied && /DUPLICATE \(a notice, not a refusal\) — pkg: this edit defines noteToMidi in src\/mid\/panel\.ts \(mid\), and it already has a home: src\/low\/midi\.ts \(low\)/.test(first.context),
     `a copied function is allowed and SAID, naming its home (exit ${first.exit}): ${first.context.split('\n').find(l => /DUPLICATE/.test(l)) || first.stdout}`);
  ok(/wrong-fire --kind duplicate --package \S+ --file src\/mid\/panel\.ts --name noteToMidi/.test(first.context), 'and says how to record the notice as wrong for the edit');
  const again = hook(addCopy('sess-dup'));
  ok(again.exit === 0 && again.stdout === '', 'once per session per file and name — the same edit again is silent');
  const log = path.join(STATE, 'duplicate-notices.jsonl');
  const rows = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : [];
  ok(rows.length === 1 && rows[0].kind === 'fired' && rows[0].name === 'noteToMidi' && rows[0].file === 'src/mid/panel.ts' && rows[0].session === 'sess-dup',
     `each notice actually told is recorded as a fire, a silent repeat is not (${rows.length} row${rows.length === 1 ? '' : 's'})`);
  // Must-not: a copy inside the same component; a definition the file already had.
  put('src/low/other.ts', 'export const o = 1;\n');
  const sameComp = hook(edit('src/low/other.ts', 'export const o = 1;\n', 'export const o = 1;\nexport function noteToMidi(n) { return 3 }\n', 'sess-dup2'));
  ok(sameComp.exit === 0 && sameComp.stdout === '', 'must-not: a copy inside one component is silent');
  put('src/mid/keeps.ts', 'export function noteToMidi(n) { return 4 }\n');
  const kept = hook(edit('src/mid/keeps.ts', 'return 4', 'return 5', 'sess-dup3'));
  ok(kept.exit === 0 && kept.stdout === '', 'must-not: editing a file that already defined the name says nothing new');
  // A refused edit is the one answer: no duplicate notice rides on it.
  put('src/low/up.ts', 'export const u = 1;\n');
  const refused = hook(edit('src/low/up.ts', 'export const u = 1;\n', "import { t } from '../top/t';\nexport const u = 1;\nexport function noteToMidi(n) { return 6 }\n", 'sess-dup4'));
  ok(refused.exit === 2 && refused.denied && !/DUPLICATE/.test(refused.reason + refused.context), `a refused edit carries no duplicate notice (exit ${refused.exit})`);
  // Could not look: an extractor that reads no definitions is NOT MEASURED, once per session.
  register({ noDefines: true });
  const blind = hook(edit('src/mid/panel.ts', 'export const p = 1;\n', 'export const p = 2;\n', 'sess-nodef'));
  ok(blind.exit === 0 && /NOT MEASURED in pkg — duplicate definitions: the graph carries no top-level definitions/.test(blind.context),
     `an extractor that reads no definitions is said as NOT MEASURED, never as "no copy" (${blind.context.slice(0, 120)})`);
  const blind2 = hook(edit('src/mid/panel.ts', 'export const p = 1;\n', 'export const p = 3;\n', 'sess-nodef'));
  ok(blind2.exit === 0 && blind2.stdout === '', 'and said once per session');
  register();
  for (const f of ['src/low/midi.ts', 'src/mid/panel.ts', 'src/low/other.ts', 'src/mid/keeps.ts', 'src/low/up.ts']) fs.rmSync(path.join(PKG, f), { force: true });
}

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* best effort */ }


console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
