#!/usr/bin/env node
// Test: the structure hooks run from the locked copy, registered through admin settings (#681).
//
// What is held here:
//   · the managed hooks are the structure guard and every registered hook that loads it, derived
//     here from the hooks' own requires (#838), so a hook that starts loading the guard is caught;
//   · the registered command runs the locked copy on anvi's own node in an emptied environment —
//     run through /bin/sh as Claude Code runs a hook, a NODE_OPTIONS=--require planted in the
//     session does not load (and, as a control, does load in a plain `node` command);
//   · `install-guard.js --register` writes nothing without root, and as root writes only from the
//     installed copy, on the reviewed digest, and never over a managed file that is not anvi's;
//   · register-hooks.cjs skips the hooks the managed file runs and drops their user registrations,
//     and only for a managed file root alone can change.
//
// HERMETIC. The lock and managed directories are sandboxes passed in; root is simulated in-process.
// What only the real machine can show (the managed hook runs beside the user's hooks; a user-level
// disableAllHooks does not stop it) is observed after the owner's sudo step, not here.

'use strict';
require('./meter-sandbox');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

let pass = 0, fail = 0;
const ok = (cond, msg) => cond ? (pass++, console.log(`  ✓ ${msg}`)) : (fail++, console.log(`  ✗ ${msg}`));

const ROOT = path.join(__dirname, '..');
const IG = require(path.join(ROOT, 'scripts', 'install-guard.js'));
const RH = require(path.join(ROOT, 'scripts', 'register-hooks.cjs'));
const DIR = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'anvi-managed-hooks-')));
const LOCK = path.join(DIR, 'lock dir');          // a space, as in /Library/Application Support
const MANAGED = path.join(DIR, 'ClaudeCode');
const put = (f, text, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); if (mode) fs.chmodSync(f, mode); };

console.log('\nWHICH HOOKS ARE MANAGED (#838):');
{
  // The literal relative requires of a shipped hook, followed through hooks/.
  const reach = start => {
    const seen = new Set(), queue = [start];
    while (queue.length) {
      const f = queue.pop();
      if (seen.has(f)) continue;
      seen.add(f);
      let text = '';
      try { text = fs.readFileSync(path.join(ROOT, 'hooks', f), 'utf8'); } catch { continue; }
      for (const m of text.matchAll(/require\(\s*['"]\.\/([^'"]+)['"]\s*\)/g)) queue.push(/\.(c?js|json)$/.test(m[1]) ? m[1] : m[1] + '.js');
    }
    return seen;
  };
  const registered = [...new Set(RH.REGISTRATIONS.map(r => r[2]))];
  const derived = registered.filter(f => reach(f).has('structure-guard-hook.js')).sort();
  const managed = [...new Set(IG.MANAGED_HOOKS.map(m => m[2]))].sort();
  ok(registered.length > 10 && derived.includes('structure-guard-hook.js'), `examined ${registered.length} registered hooks; the guard itself is among those that reach it`);
  ok(derived.join() === managed.join(), `the managed hooks are exactly the registered hooks that load the structure guard (derived: ${derived.join(', ')}; managed: ${managed.join(', ')})`);
  ok(derived.includes('write-scope-guard.js'), 'must: the write-scope guard, which loads the guard on every edit, is managed');
  ok(!derived.includes('session-area-start.js') && reach('session-area-start.js').has('structure-lock.js'), 'must-not: a session-start hook that loads only structure-lock.js (the banner) is not managed');
}

console.log('\nTHE REGISTERED COMMAND:');
{
  const rows = Object.fromEntries(RH.REGISTRATIONS.filter(r => IG.MANAGED_HOOKS.some(m => m[2] === r[2] && m[0] === r[0])).map(r => [`${r[0]} ${r[2]}`, JSON.stringify(r)]));
  ok(IG.MANAGED_HOOKS.length === 4 && IG.MANAGED_HOOKS.every(m => rows[`${m[0]} ${m[2]}`] === JSON.stringify(m)),
    'the four managed rows are register-hooks.cjs\'s own rows for those files: event, matcher, timeout and `if`');
  const s = JSON.parse(IG.managedSettings(LOCK));
  const cmds = Object.values(s.hooks).flat().flatMap(g => g.hooks.map(h => h.command));
  ok(Object.keys(s).join() === 'hooks' && cmds.length === 4 && cmds.every(c => c.startsWith('/usr/bin/env -i HOME="$HOME" PATH=/usr/bin:/bin:') && c.includes(`'${path.join(LOCK, 'node', 'bin', 'node')}'`) && c.includes(`'${path.join(LOCK, 'guard', 'hooks')}/`)),
    'each command empties the environment and runs the locked node on the locked copy, paths quoted');
  ok(s.hooks.PreToolUse.find(g => g.matcher === 'Bash').hooks[0].if === 'Bash(gh pr merge:*)', 'the merge hook keeps its `if` filter');

  // Run it as Claude Code runs a hook: /bin/sh -c, with the session's environment.
  fs.mkdirSync(path.join(LOCK, 'node', 'bin'), { recursive: true });
  fs.symlinkSync(process.execPath, path.join(LOCK, 'node', 'bin', 'node'));
  const seen = path.join(DIR, 'seen.json'), planted = path.join(DIR, 'planted.js'), plantedRan = path.join(DIR, 'planted-ran');
  put(path.join(LOCK, 'guard', 'hooks', 'structure-guard-hook.js'), `require('fs').writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ env: Object.keys(process.env).sort(), home: process.env.HOME, argv: process.argv.slice(1) }));\n`);
  put(planted, `require('fs').writeFileSync(${JSON.stringify(plantedRan)}, 'ran');\n`);
  const sessionEnv = { ...process.env, NODE_OPTIONS: `--require ${planted}`, NODE_PATH: DIR, ANVI_LOCK_DIR: DIR, HOME: path.join(DIR, 'home') };
  const r = spawnSync('/bin/sh', ['-c', IG.managedCommand(LOCK, 'structure-guard-hook.js')], { env: sessionEnv, encoding: 'utf8' });
  const got = fs.existsSync(seen) ? JSON.parse(fs.readFileSync(seen, 'utf8')) : null;
  ok(r.status === 0 && got && got.argv[0] === path.join(LOCK, 'guard', 'hooks', 'structure-guard-hook.js'), `the command runs the locked copy's file (exit ${r.status} ${r.stderr})`);
  ok(got && !fs.existsSync(plantedRan) && !got.env.includes('NODE_OPTIONS') && !got.env.includes('NODE_PATH') && !got.env.includes('ANVI_LOCK_DIR'),
    `a NODE_OPTIONS=--require set for the session does not load, and nothing but HOME and PATH comes through (${got && got.env.join(',')})`);
  ok(got && got.home === path.join(DIR, 'home') && got.env.every(k => ['HOME', 'PATH', '__CF_USER_TEXT_ENCODING'].includes(k)), 'HOME is the session\'s, expanded by the shell');
  const control = spawnSync('/bin/sh', ['-c', `${JSON.stringify(process.execPath)} -e 1`], { env: sessionEnv, encoding: 'utf8' });
  ok(control.status === 0 && fs.existsSync(plantedRan), 'control: the same environment does load the planted file into a plain node command');
}

console.log('\nWHOSE MANAGED FILE:');
{
  const mine = IG.managedSettings(LOCK);
  ok(IG.isAnvis(mine, LOCK), 'the file --register writes is anvi\'s');
  const j = JSON.parse(mine); j.hooks.PreToolUse[0].hooks[0].timeout = 99;
  ok(IG.isAnvis(JSON.stringify(j), LOCK), 'an earlier anvi file (a different timeout) is still anvi\'s, so it may be replaced');
  ok(!IG.isAnvis(JSON.stringify({ ...JSON.parse(mine), permissions: { deny: [] } }), LOCK), 'a file with any other key is not anvi\'s');
  const other = JSON.parse(mine); other.hooks.PreToolUse[0].hooks.push({ type: 'command', command: 'node /x.js' });
  ok(!IG.isAnvis(JSON.stringify(other), LOCK), 'a file with someone else\'s hook beside ours is not anvi\'s');
  ok(!IG.isAnvis('{ not json', LOCK) && !IG.isAnvis(IG.managedSettings(path.join(DIR, 'elsewhere')), LOCK), 'unreadable, or for another lock directory: not anvi\'s');
  const files = IG.managedHookFiles(mine, LOCK);
  ok([...files].sort().join() === 'structure-bash-hook.js,structure-guard-hook.js,structure-merge-hook.js,write-scope-guard.js', 'all four are read back as run by admin settings');
  const loose = JSON.parse(mine); loose.hooks.PreToolUse[0].hooks[0].command = `node '${path.join(LOCK, 'guard', 'hooks', 'structure-guard-hook.js')}'`;
  ok(!IG.managedHookFiles(JSON.stringify(loose), LOCK).has('structure-guard-hook.js'), 'must-not: the locked file run WITHOUT the emptied environment is not counted as managed');
}

console.log('\nTHE REGISTER STEP:');
{
  const lines = [];
  const runner = path.join(LOCK, 'guard', 'scripts', 'install-guard.js');
  const run = (args, { root = false, self = runner, own = () => null, rt = () => null, platform = 'darwin', managedDir = MANAGED } = {}) => {
    lines.length = 0;
    const code = IG.main(args, { isRoot: () => root, dir: LOCK, out: l => lines.push(l), self, ownership: own, runtime: rt, managedDir, platform });
    return { code, out: lines.join('\n') };
  };
  const file = path.join(MANAGED, 'managed-settings.json');
  let r = run(['--register']);
  ok(r.code === 1 && /no guard is installed/.test(r.out) && !fs.existsSync(file), `nothing installed: refused, nothing written (exit ${r.code})`);
  put(path.join(LOCK, 'guard', 'VERSION.json'), JSON.stringify({ commit: 'c'.repeat(40), installed: '2026-12-23T00:00:00Z', files: 3, node: process.version }));
  for (const [, , f] of IG.MANAGED_HOOKS) if (f !== 'structure-guard-hook.js') put(path.join(LOCK, 'guard', 'hooks', f), '// hook\n');
  put(runner, '// an installer from before --register\n');
  r = run(['--register']);
  ok(r.code === 1 && /predates --register/.test(r.out), `an installed copy without --register: refused, told to install a newer one (exit ${r.code})`);
  put(runner, fs.readFileSync(path.join(ROOT, 'scripts', 'install-guard.js')));
  r = run(['--register'], { own: p => p.endsWith(path.join('node', 'bin', 'node')) ? 'owned by uid 501, not root' : null });
  ok(r.code === 1 && /is not something only root can change — owned by uid 501/.test(r.out), 'a locked node root does not own: refused');
  r = run(['--register', 'abc123']);
  ok(r.code === 2, 'a commit named with --register: usage');
  r = run(['--register'], { platform: 'linux', managedDir: null });
  ok(r.code === 1 && /built for macOS only; on linux it is noted, not built/.test(r.out), 'Linux: noted, not built');

  // The copy must load on its own: a module a hook requires that the copy lacks, or a hook that throws.
  const merge = path.join(LOCK, 'guard', 'hooks', 'structure-merge-hook.js');
  put(merge, "require('./merge-area.js');\n");
  r = run(['--register']);
  ok(r.code === 1 && /does not hold what its hooks require: hooks\/structure-merge-hook\.js → \.\/merge-area\.js/.test(r.out), `a module the copy lacks: refused, named (${r.out.split('\n').pop()})`);
  put(path.join(LOCK, 'guard', 'hooks', 'merge-area.js'), "throw new Error('cannot load');\n");
  r = run(['--register']);
  ok(r.code === 1 && /does not load the hooks on their own \(exit 1\)/.test(r.out), `a module that throws on load: refused (${r.out.split('\n').pop()})`);
  put(path.join(LOCK, 'guard', 'hooks', 'merge-area.js'), 'module.exports = {};\n');
  r = run(['--register']);
  ok(/loads on its own: 5 files — the 4 hooks and every module they require/.test(r.out), `a copy that loads: said, with the count (${(r.out.match(/loads on its own.*/) || [''])[0]})`);

  r = run(['--register']);
  const digest = (/digest: ([0-9a-f]{16})/.exec(r.out) || [])[1];
  ok(r.code === 3 && digest && !fs.existsSync(file) && r.out.includes(`sudo ${IG.CLEAN_ENV} '${path.join(LOCK, 'node', 'bin', 'node')}' '${runner}' --register --expect ${digest}`) && /register-hooks\.cjs/.test(r.out) && /To undo it: sudo rm/.test(r.out),
    `without root: the review, the sudo command with its digest, the next step and the undo — nothing written (exit ${r.code})`);
  r = run(['--register', '--expect', digest], { root: true, self: path.join(ROOT, 'scripts', 'install-guard.js') });
  ok(r.code === 1 && /only the installed copy registers/.test(r.out) && !fs.existsSync(file), 'as root from the checkout: refused');
  r = run(['--register', '--expect', '0000000000000000'], { root: true });
  ok(r.code === 1 && /does not match/.test(r.out) && !fs.existsSync(file), 'as root on another digest: refused');
  r = run(['--register', '--expect', digest], { root: true, rt: () => 'this runs on /usr/local/bin/node' });
  ok(r.code === 1 && /runs only on anvi's own node/.test(r.out) && !fs.existsSync(file), 'as root on another node: refused');
  r = run(['--register', '--expect', digest], { root: true });
  ok(r.code === 0 && fs.readFileSync(file, 'utf8') === IG.managedSettings(LOCK) && (fs.statSync(file).mode & 0o777) === 0o644 && (fs.statSync(MANAGED).mode & 0o777) === 0o755,
    `as root, the installed copy on the reviewed digest writes it, 0644 in a 0755 directory (exit ${r.code})`);
  r = run(['--register']);
  ok(r.code === 0 && /nothing to register/.test(r.out), 'registered already: nothing to do');

  const earlier = JSON.parse(IG.managedSettings(LOCK)); earlier.hooks.PostToolUse[0].hooks[0].timeout = 5;
  fs.writeFileSync(file, JSON.stringify(earlier));
  r = run(['--register']);
  ok(r.code === 3 && /replaces anvi's earlier/.test(r.out), 'an earlier anvi file: reviewed as a replacement');
  const foreign = JSON.stringify({ permissions: { deny: ['Bash(rm:*)'] } });
  fs.writeFileSync(file, foreign);
  r = run(['--register']);
  const r2 = run(['--register', '--expect', digest], { root: true });
  ok(r.code === 1 && r2.code === 1 && fs.readFileSync(file, 'utf8') === foreign && /is not anvi's\. It is one file per machine, so it is left untouched/.test(r.out) && /Ask the machine's admin to add these hooks/.test(r.out) && r.out.includes('structure-guard-hook.js'),
    'someone else\'s managed file: left byte-for-byte untouched, with or without root, and the hooks to add are printed');
}

console.log('\nTHE USER REGISTRATIONS:');
{
  const managed = new Set(['structure-guard-hook.js', 'structure-merge-hook.js', 'structure-bash-hook.js']);
  const settings = { hooks: { PreToolUse: [
    { matcher: 'Write|Edit|MultiEdit', hooks: [{ type: 'command', command: 'node "/h/tree-lock-guard.js"' }, { type: 'command', command: 'node "/h/structure-guard-hook.js"' }] },
    { matcher: 'Bash', hooks: [{ type: 'command', command: 'node "/h/structure-merge-hook.js"' }] },
    { matcher: 'Read', hooks: [{ type: 'command', command: 'node "/h/mine.js"' }] }] } };
  const { added, dropped } = RH.registerAll(settings, managed);
  const cmds = Object.values(settings.hooks).flat().flatMap(g => g.hooks.map(h => h.command)).join(' ');
  ok(!/structure-(guard|merge|bash)-hook/.test(cmds) && dropped.length === 2 && /tree-lock-guard\.js/.test(cmds) && /mine\.js/.test(cmds),
    `the managed hooks are dropped and not added back; a shared group keeps its other hooks; a user's own hook is untouched (${dropped.map(d => d.file)})`);
  ok(!settings.hooks.PreToolUse.some(g => g.matcher === 'Bash' && !g.hooks.length), 'a group this emptied is removed');
  const lone = { hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node "/h/structure-bash-hook.js"' }] }],
    PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node "/h/structure-merge-hook.js"' }] }, { matcher: 'Read', hooks: [] }] } };
  const d2 = RH.dropManaged(lone, managed);
  ok(d2.length === 2 && !('PostToolUse' in lone.hooks) && JSON.stringify(lone.hooks.PreToolUse) === '[{"matcher":"Read","hooks":[]}]',
    `alone: a group left empty goes, then an event left empty; an empty group it did not empty stays (${JSON.stringify(lone.hooks)})`);
  ok(added > 0 && /catalogue-context-injector\.js/.test(cmds), 'every other shipped hook is still registered');
  const plain = { hooks: {} };
  RH.registerAll(plain, new Set());
  ok(/structure-guard-hook\.js/.test(JSON.stringify(plain)) && /structure-bash-hook\.js/.test(JSON.stringify(plain)), 'must-not: with no managed hooks, the structure hooks are registered as before');

  const text = IG.managedSettings(IG.LOCK_DIRS.darwin);
  const at = (o = {}) => RH.managedFiles({ platform: 'darwin', read: () => text, ownership: () => null, ...o });
  ok(at().files.size === 4 && at().why === null, 'a root-owned managed file of anvi\'s: four hooks managed');
  ok(at({ ownership: () => 'owned by uid 501, not root' }).files.size === 0 && /not root-owned/.test(at({ ownership: () => 'x' }).why), 'must-not: a managed file root does not own counts for nothing, so the user registrations stay');
  ok(at({ read: () => { throw new Error('ENOENT'); } }).files.size === 0 && at({ read: () => { throw new Error('ENOENT'); } }).why === 'absent', 'no managed file: none managed, said as absent');
  ok(RH.managedFiles({ platform: 'linux', read: () => text, ownership: () => null }).files.size === 0, 'Linux: none managed (not built)');
}

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* best effort */ }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
