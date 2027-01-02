// What a structure report's --json file says about where it came from, and how it is written (#841).
//
// A screen that draws the guard's answers reads the file, never the text: the text is reworded as
// the guard learns, and a reader that parses it breaks on the day a sentence changes. Two things
// make the file safe to read where the text is not:
//
// 1. IT SAYS WHICH GUARD ANSWERED. The same design and package judged by two commits of the guard
//    can disagree, so every file names the code that wrote it: the locked copy's VERSION.json when
//    the script runs from the lock (scripts/install-guard.js), else the checkout's commit and
//    whether its hooks/ or scripts/ carry changes that commit does not hold. A commit that cannot be
//    read is said ("unknown", with why), never left out.
//
// 2. IT IS ALWAYS THE ANSWER OF THIS RUN. A run that stops NOT MEASURED writes a file that says so,
//    with the reason. Writing nothing would leave an earlier run's file in place, and a reader would
//    draw that old answer as today's — "could not look" read as whatever was last found. The write
//    goes to a temporary file beside the target and is renamed over it, so a reader never sees half
//    a file.

'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const VERSION = 1;

// The code answering: `dir` is the directory above scripts/ and hooks/ of the running copy.
function guardIdentity(dir = path.join(__dirname, '..')) {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(dir, 'VERSION.json'), 'utf8'));
    if (v && typeof v.commit === 'string') return { from: 'locked copy', dir, commit: v.commit, installed: v.installed || null, digest: v.digest || null };
  } catch { /* not the locked copy */ }
  const git = (...a) => { const r = spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() : null; };
  const commit = git('rev-parse', 'HEAD');
  if (!commit) return { from: 'unknown', dir, commit: null, why: 'no VERSION.json here and not a git checkout' };
  const changed = git('status', '--porcelain', '--', 'hooks', 'scripts');
  return { from: 'checkout', dir, commit, uncommitted: changed === null ? 'unknown' : changed.split('\n').filter(Boolean).length };
}

// The value after --json in argv, read before any other argument is judged, so a run refused for
// its arguments still replaces the file it was asked to write.
function jsonTarget(argv) {
  const i = argv.indexOf('--json');
  const v = i >= 0 ? argv[i + 1] : undefined;
  return v !== undefined && !v.startsWith('--') ? v : null;
}

function writeReport(file, report) {
  const abs = path.resolve(file);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(report, null, 1) + '\n');
  fs.renameSync(tmp, abs);
  return abs;
}

// The file a run that gave no verdict writes.
const notMeasured = (tool, why, instrument = {}) => ({ version: VERSION, tool, status: 'not-measured', why, exit: 2, instrument: { guard: guardIdentity(), date: new Date().toISOString(), ...instrument } });

module.exports = { VERSION, guardIdentity, jsonTarget, writeReport, notMeasured };
