#!/usr/bin/env node
// ownership-index.js — who loads, writes, defines and calls what, resolved by the project's own
// type checker (#647, spike). A plan-time tool: no hook runs it, and no edit is refused on it (--plan
// refuses a plan's placement table, at plan time, before any file is written).
//
// WHAT IT IS FOR. The import graph says which component imports a library; it cannot say who
// LOADS sounds, who WRITES a piece of module state, or who CALLS a registry's register door. Those
// are the facts a ledger of owners needs beyond libraries (state, syntax, registry, door), and
// the facts a "second home" is made of. This reads them from the TypeScript program, so a call is
// resolved to the symbol it reaches, through aliases, re-exports and destructuring — not matched
// by name.
//
// THE EXTRACTOR IS THE MEASURED PROJECT'S OWN TYPESCRIPT, 5.x only, resolved from the package
// (or `--typescript <dir>`), as the edit-time graph builder resolves it. Anything else is NOT
// MEASURED. anvi adds no dependency.
//
// FOUR AXES, each with the predicate it runs:
//   · PACKAGE MEMBERS. Every binding of a package — a named, default or namespace import; an
//     `await import('pkg')` assigned to a name; a name destructured from `Promise.all([import(…),
//     …])` by position; the parameter of `import('pkg').then(m => …)`; a `const x = <binding>`
//     alias; `const { m } = <binding>` — followed BY SYMBOL from the import expression, so a value
//     typed `any` is still traced. Each member read on it (`wa.loadBuffer`, `(m as any).samples`)
//     is a use at that site: a call, or a reference (handed on as a value, which is still where
//     the member was taken).
//   · STATE WRITERS. Module-level `let` bindings, and module-level `const` containers (new Map,
//     Set, WeakMap, WeakSet, Array; an array or object literal). A write is an assignment, `++`/
//     `--`, a mutating method call (MUTATORS), a property or element assignment, or `delete`. The
//     writer is the enclosing function; references in other files are found through the import's
//     alias, so an exported state's writers everywhere are counted.
//   · DEFINITIONS BY NAME. Function declarations and `const name = (…) =>`/`function` with a body,
//     outside declaration files.
//   · CALLERS OF EVERY EXPORT of a named file, resolved through re-exports.
//
// "COULD NOT LOOK" IS NEVER "NONE". A binding that escapes (returned, passed as an argument,
// stored in a field) cannot be followed, and a member read with a computed key cannot be named:
// each is counted where it happens. A call of a queried member name on a value typed `any` that is
// no traced binding is listed as COULD NOT TELL beside the answer. An answer of zero homes over a
// non-zero count of either prints COULD NOT LOOK.
//
// Usage:
//   node scripts/ownership-index.js --design <design.json> --package <dir> [--typescript <dir>]
//     [--load <pkg>#<member>[,<member>…]]...   components whose code reaches these members
//     [--state <file>#<name>]...               writers of a module-level state
//     [--define <name>]...                     where a function of that name is defined
//     [--callers <file>]...                    callers of every export of that file
//     [--owners <component>]                   the ownership map of one area (#650): who writes each state it
//                                              declares and each state elsewhere it writes, who wraps each
//                                              library it uses, who calls each syntax row it owns or calls;
//                                              the ledger's owner beside each, a SECOND HOME wherever two
//                                              components hold one, and what could not be told beside each
//     [--findings]                             every state written from two or more components, and every
//                                              top-level function name defined in two or more (duplication)
//     [--refresh <file>]                       rebuild once reusing the program, and time it
//     [--signatures <file>]...                 that file's signature vector under each view (#647)
//     [--placement-reading]                    each file's distance to every prior, per view, with denominators
//     [--syntax <pkg>#<member>]...             call sites of that package member by component (a RULING input:
//                                              the member is named by the owner, never detected by name)
//     [--project <name> | --settings <file>]   the numbers signatures are judged by (#740); none = defaults
//     [--task <task.json>] [--task-resources <id>[,<id>…]]... [--task-files <file>[,<file>…]]...
//                                              PLACE the task (#723, scripts/place.js): distances per owner and
//                                              view, one of four outcomes, the door named for a split
//     [--leave-one-out]                        each ruled job held out and placed; recovery k of n against the
//                                              ruled floor, "underpowered, k of n" below its minimum job count
//     [--blend]                                each pair of nearest owners: a blended task must answer "split"
//     --placement [--since <iso>] [--state-dir <dir>]   how far edits departed from plans (#650): notices per
//                                              session (#649), the share of new exports placed by the plan when first
//                                              written, the share of "new" verdicts that carried a reason. Needs only
//                                              --package; reads the guard's state dir, no TypeScript
//     [--plan <PLAN.md>]                       check the plan's placement table (#648, hooks/plan-placement.js):
//                                              each job's verdict and home confirmed against the code and the
//                                              ledger; per-job candidates HELD below the leave-one-out floor. Records the
//                                              plan as the session's plan in force (#649), keyed by --session, else
//                                              CLAUDE_CODE_SESSION_ID; the edit hook reads it (hooks/plan-placement.js)
//   A design carrying "scratch": "<why>" holds rows that are NOT rulings; every line printed says so.
//   Signature vectors are built in scripts/signature-vectors.js from this index; see its header.
//     [--json <out.json>]                      the whole index, with a `ledgerFacts` section (below). It goes
//                                              with --plan, --owners and --placement too (#841): each writes its
//                                              section, beside `status` and an instrument that names the guard's
//                                              own commit (scripts/report-json.js). A run that stops NOT MEASURED
//                                              writes a file saying so, and why — never nothing, which would
//                                              leave an earlier run's answer in place
//
// LEDGER FACTS (#710, ledger v1). With --json the index always writes `ledgerFacts`, the facts
// scripts/ownership-ledger.js --index proposes state, registry, door and syntax rows from:
//   states      every module state: { id, file, name, kind, component, writers: { component:
//               [file#fn] }, writerFiles, readers: { component: count }, readerFiles, escapes }
//   exports     every export DECLARED in its file and referenced from another corpus file:
//               { id, file, name, component, callers: { component: count }, callerFiles,
//               writesStates: [state id], passthroughFile, typeOnly (an interface or type alias: no value) }. A write counts for an export when it
//               lies inside the export's own declaration (a nested closure included; a private
//               helper it calls is not — so a door through a helper reads as no door, never as a
//               false one). Callers through a barrel are the origin's callers: references resolve
//               to the declared symbol. Re-exports are counted apart (`reexports`), never doors.
//   packages    per package: member uses by component, so a library row can name second homes
//   syntax      per --syntax query: call and reference sites by component, and the could-not-tell
//   definitions per --define name: defining sites by component, package members of that name apart
//   touches     every corpus file: { file, component, passthrough, direct: [feature] } — the
//               resources it touches ITSELF, by the signatures' predicate (signature-vectors.js
//               eachDirect): lib:/member: of a package, writes:/reads: of a module state. The
//               coupling table reads its smells from these (#722).
//
// Exit: 0 report printed · 1 the plan's placement table was REFUSED (--plan) · 3 the table had rows
//       that could not be looked at, and none refused (--plan) · 2 NOT MEASURED (no TypeScript 5, an unreadable input, a design the
//       guard cannot judge against, an empty corpus).

'use strict';

const fs = require('fs');
const path = require('path');
const R = require('../hooks/structure-rules.js');
const S = require('../hooks/structure-graph.js');
const PS = require('./project-settings.js');
const SV = require('./signature-vectors.js');
const PL = require('./place.js');
const PP = require('../hooks/plan-placement.js');
const RJ = require('./report-json.js');

const MUTATORS = new Set(['set', 'delete', 'add', 'clear', 'push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin']);
const CONTAINERS = new Set(['Map', 'Set', 'WeakMap', 'WeakSet', 'Array']);
const REPEATABLE = new Set(['load', 'state', 'define', 'callers', 'signatures', 'syntax', 'task-resources', 'task-files']);
const FLAGS = new Set(['design', 'package', 'typescript', 'load', 'state', 'define', 'callers', 'findings', 'refresh', 'json', 'signatures', 'placement-reading', 'project', 'settings', 'syntax', 'owners', 'plan', 'session',
  'placement', 'since', 'state-dir', 'task', 'task-resources', 'task-files', 'leave-one-out', 'blend']);
const BOOLEAN = new Set(['findings', 'placement-reading', 'leave-one-out', 'blend', 'placement']);

function loadTypeScript(pkgDir, explicit) {
  let p;
  try { p = require.resolve('typescript', { paths: [explicit ? path.resolve(explicit) : pkgDir] }); }
  catch { return { notMeasured: `no TypeScript resolvable from ${explicit || pkgDir}` }; }
  const ts = require(p);
  if (parseInt(String(ts.version).split('.')[0], 10) !== 5) return { notMeasured: `TypeScript ${ts.version} — only 5.x is read` };
  return { ts, from: p };
}

// The program: the package's tsconfig when it has one, else plain JavaScript reading.
// A host that hands back the parsed file it already has when the file on disk has not moved
// (mtime and size), so a refresh re-parses only what changed. The type checker still re-binds the
// whole program: reuse saves parsing, not checking.
function cachingHost(ts, options, cache) {
  const host = ts.createCompilerHost(options);
  if (!cache) return host;
  const get = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, lang, onError, fresh) => {
    let st = null; try { st = fs.statSync(fileName); } catch { st = null; }
    const hit = cache.get(fileName);
    if (st && hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.sf;
    const sf = get(fileName, lang, onError, fresh);
    if (sf && st) cache.set(fileName, { mtimeMs: st.mtimeMs, size: st.size, sf });
    return sf;
  };
  return host;
}

function makeProgram(ts, pkgDir, rootFiles, oldProgram, cache) {
  const cfg = path.join(pkgDir, 'tsconfig.json');
  if (fs.existsSync(cfg)) {
    const parsed = ts.getParsedCommandLineOfConfigFile(cfg, {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} });
    if (!parsed) return { notMeasured: `cannot read ${cfg}` };
    const names = [...new Set([...parsed.fileNames, ...rootFiles])];
    const options = { ...parsed.options, noEmit: true };
    return { program: ts.createProgram({ rootNames: names, options, oldProgram, host: cachingHost(ts, options, cache) }), config: cfg };
  }
  const options = { allowJs: true, checkJs: false, noEmit: true, target: ts.ScriptTarget.Latest, module: ts.ModuleKind.CommonJS,
    moduleResolution: ts.ModuleResolutionKind.Node10, esModuleInterop: true };
  return { program: ts.createProgram({ rootNames: rootFiles, options, oldProgram, host: cachingHost(ts, options, cache) }), config: null };
}

function build({ ts, pkgDir, design, oldProgram, cache }) {
  const root = design.root ? String(design.root).replace(/\/+$/, '') + '/' : '';
  const corpusRel = S.listCorpus(pkgDir, design).filter(r => /\.[cm]?[jt]sx?$/.test(r) && !/\.d\.[cm]?ts$/.test(r));
  const corpusAbs = corpusRel.map(r => path.join(pkgDir, r));
  const made = makeProgram(ts, pkgDir, corpusAbs, oldProgram, cache);
  if (made.notMeasured) return made;
  const { program } = made;
  const checker = program.getTypeChecker();
  const of = R.componentOf(design, root);
  const relOf = f => path.relative(pkgDir, f).split(path.sep).join('/');
  const inCorpus = new Set(corpusRel);
  const files = program.getSourceFiles().filter(sf => inCorpus.has(relOf(sf.fileName)));
  const compOf = sf => of(relOf(sf.fileName)) || '(unmapped)';

  const unwrap = n => {
    while (n.parent && (ts.isParenthesizedExpression(n.parent) || ts.isAsExpression(n.parent) || ts.isNonNullExpression(n.parent) ||
      ts.isTypeAssertionExpression(n.parent) || (ts.isSatisfiesExpression && ts.isSatisfiesExpression(n.parent)) ||
      ts.isAwaitExpression(n.parent)) && n.parent.expression === n) n = n.parent;
    return n;
  };
  const strip = e => {
    while (e && (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isTypeAssertionExpression(e) ||
      (ts.isSatisfiesExpression && ts.isSatisfiesExpression(e)) || ts.isAwaitExpression(e))) e = e.expression;
    return e;
  };
  const resolve = sym => (sym && (sym.flags & ts.SymbolFlags.Alias)) ? (() => { try { return checker.getAliasedSymbol(sym); } catch { return sym; } })() : sym;
  const site = (sf, node) => { const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf)); return `${relOf(sf.fileName)}:${line + 1}`; };
  const enclosing = node => {
    for (let n = node.parent; n; n = n.parent) {
      if (ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isGetAccessor(n) || ts.isSetAccessor(n) || ts.isConstructorDeclaration(n))
        return (n.name && n.name.getText()) || 'constructor';
      if ((ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && n.parent && ts.isVariableDeclaration(n.parent) && ts.isIdentifier(n.parent.name))
        return n.parent.name.text;
      if ((ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && n.parent && ts.isPropertyAssignment(n.parent)) return n.parent.name.getText();
    }
    return '(module)';
  };
  const isImportSyntax = n => { for (let p = n.parent; p; p = p.parent) { if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isImportEqualsDeclaration(p)) return true; if (ts.isStatement(p)) return false; } return false; };
  const isDeclName = id => id.parent && id.parent.name === id && (ts.isVariableDeclaration(id.parent) || ts.isFunctionDeclaration(id.parent) ||
    ts.isParameter(id.parent) || ts.isBindingElement(id.parent) || ts.isClassDeclaration(id.parent) || ts.isPropertyAssignment(id.parent) ||
    ts.isMethodDeclaration(id.parent) || ts.isPropertyDeclaration(id.parent) || ts.isPropertySignature(id.parent) || ts.isMethodSignature(id.parent) ||
    ts.isInterfaceDeclaration(id.parent) || ts.isTypeAliasDeclaration(id.parent) || ts.isEnumDeclaration(id.parent) || ts.isFunctionExpression(id.parent));

  const inTypePosition = id => { for (let q = id.parent; q; q = q.parent) { if (ts.isTypeNode(q) || ts.isTypeQueryNode(q) || ts.isHeritageClause(q)) return true; if (ts.isExpression(q) || ts.isStatement(q)) return false; } return false; };
  const isCallee = id => {
    let x = id;
    if (x.parent && ts.isPropertyAccessExpression(x.parent) && x.parent.name === x) x = x.parent;
    x = unwrap(x);
    return !!(x.parent && (ts.isCallExpression(x.parent) || ts.isNewExpression(x.parent)) && x.parent.expression === x);
  };
  const TYPE_DECL = d => ts.isInterfaceDeclaration(d) || ts.isTypeAliasDeclaration(d) || ts.isClassDeclaration(d) || ts.isEnumDeclaration(d);
  const FN_DECL = d => ts.isFunctionDeclaration(d) || ts.isMethodDeclaration(d) || ts.isClassDeclaration(d) ||
    (ts.isVariableDeclaration(d) && d.initializer && (ts.isArrowFunction(strip(d.initializer)) || ts.isFunctionExpression(strip(d.initializer))));

  // ── one pass: every reference, by the symbol it reaches ────────────────────────────────────
  // Beside the symbol index, the same pass records each reference that crosses into another
  // corpus file (#647, signature vectors): a TYPE used (a type position resolving to an
  // interface, type alias, class or enum declared elsewhere), a CALL (a callee resolving to a
  // function, method or class declared elsewhere), or any other VALUE read. Each carries the
  // calling function, so a resource reached through another file's function can be weighed as
  // reached through a door, not touched.
  // A door is an export of its file: the module's own export symbols, resolved through aliases,
  // so a property of an exported type (`s.name`) is not mistaken for one.
  const exportSets = new Map();
  const exportsOfFile = dsf => {
    if (!exportSets.has(dsf)) {
      const m = (() => { try { return checker.getSymbolAtLocation(dsf) || dsf.symbol; } catch { return null; } })();
      let es = []; try { es = m ? checker.getExportsOfModule(m).map(resolve) : []; } catch { es = []; }
      exportSets.set(dsf, new Set(es));
    }
    return exportSets.get(dsf);
  };
  const refs = new Map();          // symbol -> [{ id, sf }]
  const crossRefs = [];            // { from, fromComp, fromFn, to, toComp, name, kind: type|call|value, exported }
  const declNames = new Map();     // file -> [identifier declared in it]
  let identifiers = 0;
  for (const sf of files) {
    const fromRel = relOf(sf.fileName), names = [];
    declNames.set(fromRel, names);
    const visit = n => {
      if (ts.isIdentifier(n) && isDeclName(n)) names.push(n.text);
      // The name after a dot is indexed too: `R.loadGraph(…)` on a CommonJS require or an
      // `import * as R` is a caller of the export `loadGraph`, and skipping it would read every
      // such caller as none.
      if (ts.isIdentifier(n) && !isDeclName(n) && !isImportSyntax(n)) {
        identifiers++;
        let sym = null;
        try { sym = ts.isShorthandPropertyAssignment(n.parent) && n.parent.name === n ? checker.getShorthandAssignmentValueSymbol(n.parent) : checker.getSymbolAtLocation(n); } catch { sym = null; }
        // Indexed under the symbol it reaches AND, for an import, under the local alias: a package
        // the program cannot resolve (an archive has no node_modules) resolves every alias to one
        // shared "unknown" symbol, so the alias is the only key that tells two imports apart.
        const target = resolve(sym);
        for (const k of new Set([sym, target])) if (k) { if (!refs.has(k)) refs.set(k, []); refs.get(k).push({ id: n, sf }); }
        const decl = target && target.declarations && target.declarations[0];
        const dsf = decl && decl.getSourceFile();
        if (dsf && dsf !== sf && inCorpus.has(relOf(dsf.fileName))) {
          const typePos = inTypePosition(n);
          const kind = typePos ? (TYPE_DECL(decl) ? 'type' : null) : (isCallee(n) && FN_DECL(decl) ? 'call' : 'value');
          if (kind) crossRefs.push({ from: fromRel, fromComp: compOf(sf), fromFn: enclosing(n), to: relOf(dsf.fileName), toComp: compOf(dsf), name: target.name, kind,
            exported: exportsOfFile(dsf).has(target), isClass: ts.isClassDeclaration(decl) });
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  const symOfDecl = name => { try { return checker.getSymbolAtLocation(name); } catch { return null; } };
  // Re-exports: a barrel that hands an export on is not a caller, but an export with no caller and
  // a re-export is public surface, not dead code. Counted apart so "0 references" says which.
  const reexportedBy = new Map();  // symbol -> Set<file>
  const noteReexport = (target, sf) => { if (!target) return; if (!reexportedBy.has(target)) reexportedBy.set(target, new Set()); reexportedBy.get(target).add(relOf(sf.fileName)); };
  for (const sf of files) for (const st of sf.statements) {
    if (!ts.isExportDeclaration(st)) continue;
    if (st.exportClause && ts.isNamedExports(st.exportClause)) {
      for (const el of st.exportClause.elements) { let sy = null; try { sy = checker.getExportSpecifierLocalTargetSymbol(el) || checker.getSymbolAtLocation(el.name); } catch { sy = null; } noteReexport(resolve(sy), sf); }
    } else if (!st.exportClause && st.moduleSpecifier) {
      let m = null; try { m = checker.getSymbolAtLocation(st.moduleSpecifier); } catch { m = null; }
      if (m) for (const e of checker.getExportsOfModule(m)) noteReexport(resolve(e), sf);
    }
  }

  // ── axis 1: package members ───────────────────────────────────────────────────────────────
  const bindings = new Map();      // symbol -> { pkg, member|null, site }
  const uses = [];                 // { pkg, member, kind, file, component, site, fn }
  const escapes = [];              // { pkg, site, why }
  const unbound = [];              // dynamic imports not bound to a name we can follow
  const bind = (nameNode, pkg, member, sf) => {
    const s = symOfDecl(nameNode);
    if (s && !bindings.has(s)) { bindings.set(s, { pkg, member, site: site(sf, nameNode), component: compOf(sf) }); return s; }
    return null;
  };
  const isImportCall = e => { e = strip(e); return e && ts.isCallExpression(e) && e.expression.kind === ts.SyntaxKind.ImportKeyword && e.arguments.length === 1 && ts.isStringLiteralLike(e.arguments[0]) && R.packageOf(e.arguments[0].text) ? R.packageOf(e.arguments[0].text) : null; };
  for (const sf of files) {
    for (const st of sf.statements) {
      if (!ts.isImportDeclaration(st) || !ts.isStringLiteralLike(st.moduleSpecifier)) continue;
      const pkg = R.packageOf(st.moduleSpecifier.text);
      const c = st.importClause;
      if (!pkg || !c || c.isTypeOnly) continue;
      if (c.name) bind(c.name, pkg, 'default', sf);
      if (c.namedBindings && ts.isNamespaceImport(c.namedBindings)) bind(c.namedBindings.name, pkg, null, sf);
      if (c.namedBindings && ts.isNamedImports(c.namedBindings))
        for (const el of c.namedBindings.elements) if (!el.isTypeOnly) bind(el.name, pkg, (el.propertyName || el.name).text, sf);
    }
    // Dynamic imports: bound by position, by name, or by a `.then` parameter. CommonJS `require`
    // of a package is bound the same way: a name, a destructured name, or a member read in place.
    const visit = n => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'require' && n.arguments.length === 1 &&
          ts.isStringLiteralLike(n.arguments[0]) && R.packageOf(n.arguments[0].text)) {
        const rpkg = R.packageOf(n.arguments[0].text);
        const up = unwrap(n), p = up.parent;
        if (p && ts.isVariableDeclaration(p) && p.initializer === up && ts.isIdentifier(p.name)) bind(p.name, rpkg, null, sf);
        else if (p && ts.isVariableDeclaration(p) && p.initializer === up && ts.isObjectBindingPattern(p.name)) {
          for (const el of p.name.elements) if (ts.isIdentifier(el.name)) bind(el.name, rpkg, (el.propertyName || el.name).getText(), sf);
        } else if (p && ts.isPropertyAccessExpression(p) && p.expression === up) {
          const outer = unwrap(p);
          const call = outer.parent && ts.isCallExpression(outer.parent) && outer.parent.expression === outer;
          if (!call && outer.parent && ts.isVariableDeclaration(outer.parent) && outer.parent.initializer === outer && ts.isIdentifier(outer.parent.name))
            bind(outer.parent.name, rpkg, p.name.text, sf);
          else uses.push({ pkg: rpkg, member: p.name.text, kind: call ? 'call' : 'ref', file: relOf(sf.fileName), component: compOf(sf), site: site(sf, n), fn: enclosing(n) });
        } else unbound.push({ pkg: rpkg, site: site(sf, n) });
      }
      const pkg = ts.isCallExpression(n) ? isImportCall(n) : null;
      if (pkg) {
        let bound = false;
        const up = unwrap(n);
        const p = up.parent;
        if (p && ts.isVariableDeclaration(p) && p.initializer === up && ts.isIdentifier(p.name)) bound = !!bind(p.name, pkg, null, sf) || true;
        else if (p && ts.isVariableDeclaration(p) && p.initializer === up && ts.isObjectBindingPattern(p.name)) {
          for (const el of p.name.elements) if (ts.isIdentifier(el.name)) bind(el.name, pkg, (el.propertyName || el.name).getText(), sf);
          bound = true;
        } else if (p && ts.isPropertyAccessExpression(p) && p.name.text === 'then' && ts.isCallExpression(p.parent) && p.parent.arguments[0] &&
                   (ts.isArrowFunction(p.parent.arguments[0]) || ts.isFunctionExpression(p.parent.arguments[0])) && p.parent.arguments[0].parameters[0] &&
                   ts.isIdentifier(p.parent.arguments[0].parameters[0].name)) {
          bind(p.parent.arguments[0].parameters[0].name, pkg, null, sf); bound = true;
        } else if (p && ts.isArrayLiteralExpression(p)) {
          // Promise.all([import(a), import(b)]) destructured by position, possibly through a wrapper call.
          const idx = p.elements.indexOf(up);
          let decl = p;
          while (decl && !ts.isVariableDeclaration(decl) && !ts.isStatement(decl)) decl = decl.parent;
          if (decl && ts.isVariableDeclaration(decl) && ts.isArrayBindingPattern(decl.name)) {
            const el = decl.name.elements[idx];
            const alls = []; const find = x => { if (ts.isArrayLiteralExpression(x) && x.elements.some(e => isImportCall(e))) alls.push(x); ts.forEachChild(x, find); };
            find(decl.initializer);
            if (alls.length === 1 && el && ts.isBindingElement(el) && ts.isIdentifier(el.name)) { bind(el.name, pkg, null, sf); bound = true; }
          }
        }
        if (!bound) unbound.push({ pkg, site: site(sf, n) });
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  let followedIntoParameter = 0;   // bindings handed to a resolved corpus function, followed into its parameter
  // Follow every binding through its references; aliases and destructuring add bindings, so loop.
  const done = new Set();
  for (let pass = 0; pass < 10; pass++) {
    const todo = [...bindings.keys()].filter(s => !done.has(s));
    if (!todo.length) break;
    for (const s of todo) {
      done.add(s);
      const b = bindings.get(s);
      for (const { id, sf } of refs.get(s) || []) {
        const n = unwrap(id);
        const p = n.parent;
        const at = { file: relOf(sf.fileName), component: compOf(sf), site: site(sf, id), fn: enclosing(id) };
        const typePos = (() => { for (let q = id.parent; q; q = q.parent) { if (ts.isTypeNode(q) || ts.isTypeQueryNode(q)) return true; if (ts.isExpression(q) || ts.isStatement(q)) return false; } return false; })();
        if (typePos) continue;
        if (b.member !== null) {                                   // a named member binding
          const callee = p && ts.isCallExpression(p) && p.expression === n;
          if (p && ts.isVariableDeclaration(p) && p.initializer === n && ts.isIdentifier(p.name)) { bind(p.name, b.pkg, b.member, sf); continue; }
          uses.push({ pkg: b.pkg, member: b.member, kind: callee ? 'call' : 'ref', ...at });
          continue;
        }
        if (p && ts.isPropertyAccessExpression(p) && p.expression === n) {
          const outer = unwrap(p);
          const call = outer.parent && ts.isCallExpression(outer.parent) && outer.parent.expression === outer;
          if (!call && outer.parent && ts.isVariableDeclaration(outer.parent) && outer.parent.initializer === outer && ts.isIdentifier(outer.parent.name)) {
            bind(outer.parent.name, b.pkg, p.name.text, sf); continue;
          }
          uses.push({ pkg: b.pkg, member: p.name.text, kind: call ? 'call' : 'ref', ...at });
        } else if (p && ts.isElementAccessExpression(p) && p.expression === n) {
          if (ts.isStringLiteralLike(p.argumentExpression)) uses.push({ pkg: b.pkg, member: p.argumentExpression.text, kind: 'ref', ...at });
          else escapes.push({ pkg: b.pkg, site: at.site, why: 'member read with a computed key' });
        } else if (p && ts.isVariableDeclaration(p) && p.initializer === n) {
          if (ts.isIdentifier(p.name)) bind(p.name, b.pkg, null, sf);
          else if (ts.isObjectBindingPattern(p.name)) for (const el of p.name.elements) { if (ts.isIdentifier(el.name)) bind(el.name, b.pkg, (el.propertyName || el.name).getText(), sf); }
          else escapes.push({ pkg: b.pkg, site: at.site, why: 'destructured in a shape not followed' });
        } else if (p && ts.isCallExpression(p) && p.arguments.indexOf(n) >= 0 && (() => {
          // Handed to a function the checker resolves to a corpus declaration: follow the binding
          // into the parameter at the same position (`this.deps(wa)` → `deps(wa: any) { wa.x }`).
          // A rest parameter, a destructured parameter, a declaration with no body (`declare
          // function use(v)`: the code that runs is elsewhere) or an unresolved callee stays an escape.
          const idx = p.arguments.indexOf(n);
          const calleeNode = ts.isPropertyAccessExpression(p.expression) ? p.expression.name : p.expression;
          let cs = null; try { cs = resolve(checker.getSymbolAtLocation(calleeNode)); } catch { cs = null; }
          const d = cs && cs.declarations && cs.declarations.find(x => x.parameters || (ts.isVariableDeclaration(x) && x.initializer));
          const fn = d && (d.parameters ? d : (ts.isArrowFunction(strip(d.initializer)) || ts.isFunctionExpression(strip(d.initializer)) ? strip(d.initializer) : null));
          const dsf = fn && fn.getSourceFile();
          const param = fn && fn.parameters[idx];
          if (!param || !fn.body || param.dotDotDotToken || !ts.isIdentifier(param.name) || !inCorpus.has(relOf(dsf.fileName))) return false;
          bind(param.name, b.pkg, b.member, dsf);
          return true;
        })()) {
          followedIntoParameter++;
        } else {
          escapes.push({ pkg: b.pkg, site: at.site, why: p ? `handed on (${ts.SyntaxKind[p.kind]})` : 'handed on' });
        }
      }
    }
  }

  // ── axis 2: module-level state and its writers ─────────────────────────────────────────────
  const states = [];               // { file, name, kind, component, writes: [], reads, escapes: [] }
  for (const sf of files) {
    for (const st of sf.statements) {
      if (!ts.isVariableStatement(st)) continue;
      const isLet = !(st.declarationList.flags & ts.NodeFlags.Const);
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name)) continue;
        const init = strip(d.initializer);
        const container = init && ((ts.isNewExpression(init) && ts.isIdentifier(init.expression) && CONTAINERS.has(init.expression.text)) ||
          ts.isArrayLiteralExpression(init) || ts.isObjectLiteralExpression(init));
        if (!isLet && !container) continue;
        if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) continue;
        const sym = symOfDecl(d.name);
        if (!sym) continue;
        const st0 = { file: relOf(sf.fileName), name: d.name.text, kind: isLet ? 'let' : 'container', component: compOf(sf), writes: [], reads: 0, escapes: [], readers: {} };
        for (const { id, sf: rsf } of refs.get(sym) || []) {
          const n = unwrap(id);
          const p = n.parent;
          const at = { file: relOf(rsf.fileName), component: compOf(rsf), site: site(rsf, id), fn: enclosing(id) };
          const assignLeft = x => x.parent && ts.isBinaryExpression(x.parent) && x.parent.left === x &&
            x.parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && x.parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
          const incdec = x => x.parent && (ts.isPrefixUnaryExpression(x.parent) || ts.isPostfixUnaryExpression(x.parent)) &&
            (x.parent.operator === ts.SyntaxKind.PlusPlusToken || x.parent.operator === ts.SyntaxKind.MinusMinusToken);
          if (assignLeft(n) || incdec(n)) { st0.writes.push({ how: 'assign', ...at }); continue; }
          if (p && (ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === n) {
            const outer = unwrap(p);
            const name = ts.isPropertyAccessExpression(p) ? p.name.text : (ts.isStringLiteralLike(p.argumentExpression) ? p.argumentExpression.text : null);
            if (outer.parent && ts.isCallExpression(outer.parent) && outer.parent.expression === outer && name && MUTATORS.has(name)) { st0.writes.push({ how: name, ...at }); continue; }
            if (assignLeft(outer) || incdec(outer) || (outer.parent && ts.isDeleteExpression(outer.parent))) { st0.writes.push({ how: 'member', ...at }); continue; }
            st0.reads++; continue;
          }
          if (p && (ts.isReturnStatement(p) || ts.isCallExpression(p) && p.arguments.includes(n) || ts.isVariableDeclaration(p) && p.initializer === n ||
                    ts.isPropertyAssignment(p) && p.initializer === n || ts.isShorthandPropertyAssignment(p) || ts.isArrayLiteralExpression(p) ||
                    ts.isBinaryExpression(p) && p.right === n && p.operatorToken.kind === ts.SyntaxKind.EqualsToken || ts.isSpreadElement(p))) {
            if (!isLet || container) st0.escapes.push({ ...at }); else st0.reads++;
            continue;
          }
          st0.reads++;
        }
        // Who reads it, by file: every reference that is not a write (an escape included — the
        // state left through that file). Needed for the "states read" feature; derived from the
        // same classification, so a reader here is exactly a reference not counted as a write.
        const writeSites = new Set(st0.writes.map(w => w.site));
        for (const { id, sf: rsf } of refs.get(sym) || []) {
          const at = site(rsf, id);
          if (writeSites.has(at)) continue;
          const f = relOf(rsf.fileName);
          st0.readers[f] = (st0.readers[f] || 0) + 1;
        }
        states.push(st0);
      }
    }
  }

  // ── axis 3: definitions by name; axis 4 is answered from `refs` on demand ──────────────────
  const definitions = new Map();   // name -> [{ file, component, site }]
  for (const sf of files) {
    const visit = n => {
      let name = null;
      if (ts.isFunctionDeclaration(n) && n.name && n.body) name = n.name.text;
      else if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isArrowFunction(strip(n.initializer)) || ts.isFunctionExpression(strip(n.initializer)))) name = n.name.text;
      // Top level: a statement of the file itself, not a helper nested in a function. The duplication
      // reading (--findings) counts these alone: a helper copied instead of imported lands at the top
      // level, and nested handlers (`onClick`, `render`) share names without being copies.
      const topLevel = ts.isFunctionDeclaration(n) ? n.parent === sf
        : !!(n.parent && n.parent.parent && ts.isVariableStatement(n.parent.parent) && n.parent.parent.parent === sf);
      if (name) { if (!definitions.has(name)) definitions.set(name, []); definitions.get(name).push({ file: relOf(sf.fileName), component: compOf(sf), site: site(sf, n), topLevel }); }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }

  // Calls of a member name on a value typed `any` that no traced binding explains: the
  // could-not-tell sites for a package query. Computed once per name asked.
  const traced = new Set(uses.map(u => u.site + '|' + u.member));
  const anyCallsOf = memberNames => {
    const out = [];
    for (const sf of files) {
      const visit = n => {
        if (ts.isCallExpression(n)) {
          const callee = strip(n.expression);
          if (ts.isPropertyAccessExpression(callee) && memberNames.has(callee.name.text)) {
            const at = site(sf, callee.name);
            const objSite = site(sf, strip(callee.expression));
            let t = null; try { t = checker.getTypeAtLocation(callee.expression); } catch { t = null; }
            if (t && (t.flags & ts.TypeFlags.Any) && !traced.has(objSite + '|' + callee.name.text) && !traced.has(at + '|' + callee.name.text))
              out.push({ member: callee.name.text, site: objSite, file: relOf(sf.fileName), component: compOf(sf), text: callee.getText(sf).slice(0, 60) });
          }
        }
        ts.forEachChild(n, visit);
      };
      visit(sf);
    }
    return out;
  };

  // A module object of a corpus file (`const R = require('./x')`, `import * as R from './x'`):
  // `R.name` is already a reference; `const { name } = R` (or `= require('./x')`) is followed by
  // mapping the local name to the export; anything else that hands the module object on (a
  // spread, an argument, a re-export through an object) is counted per file, because callers
  // reached through it cannot be followed.
  const viaDestructure = new Map();   // "<rel>|<export>" -> [local symbol]
  const handedOn = new Map();         // rel -> count
  const opts = program.getCompilerOptions();
  const host = ts.createCompilerHost(opts);
  const targetOf = (spec, sf) => { try { const r = ts.resolveModuleName(spec, sf.fileName, opts, host).resolvedModule; return r ? relOf(r.resolvedFileName) : null; } catch { return null; } };
  const mapPattern = (pat, rel, sf) => {
    for (const el of pat.elements) {
      if (!ts.isIdentifier(el.name) || el.dotDotDotToken) { handedOn.set(rel, (handedOn.get(rel) || 0) + 1); continue; }
      const local = symOfDecl(el.name); const k = `${rel}|${(el.propertyName || el.name).getText()}`;
      if (local) { if (!viaDestructure.has(k)) viaDestructure.set(k, []); viaDestructure.get(k).push(local); }
    }
  };
  const computedLoads = [];          // require(x) / import(x) with a non-literal argument
  for (const sf of files) {
    const visit = n => {
      if (ts.isCallExpression(n) && n.arguments.length >= 1 && !ts.isStringLiteralLike(n.arguments[0]) &&
          ((ts.isIdentifier(n.expression) && n.expression.text === 'require') || n.expression.kind === ts.SyntaxKind.ImportKeyword))
        computedLoads.push({ site: site(sf, n), component: compOf(sf) });
      let spec = null, holder = null;
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'require' && n.arguments.length === 1 && ts.isStringLiteralLike(n.arguments[0]) && !R.packageOf(n.arguments[0].text)) { spec = n.arguments[0].text; holder = unwrap(n).parent; }
      if (ts.isImportDeclaration(n) && ts.isStringLiteralLike(n.moduleSpecifier) && !R.packageOf(n.moduleSpecifier.text) && n.importClause && n.importClause.namedBindings && ts.isNamespaceImport(n.importClause.namedBindings)) { spec = n.moduleSpecifier.text; holder = n.importClause.namedBindings; }
      if (spec) {
        const rel = targetOf(spec, sf);
        if (rel) {
          if (holder && ts.isVariableDeclaration(holder) && ts.isObjectBindingPattern(holder.name)) mapPattern(holder.name, rel, sf);
          else if (holder && (ts.isVariableDeclaration(holder) || ts.isNamespaceImport(holder)) && ts.isIdentifier(holder.name)) {
            const msym = symOfDecl(holder.name);
            for (const { id } of refs.get(msym) || []) {
              const u = unwrap(id), p = u.parent;
              if (p && (ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === u) continue;
              if (p && ts.isVariableDeclaration(p) && p.initializer === u && ts.isObjectBindingPattern(p.name)) { mapPattern(p.name, rel, sf); continue; }
              handedOn.set(rel, (handedOn.get(rel) || 0) + 1);
            }
          } else if (holder && !(ts.isPropertyAccessExpression(holder))) handedOn.set(rel, (handedOn.get(rel) || 0) + 1);
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }

  const callersOf = rel => {
    const sf = program.getSourceFile(path.join(pkgDir, rel));
    if (!sf) return null;
    // A CommonJS file (`module.exports = …`) has no symbol at its location; its own symbol holds
    // the exports. With neither, the answer is "could not look", never "no exports".
    const msym = checker.getSymbolAtLocation(sf) || sf.symbol;
    if (!msym) return { noModule: true, exports: [] };
    return { handedOn: handedOn.get(rel) || 0, exports: checker.getExportsOfModule(msym).map(e => {
      const target = resolve(e);
      // Where the export is declared, and the lines its declaration spans (the body, for a
      // function; the class, for a class): a write inside them is the export's write (#710).
      const decls = (target && target.declarations) || [];
      const decl = decls.find(d => d.body) || decls[0];
      const dsf = decl && decl.getSourceFile();
      const span = decl ? (() => { const holder = decl;
        return [dsf.getLineAndCharacterOfPosition(holder.getStart(dsf)).line + 1, dsf.getLineAndCharacterOfPosition(holder.getEnd()).line + 1]; })() : null;
      const declaredIn = dsf ? relOf(dsf.fileName) : null;
      const locals = viaDestructure.get(`${rel}|${e.name}`) || [];
      const all = [...(refs.get(target) || []), ...locals.flatMap(l => refs.get(l) || [])];
      const rs = all.filter(r => r.sf !== sf);
      const by = new Map();
      for (const r of rs) { const c = compOf(r.sf); const k = `${c}|${relOf(r.sf.fileName)}`; by.set(k, (by.get(k) || 0) + 1); }
      // A type-only export (an interface, a type alias) carries no value: no call, no write (#722).
      const typeOnly = !!target && !(target.flags & ts.SymbolFlags.Value);
      return { name: e.name, refs: rs.length, inFile: all.length - rs.length, reexportedBy: [...(reexportedBy.get(target) || [])].sort(), declaredIn, lines: span, typeOnly,
        by: [...by].map(([k, n]) => { const [component, file] = k.split('|'); return { component, file, n }; }).sort((a, b) => a.component < b.component ? -1 : a.component > b.component ? 1 : a.file < b.file ? -1 : 1) };
    }).sort((a, b) => b.refs - a.refs || (a.name < b.name ? -1 : 1)) };
  };

  // ── globals (#801) ────────────────────────────────────────────────────────────────────────────
  // Every access to a property of the global object, by the graph's own predicate
  // (structure-graph.js globalAccessesOf), so the guard and this index see the same accesses. A
  // WRITE names the library it publishes when its value traces to a package binding: a name the
  // tracer bound (which includes a const declared from a member read of one, `const ref =
  // webaudioMod.soundMap`), or a member read of a bound name in place (`globalThis.soundMap =
  // webaudioMod.soundMap`). Otherwise its library is null: not traced, never "none".
  // A READ of a global a ledger row names is a touch of that row's library (ruled 2026-12-04,
  // #741): it joins the direct features as `lib:<row>` (signature-vectors.js eachDirect), so the
  // signatures, the ledger facts and the live test's out-of-home count all read it.
  const published = new Map();
  const rows = design && design.resources && typeof design.resources === 'object' ? design.resources : {};
  for (const [id, r] of Object.entries(rows))
    if (r && r.kind === 'library' && r.owner && Array.isArray(r.globals)) for (const g of r.globals) published.set(g, { row: id, owner: r.owner });
  const packageOfValue = e => {
    e = strip(e);
    while (e && (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e))) e = strip(e.expression);
    if (!e || !ts.isIdentifier(e)) return null;
    let sym = null; try { sym = checker.getSymbolAtLocation(e); } catch { sym = null; }
    const b = sym && (bindings.get(sym) || bindings.get(resolve(sym)));
    return b ? b.pkg : null;
  };
  const globalWrites = [], globalReads = [];
  for (const sf of files) for (const a of S.globalAccessesOf(ts, sf)) {
    const rec = { name: a.name, file: relOf(sf.fileName), component: compOf(sf), site: site(sf, a.node) };
    if (!a.write) { globalReads.push(rec); continue; }
    let n = a.node; while (n.parent && ts.isParenthesizedExpression(n.parent)) n = n.parent;
    globalWrites.push({ ...rec, pkg: n.parent && ts.isBinaryExpression(n.parent) ? packageOfValue(n.parent.right) : null });
  }
  const globalUses = globalReads.filter(r => published.has(r.name)).map(r => ({ ...r, fn: null, pkg: published.get(r.name).row }));

  // A passthrough declares nothing: every statement imports or re-exports. Its doors forward
  // another file's code and never count as ownership (design rule 7). A file with no statements
  // at all is not a passthrough; it is empty.
  const passthrough = new Set();
  for (const sf of files) {
    const sts = sf.statements;
    if (sts.length && sts.some(st => ts.isExportDeclaration(st)) &&
        sts.every(st => ts.isImportDeclaration(st) || ts.isExportDeclaration(st) || (ts.isExportAssignment(st) && ts.isIdentifier(st.expression))))
      passthrough.add(relOf(sf.fileName));
  }

  return { computedLoads, program, made, files, corpusRel, identifiers, bindings, uses, escapes, unbound, states, definitions, anyCallsOf, callersOf, compOf, relOf, followedIntoParameter,
    crossRefs, declNames, passthrough, compOfRel: rel => of(rel) || '(unmapped)', globalWrites, globalReads, globalUses, publishedGlobals: published };
}

// ── ledger facts (#710, ledger v1) ───────────────────────────────────────────────────────────
// The facts the ledger proposes v1 rows from, all read off the index already built: nothing here
// resolves a symbol the index did not. See the header for the shape.
// The design id of the file → component mapping alone (root, excludes, components' dirs and files).
const mappingId = design => R.designId({ root: design.root, excludes: design.excludes, components: design.components, allowed: [] });
const sortObj = o => Object.fromEntries(Object.entries(o).sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
function ledgerFacts(ix, { syntax = [], define = [], design = null } = {}) {
  const inc = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };
  const states = ix.states.map(st => {
    const writers = {}, writerFiles = {}, readers = {};
    for (const w of st.writes) { (writers[w.component] = writers[w.component] || []).push(`${w.file}#${w.fn}`); inc(writerFiles, w.file); }
    for (const [f, n] of Object.entries(st.readers || {})) inc(readers, ix.compOfRel(f), n);
    for (const c of Object.keys(writers)) writers[c] = [...new Set(writers[c])].sort();
    return { id: `${st.file}#${st.name}`, file: st.file, name: st.name, kind: st.kind, component: st.component,
      writers: sortObj(writers), writerFiles: sortObj(writerFiles), readers: sortObj(readers), readerFiles: sortObj(st.readers || {}),
      writeSites: st.writes.map(w => w.site), escapes: st.escapes.length };
  });
  // Writes by file and line, for "is this write inside that export's declaration".
  const writesIn = new Map();      // file -> [{ line, id }]
  for (const st of ix.states) for (const w of st.writes) {
    const line = Number(w.site.slice(w.site.lastIndexOf(':') + 1));
    if (!writesIn.has(w.file)) writesIn.set(w.file, []);
    writesIn.get(w.file).push({ line, id: `${st.file}#${st.name}` });
  }
  const exportsOut = [];
  let reexports = 0, couldNotLook = 0;
  for (const sf of ix.files) {
    const rel = ix.relOf(sf.fileName);
    const r = ix.callersOf(rel);
    if (!r || r.noModule) { couldNotLook++; continue; }
    for (const e of r.exports) {
      if (!e.refs) continue;
      if (e.declaredIn !== rel) { reexports++; continue; }
      const callers = {}, callerFiles = {};
      for (const b of e.by) { inc(callers, b.component, b.n); inc(callerFiles, b.file, b.n); }
      const writes = e.lines ? (writesIn.get(rel) || []).filter(w => w.line >= e.lines[0] && w.line <= e.lines[1]).map(w => w.id) : [];
      exportsOut.push({ id: `${rel}#${e.name}`, file: rel, name: e.name, component: ix.compOfRel(rel), callers: sortObj(callers), callerFiles: sortObj(callerFiles),
        writesStates: [...new Set(writes)].sort(), passthroughFile: ix.passthrough.has(rel), lines: e.lines, typeOnly: e.typeOnly });
    }
  }
  const packages = {};
  for (const u of ix.uses) {
    const p = packages[u.pkg] = packages[u.pkg] || { members: {} };
    const m = p.members[u.member] = p.members[u.member] || {};
    inc(m, u.component);
  }
  for (const p of Object.values(packages)) { p.members = sortObj(p.members); for (const k of Object.keys(p.members)) p.members[k] = sortObj(p.members[k]); }
  const syntaxOut = syntax.map(q => {
    const [pkg, member] = q.split('#');
    const hits = ix.uses.filter(u => u.pkg === pkg && u.member === member);
    const sites = {};
    for (const h of hits) (sites[h.component] = sites[h.component] || []).push({ site: h.site, kind: h.kind, fn: h.fn });
    const anyCalls = member ? ix.anyCallsOf(new Set([member])) : [];
    return { id: q, pkg, member: member || null, sites: sortObj(sites), couldNotTell: ix.escapes.filter(e => e.pkg === pkg).length + ix.unbound.filter(e => e.pkg === pkg).length + anyCalls.length,
      anyCalls: anyCalls.map(a => ({ site: a.site, component: a.component })) };
  });
  const definitions = define.map(name => {
    const by = {};
    for (const d of ix.definitions.get(name) || []) (by[d.component] = by[d.component] || []).push(d.site);
    return { name, definedIn: sortObj(by), fromPackages: ix.uses.filter(u => u.member === name).map(u => ({ site: u.site, component: u.component, pkg: u.pkg, kind: u.kind })) };
  });
  // What every file touches itself (#722): the signatures' own predicate (SV.eachDirect), so a
  // smell read from these facts and a job's members in the placer are the same files.
  const touch = new Map(ix.files.map(sf => { const rel = ix.relOf(sf.fileName); return [rel, new Set()]; }));
  SV.eachDirect(ix, (file, fn, feature) => { const s = touch.get(file); if (s) s.add(feature); });
  const touches = [...touch].map(([file, s]) => ({ file, component: ix.compOfRel(file), passthrough: ix.passthrough.has(file), direct: [...s].sort() }))
    .sort((a, b) => a.file < b.file ? -1 : 1);
  return { states, exports: exportsOut.sort((a, b) => a.id < b.id ? -1 : 1), reexports, couldNotLook, packages: sortObj(packages), syntax: syntaxOut, definitions, touches,
    globals: globalsCheck(ix, design) };
}

// THE OWNERSHIP MAP OF ONE AREA (#650). Read from the index (the project's own type checker) beside
// the design's ledger rows; it rules nothing. Three kinds of resource, each answered by symbol:
//   state      every module state the area's files declare, with its writers by component; and every
//              state declared elsewhere that the area writes (the area is then a second writer)
//   libraries  every package the area's code reaches a member of, or binds: the area's symbols that
//              use it, every component that does, and the ledger row's owner
//   syntax     every ledger syntax row (<pkg>#<member>) the area owns or calls, with call sites by component
// SECOND HOME: two or more components holding one resource (writing one state, reaching one library,
// calling one parser), or a component other than the ledger's owner holding it. A state's declaring
// component holds it as well as its writers, so a state written only from elsewhere is two homes. A framework is not
// owned (gatekeeperOf), and neither is a runtime's built-in module (fs, path): each is listed and never
// a second home; code in no component ("(unmapped)")
// is listed and is no home, as for a duplicate definition (#794). COULD NOT TELL beside every answer:
// escapes of a state; escapes and unbound dynamic imports of a package; for syntax, those and calls of
// the member on an untraced `any`. Zero writers or zero homes over a non-zero could-not-tell count is
// never "none".
function ownersOf(ix, design, area) {
  const rows = design && design.resources && typeof design.resources === 'object' ? design.resources : {};
  const comps = xs => [...new Set(xs)].sort();
  const UNMAPPED = '(unmapped)';
  const twoHomes = (holders, owner) => { const h = [...new Set(holders)].filter(c => c !== UNMAPPED); return h.length >= 2 || (owner !== null && h.some(c => c !== owner)); };
  const compAt = site => ix.compOfRel(String(site).slice(0, String(site).lastIndexOf(':')));
  const stateRow = st => { const r = rows[`${st.file}#${st.name}`]; return r && r.kind !== 'framework' ? r : null; };
  const stateAnswer = st => {
    const writers = {};
    for (const w of st.writes) (writers[w.component] = writers[w.component] || new Set()).add(w.fn);
    const by = Object.fromEntries(Object.keys(writers).sort().map(c => [c, [...writers[c]].sort()]));
    const row = stateRow(st);
    const owner = row ? row.owner || null : null;
    // The component that declares a state holds it too: written only from elsewhere is still two homes.
    const secondHome = twoHomes([st.component, ...Object.keys(by)], owner);
    return { id: `${st.file}#${st.name}`, kind: st.kind, declaredIn: st.component, writers: by, ledgerOwner: owner, ledgerRow: !!row,
      secondHome, couldNotTell: st.escapes.length, reads: st.reads };
  };
  const declared = ix.states.filter(st => st.component === area).map(stateAnswer).sort((a, b) => a.id < b.id ? -1 : 1);
  const writesElsewhere = ix.states.filter(st => st.component !== area && st.writes.some(w => w.component === area))
    .map(stateAnswer).sort((a, b) => a.id < b.id ? -1 : 1);

  const pkgs = comps([...ix.uses.filter(u => u.component === area).map(u => u.pkg),
    ...[...ix.bindings.values()].filter(b => b.component === area).map(b => b.pkg)]);
  const libraries = pkgs.map(pkg => {
    const uses = ix.uses.filter(u => u.pkg === pkg);
    const mine = {};
    for (const u of uses.filter(u => u.component === area)) (mine[`${u.file}#${u.fn}`] = mine[`${u.file}#${u.fn}`] || new Set()).add(u.member);
    const reachedBy = comps(uses.map(u => u.component));
    const boundBy = comps([...ix.bindings.values()].filter(b => b.pkg === pkg).map(b => b.component));
    const hit = R.rowFor(rows, pkg);
    const framework = !!(hit && hit.row.kind === 'framework');
    const platform = require('module').isBuiltin(pkg);
    const owner = hit && !framework ? hit.row.owner || null : null;
    const holders = comps([...reachedBy, ...boundBy]);
    return { pkg, row: hit ? hit.id : null, framework, platform, ledgerOwner: owner,
      symbols: Object.fromEntries(Object.keys(mine).sort().map(k => [k, [...mine[k]].sort()])), reachedBy, boundBy,
      secondHome: !framework && !platform && twoHomes(holders, owner),
      couldNotTell: ix.escapes.filter(e => e.pkg === pkg).length + ix.unbound.filter(e => e.pkg === pkg).length,
      couldNotTellHere: ix.escapes.filter(e => e.pkg === pkg && compAt(e.site) === area).length + ix.unbound.filter(e => e.pkg === pkg && compAt(e.site) === area).length };
  });

  const syntax = Object.entries(rows).filter(([id, r]) => r && r.kind === 'syntax' && /^[^#]+#[^#]+$/.test(id)).map(([id, r]) => {
    const [pkg, member] = id.split('#');
    const hits = ix.uses.filter(u => u.pkg === pkg && u.member === member);
    const sites = {};
    for (const h of hits) (sites[h.component] = sites[h.component] || []).push(`${h.site} in ${h.fn}`);
    const owner = r.owner || null;
    const callers = Object.keys(sites).sort();
    const anyCalls = ix.anyCallsOf(new Set([member]));
    return { id, ledgerOwner: owner, sites: Object.fromEntries(callers.map(c => [c, sites[c]])),
      secondHome: twoHomes(callers, owner),
      couldNotTell: ix.escapes.filter(e => e.pkg === pkg).length + ix.unbound.filter(e => e.pkg === pkg).length + anyCalls.length };
  }).filter(x => x.ledgerOwner === area || x.sites[area]).sort((a, b) => a.id < b.id ? -1 : 1);
  const unlabelledSyntax = Object.entries(rows).filter(([id, r]) => r && r.kind === 'syntax' && !/^[^#]+#[^#]+$/.test(id) && r.owner === area).map(([id]) => id).sort();

  const files = ix.files.filter(sf => ix.compOf(sf) === area).length;
  return { area, files, declared, writesElsewhere, libraries, syntax, unlabelledSyntax, computedLoads: ix.computedLoads.length };
}

// THE GLOBALS CHECK (#801): every global an owner publishes from its own row's library must be on
// that row, or a read of it elsewhere is no touch at all. Each write is classed: `onRow` (named by
// the row of the library it publishes), `notOnRow` (an owner publishing its row's library under a
// name the row does not list — the row needs it), `otherComponent` (a write from outside the
// library's owner: itself a touch when the global is on the row, else reported), and `untraced`
// (the value's library could not be traced — could not tell, never "none").
function globalsCheck(ix, design) {
  const rows = design && design.resources && typeof design.resources === 'object' ? design.resources : {};
  const out = { onRow: [], notOnRow: [], otherComponent: [], untraced: [], readsOfRowGlobals: (ix.globalUses || []).length };
  for (const w of ix.globalWrites || []) {
    if (!w.pkg) { out.untraced.push(w); continue; }
    const hit = R.rowFor(rows, w.pkg);
    if (!hit || hit.row.kind !== 'library' || !hit.row.owner) continue;
    const listed = Array.isArray(hit.row.globals) && hit.row.globals.includes(w.name);
    const rec = { ...w, row: hit.id, owner: hit.row.owner };
    if (w.component !== hit.row.owner) out.otherComponent.push(rec);
    else (listed ? out.onRow : out.notOnRow).push(rec);
  }
  return out;
}

// PLACE (#723): the algorithm is scripts/place.js; this prints it over the index's signatures.
function placeReport({ print, sig, design, settings, task, args, json, weights, band, opt }) {
  const opts = PL.placeOpts(settings);
  const floor = PL.floorOf(settings);
  const ow = PL.ownersOf(sig, design, { seeds: true });
  json.place = { settingsId: settings.id, opts };
  print('');
  print(`PLACE — settings ${settings.id} · far ≥ ${opts.far} · near two within ${band * 100}% · central ≤ ${opts.central} · views ${SV.VIEWS.join(', ')}; runtime NOT MEASURED`);
  const ruledOwners = ow.owners.filter(o => o.source === 'ruled'), seedOwners = ow.owners.filter(o => o.source === 'seed');
  print(`  owners: ${ow.owners.length} = ${ruledOwners.length} from ruled jobs (${ruledOwners.map(o => `${o.owner} ${o.jobs.length}`).join(', ') || 'none'}) + ` +
    `${seedOwners.length} seeded from ledger rows, marked * (${seedOwners.map(o => `${o.owner}: ${o.files.length} files touching ${o.resources.length} rows`).join(', ') || 'none'})`);
  const noFiles = ow.seeded.filter(s => !s.files);
  // Spread per owner under each view, every time: "not measured" says why, never a silent 1.
  print(`  spread weighting: ${opts.beta === null ? `OFF — ${opts.betaWhy}; every distance is raw` : `β = ${opts.beta}: a distance to an owner × (β + its spread) / (β + the mean spread of the measured owners in that view)`}`);
  for (const o of ow.owners) {
    const sets = o.source === 'seed' ? 0 : o.jobs.length - (o.merged || []).length;
    const why = o.source === 'seed' ? 'a seed has no ruled jobs' : o.jobs.length < 2 ? 'one ruled job has no spread'
      : sets < 2 ? `its ${o.jobs.length} ruled jobs share one member set, and one set has no spread` : null;
    print(`    ${o.owner}${o.source === 'seed' ? '*' : ''} spread: ${why ? `not measured (${why}; treated as average)` : SV.VIEWS.map(v => `${v} ${o.spread[v] === null ? 'not measured' : o.spread[v].toFixed(3)}`).join(' · ')}`);
  }
  if (noFiles.length) print(`  ledger owners with no seed (no file of the component touches its rows): ${noFiles.map(s => s.owner).join(', ')}`);
  if (ow.missing.length) print(`  jobs not built: ${ow.missing.join('; ')}`);
  if (!ow.owners.length) print('  NOT PLACED — no owner has a prototype: 0 ruled jobs with a member file and 0 seeded owners');

  if (task && ow.owners.length) {
    const tv = PL.taskVector(sig, design, task, { weights });
    const p = PL.place(tv.vec, ow.owners, opts);
    print('');
    print(`TASK ${task.id || '(unnamed)'}${task.about ? ` — ${task.about}` : ''}`);
    print(`  described by ${(task.resources || []).length} resources and ${tv.files.length} files${(task.resources || []).length ? ` · resources: ${task.resources.join(', ')}` : ''}${tv.files.length ? ` · files: ${tv.files.join(', ')}` : ''}`);
    for (const n of tv.notes) print(`  note: ${n}`);
    print(`  outcome: ${PL.describe(p)}`);
    const where = PL.whereFilesSit(p, tv.files, sig, ow.perJob);
    for (const l of PL.whereLines(where)) print(l);
    for (const l of PL.viewLines(p)) print(l);
    json.place.task = { task, notes: tv.notes, ...p, where, views: p.views.map(v => ({ ...v })) };
  }

  if (args['leave-one-out']) {
    const lo = PL.leaveOneOut(sig, design, opts);
    print('');
    print(`LEAVE-ONE-OUT — each ruled job held out and placed from its own signature; recovered = HOME on its ruled home`);
    for (const r of lo.rows) {
      if (!r.built) { print(`  ${r.id}: NOT BUILT — no member file: ${r.why} (counted in the denominator, not recovered)`); continue; }
      const nearest = x => { const v = x.place.views.find(w => w.view === x.place.lead); return v && v.ds ? `; ${v.view} ${v.ds.slice(0, 2).map(d => `${d.owner}${d.source === 'seed' ? '*' : ''} ${Math.max(0, d.d).toFixed(3)}`).join(', ')}` : ''; };
      const s = x => `${x.recovered ? 'recovered' : 'not recovered'} (${x.outcome}${x.placed ? ` ${x.placed}` : ''}${nearest(x)}; its home has ${x.homeHas === 'nothing' ? 'no prototype' : x.homeHas === 'seed' ? 'a seed' : 'other ruled jobs'})`;
      print(`  ${r.id} (ruled home ${r.home}): ruled prototypes — ${s(r.ruled)} · with seeds — ${s(r.seeded)}${r.twins.length ? ` · held out with its twin${r.twins.length === 1 ? '' : 's'} ${r.twins.join(', ')} (the same member files)` : ''}`);
    }
    const j = PL.judge(lo.k, lo.n, floor);
    print(`  acceptance (ruled prototypes only): ${j.line}`);
    print(`  of the ${lo.n}: ${lo.sole} held out from a home with no other ruled job, twins aside (unrecoverable from ruled code by construction); ${lo.unbuilt} not built; ${lo.withTwins} held out with a twin (a job of the same home over the same member files, #814)`);
    print(`  with ledger seeds (a reading, not the acceptance): ${lo.kSeeded} of ${lo.n}`);
    print(`  spread weighting: ${lo.kRaw === null ? 'OFF (placement.spread.beta unruled) — no comparison run' : `with β = ${opts.beta} ${lo.k} of ${lo.n}; the same run with raw distances ${lo.kRaw} of ${lo.n} (${lo.k > lo.kRaw ? 'weighting recovers more' : lo.k < lo.kRaw ? 'weighting recovers FEWER' : 'no difference'})`}`);
    for (const r of lo.rows) if (r.built && r.raw && r.raw.recovered !== r.ruled.recovered) print(`    ${r.id}: ${r.raw.recovered ? 'recovered raw, lost with weighting' : 'lost raw, recovered with weighting'} (raw ${r.raw.outcome}${r.raw.placed ? ` ${r.raw.placed}` : ''} → weighted ${r.ruled.outcome}${r.ruled.placed ? ` ${r.ruled.placed}` : ''})`);
    json.place.leaveOneOut = { n: lo.n, k: lo.k, kSeeded: lo.kSeeded, kRaw: lo.kRaw, sole: lo.sole, unbuilt: lo.unbuilt, withTwins: lo.withTwins, verdict: j.verdict, floor,
      rows: lo.rows.map(r => r.built ? { id: r.id, home: r.home, twins: r.twins, ruled: { ...r.ruled, place: undefined }, seeded: { ...r.seeded, place: undefined }, ...(r.raw ? { raw: { ...r.raw, place: undefined } } : {}) } : r) };
  }

  if (args.blend) {
    const bl = ow.owners.length >= 2 ? PL.blend(ow.owners, opts) : [];
    print('');
    print(`BLENDED BOUNDARY — each owner's nearest other owner; a task blended ${opts.weight} / ${+(1 - opts.weight).toFixed(6)} from both; PASS only on a split of that pair with a door named`);
    if (ow.owners.length < 2) print(`  NOT MEASURED — ${ow.owners.length} owner${ow.owners.length === 1 ? '' : 's'} with a prototype; a pair needs two`);
    for (const b of bl) {
      print(`  ${b.a}${b.sources[0] === 'seed' ? '*' : ''} + ${b.b}${b.sources[1] === 'seed' ? '*' : ''} (mean distance ${b.d.toFixed(3)}): ${b.why}`);
      print(`    outcome: ${PL.describe(b.place)}`);
      for (const l of PL.viewLines(b.place, '      ')) print(l);
    }
    if (bl.alone && bl.alone.length) print(`  owners with no nearest owner (no feature shared with any other; never paired): ${bl.alone.join(', ')}`);
    if (ow.owners.length >= 2) print(`  pairs: ${bl.length} · pass ${bl.filter(b => b.pass).length} · fail ${bl.filter(b => !b.pass).length}`);
    json.place.blendAlone = bl.alone || [];
    json.place.blend = bl.map(b => ({ a: b.a, b: b.b, sources: b.sources, d: b.d, pass: b.pass, why: b.why, outcome: b.place.outcome }));
  }
}

// THE PLAN CHECK (#648): the table and its judgement are hooks/plan-placement.js; this supplies the
// code (the index) and the gate. A symbol is found when the file defines it as a top-level function, a
// module state, or an export (a re-export says where it is declared). Candidates are HELD below the
// leave-one-out floor (#795); above it, a row's touched resources are placed, as a reading.
function planReport({ print, ix, sig, design, settings, planText, file, json, weights, session, pkgDir }) {
  const t0 = Date.now();
  const inProgram = new Set(ix.files.map(sf => ix.relOf(sf.fileName)));
  const root = design.root ? String(design.root).replace(/\/+$/, '') + '/' : '';
  const look = {
    inProgram: f => inProgram.has(f),
    componentOf: f => ix.compOfRel(f),
    // Relative to the design's root, as \`within\` and \`dirs\` are — the slice the guard makes (#830).
    rootRel: f => f.slice(root.length),
    // The top-level names a file defines, for a refusal that says what to write instead (#834).
    symbolsOf: f => {
      const n = new Set(ix.states.filter(st => st.file === f).map(st => st.name));
      for (const [name, ds] of ix.definitions) if (ds.some(d => d.file === f && d.topLevel)) n.add(name);
      const c = ix.callersOf(f);
      if (c && !c.noModule) for (const e of c.exports) n.add(e.name);
      return [...n].sort();
    },
    symbol: (f, name) => {
      if (ix.states.some(st => st.file === f && st.name === name)) return { found: true, how: 'a module state' };
      if ((ix.definitions.get(name) || []).some(d => d.file === f && d.topLevel)) return { found: true, how: 'a top-level function' };
      const c = ix.callersOf(f);
      const e = c && !c.noModule && c.exports.find(x => x.name === name);
      if (e) return { found: true, how: e.declaredIn && e.declaredIn !== f ? `a re-export, declared in ${e.declaredIn}` : 'an export', declaredIn: e.declaredIn || null };
      return { found: false };
    },
  };
  const res = PP.checkPlan(planText, { look, design, rowFor: R.rowFor, touchAllowed: R.touchAllowed });
  const opts = PL.placeOpts(settings);
  const gate = PL.gateOf(sig, design, opts, settings);
  const ow = gate.open ? PL.ownersOf(sig, design, { seeds: true }) : null;
  const candidates = r => {
    if (!gate.open) return `HELD — leave-one-out ${gate.line}; no candidate is offered until it meets the floor (#795)`;
    if (!r.touches.length) return 'NOT PLACED — the row names no resource to place it by';
    const tv = PL.taskVector(sig, design, { id: r.job, resources: r.touches }, { weights });
    return `${PL.describe(PL.place(tv.vec, ow.owners, opts))} (a reading; it refuses nothing)`;
  };
  const ms = Date.now() - t0;
  print('');
  for (const l of PP.planLines(res, { file, candidates })) print(l);
  print(`  candidates: ${gate.open ? `the proposer meets its floor (leave-one-out ${gate.line}); each row's touched resources are placed, as a reading` : PL.describe(PL.held(gate))}`);
  print(`  the check took ${ms} ms after the index was built`);
  // The plan in force for the session (#649): the edit hook reads which plan, and the gate, from here.
  let inForce = { status: 'not recorded', why: 'no session (pass --session, or run inside a Claude Code session)' };
  if (!session) print('  plan in force: NOT RECORDED — no session (pass --session, or run inside a Claude Code session); the edit hook will not read this plan');
  else {
    try {
      const at = PP.recordPlan(require('../hooks/structure-guard-hook.js').STATE_DIR, session, { version: 1, session, plan: path.resolve(file), package: fs.realpathSync(pkgDir),
        designId: R.designId(design), checkedAt: new Date().toISOString(), status: res.status, verdicts: PP.verdictCounts(res), gate: { open: gate.open, k: gate.k, n: gate.n, verdict: gate.verdict, line: gate.line } });
      print(`  plan in force: recorded for session ${session} (${at}); an edit adding an export no row places is told, never refused`);
      inForce = { status: 'recorded', session, file: at };
    } catch (e) { print(`  plan in force: NOT RECORDED — ${e.message}`); inForce = { status: 'not recorded', why: e.message }; }
  }
  json.plan = { file, status: res.status, problem: res.problem || null, inForce, gate: { open: gate.open, k: gate.k, n: gate.n, verdict: gate.verdict }, ms,
    rows: res.rows.map(r => ({ line: r.line, job: r.job, verdict: r.verdict, home: r.home, homeComponent: r.homeComponent, touches: r.touches, status: r.status, refusals: r.refusals, notChecked: r.notChecked, ledger: r.ledger })) };
  return res.status === 'CONFIRMED' ? 0 : res.status === 'REFUSED' ? 1 : 3;
}

// HOW FAR EDITS DEPARTED FROM PLANS (#650 --placement). Reads what the guard and the plan check left
// in the state dir — the plans in force (hooks/plan-placement.js) and the guard's placement log — and
// nothing else: no TypeScript, no design. The population and the window are printed every time, and
// every count, zero included; a share is printed only over a denominator above zero.
function placementReport({ print, pkgDir, stateDir, since, json }) {
  const real = p => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
  const pkg = real(pkgDir);
  const planDir = path.join(stateDir, PP.PLAN_DIR);
  const logFile = path.join(stateDir, require('../hooks/structure-guard-hook.js').PLACEMENT_LOG);
  const records = []; let badRecords = 0;
  let names = [];
  try { names = fs.readdirSync(planDir).filter(n => n.endsWith('.json')); } catch (e) { if (e.code !== 'ENOENT') return { notMeasured: `cannot list ${planDir}: ${e.message}` }; }
  for (const n of names) { try { records.push(JSON.parse(fs.readFileSync(path.join(planDir, n), 'utf8'))); } catch { badRecords++; } }
  const rows = []; let badRows = 0; let logLines = 0;
  let text = '';
  try { text = fs.readFileSync(logFile, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') return { notMeasured: `cannot read ${logFile}: ${e.message}` }; }
  for (const l of text.split('\n').filter(x => x.trim())) { logLines++; try { rows.push(JSON.parse(l)); } catch { badRows++; } }
  const sm = PP.placementSummary({ records, rows, pkg, since, real });
  const pct = (k, n) => n ? `${k} of ${n} (${Math.round(100 * k / n)}%)` : `${k} of 0 (no share: nothing to count)`;
  print('PLACEMENT — how far edits departed from plans (#650)');
  print(`  package     ${pkg}`);
  print(`  window      ${since ? `from ${since} (a plan by when it was checked, a log row by when it was written)` : 'all time (no --since)'} · read ${new Date().toISOString()}`);
  print(`  sources     ${plural(names.length, 'plan-in-force record')} in ${planDir}${badRecords ? ` (${badRecords} unreadable, not counted)` : ''} · ${plural(logLines, 'log row')} in ${logFile}${badRows ? ` (${badRows} unreadable, not counted)` : ''}`);
  print(`  population  ${plural(sm.records, 'plan check')} recorded for this package in the window (${Object.entries(sm.statuses).sort().map(([k, v]) => `${v} ${k}`).join(', ') || 'none'}), ${plural(sm.plans.length, 'distinct plan')}, ${plural(sm.sessions.length, 'session')}`);
  print('');
  print(`NOTICES PER SESSION ("not in the plan", told once per session per file and name)`);
  if (!sm.sessions.length) print('  (no session with a plan in force for this package in the window)');
  for (const x of sm.sessions) print(`  ${x.session}: ${plural(x.fired, 'notice')}${x.firedFiles ? ` (${x.firedFiles} for a new file)` : ''} · new exports placed by the plan: ${pct(x.placed, x.seen)}${x.plans.length ? ` · plan ${x.plans.join(', ')}` : ' · no plan check recorded in the window'}`);
  print(`  total: ${plural(sm.fired, 'notice')} · ${plural(sm.wrong, 'recorded as wrong', 'recorded as wrong')} (hot-paths.js wrong-fire --kind placement)`);
  print('');
  print('NEW SYMBOLS PLANNED (an export an edit added under a plan in force; the first sighting per session, file and name)');
  print(`  placed by the plan when first written: ${pct(sm.placed, sm.seen)} · not placed: ${sm.seen - sm.placed}`);
  print('');
  print('"NEW" VERDICTS WITH A REASON (rows of the plans as they were checked)');
  print(`  with a reason: ${pct(sm.verdicts.newWithReason, sm.verdicts.new)} · over ${plural(sm.verdicts.rows, 'row')} in ${plural(sm.verdicts.counted, 'plan check')}`);
  if (sm.verdicts.uncounted) print(`  NOT COUNTED: ${plural(sm.verdicts.uncounted, 'plan check')} recorded before verdicts were kept on the record — their rows are not in this share`);
  json.placement = { package: pkg, since: since || null, stateDir, badRecords, badRows, ...sm };
  return {};
}

// ── the report ───────────────────────────────────────────────────────────────────────────────
const plural = (n, one, many) => `${n} ${n === 1 ? one : (many || one + 's')}`;
const groupBy = (xs, k) => { const m = new Map(); for (const x of xs) { const v = k(x); if (!m.has(v)) m.set(v, []); m.get(v).push(x); } return m; };

function main(argv) {
  const args = { load: [], state: [], define: [], callers: [], signatures: [], syntax: [], 'task-resources': [], 'task-files': [] };
  // A design that says it is SCRATCH (its jobs are not rulings) has every report line say so.
  let mark = '';
  const print = s => console.log(mark + s);
  // The --json target is read before any argument is judged, so a refused run still replaces it (#841).
  const jsonOut = RJ.jsonTarget(argv);
  const stop = why => {
    print(`ownership-index: NOT MEASURED — ${why}`);
    if (jsonOut) print(`  index written: ${RJ.writeReport(jsonOut, RJ.notMeasured('ownership-index.js', why, { design: args.design ? path.resolve(args.design) : null, package: args.package ? path.resolve(args.package) : null }))} (not measured)`);
    return 2;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--') || !FLAGS.has(a.slice(2))) return stop(`unknown argument ${JSON.stringify(a)}`);
    const k = a.slice(2);
    if (BOOLEAN.has(k)) { args[k] = true; continue; }
    const v = argv[++i];
    if (v === undefined) return stop(`--${k} needs a value`);
    if (REPEATABLE.has(k)) args[k].push(v); else args[k] = v;
  }
  if (args.since !== undefined && !args.placement) return stop('--since goes with --placement');
  if (args.placement) {
    if (!args.package) return stop('usage: --placement --package <dir> [--since <iso>] [--state-dir <dir>]');
    let since = null;
    if (args.since !== undefined) {
      const d = new Date(args.since);
      if (Number.isNaN(d.getTime())) return stop(`--since ${JSON.stringify(args.since)} is not a time (an ISO date, e.g. 2026-12-01)`);
      since = d.toISOString();
    }
    const json = { version: RJ.VERSION, tool: 'ownership-index.js', status: 'measured', exit: 0, instrument: { guard: RJ.guardIdentity(), date: new Date().toISOString(), package: path.resolve(args.package) } };
    const r = placementReport({ print, pkgDir: path.resolve(args.package), stateDir: args['state-dir'] ? path.resolve(args['state-dir']) : require('../hooks/structure-guard-hook.js').STATE_DIR, since, json });
    if (r.notMeasured) return stop(r.notMeasured);
    if (args.json) print(`  index written: ${RJ.writeReport(args.json, json)}`);
    return 0;
  }
  if (!args.design || !args.package) return stop('usage: --design <design.json> --package <dir> [queries]');
  let design;
  try { design = JSON.parse(fs.readFileSync(args.design, 'utf8')); } catch (e) { return stop(`cannot read the design ${args.design}: ${e.message}`); }
  const problem = R.designProblem(design);
  if (problem) return stop(`the design cannot be judged against: ${problem}`);
  if (args.owners !== undefined && !Object.prototype.hasOwnProperty.call(design.components || {}, args.owners))
    return stop(`--owners names ${JSON.stringify(args.owners)}, which is not a component of the design (${Object.keys(design.components || {}).sort().join(', ')})`);
  if (design.scratch !== undefined) {
    if (typeof design.scratch !== 'string' || !design.scratch.trim()) return stop('the design\'s "scratch" must say why its rows are not rulings');
    mark = 'SCRATCH — not a ruling · ';
  }
  let planText = null;
  if (args.plan !== undefined) {
    try { planText = fs.readFileSync(args.plan, 'utf8'); } catch (e) { return stop(`cannot read the plan ${args.plan}: ${e.message}`); }
  }
  let task = null;
  if (args.task) {
    try { task = JSON.parse(fs.readFileSync(args.task, 'utf8')); } catch (e) { return stop(`cannot read the task ${args.task}: ${e.message}`); }
    if (!task || typeof task !== 'object' || Array.isArray(task)) return stop(`the task ${args.task} must be an object { id, about, resources: [...], files: [...] }`);
    for (const f of ['resources', 'files']) if (task[f] !== undefined && !(Array.isArray(task[f]) && task[f].every(x => typeof x === 'string'))) return stop(`the task's "${f}" must be a list of strings`);
  }
  const split = xs => xs.flatMap(x => x.split(',')).map(x => x.trim()).filter(Boolean);
  if (args['task-resources'].length || args['task-files'].length) {
    task = task || { id: '(command line)' };
    task.resources = [...(task.resources || []), ...split(args['task-resources'])];
    task.files = [...(task.files || []), ...split(args['task-files'])];
  }
  if (task && !(task.resources || []).length && !(task.files || []).length) return stop('the task names no resource and no file — nothing to place');
  const pkgDir = path.resolve(args.package);
  if (!fs.existsSync(pkgDir)) return stop(`${pkgDir} does not exist`);
  const T = loadTypeScript(pkgDir, args.typescript);
  if (T.notMeasured) return stop(T.notMeasured);
  const wantPlace = !!task || args['leave-one-out'] || args.blend;
  // The plan check needs the gate (#795): its candidates are held below the floor, and the floor is read from signatures.
  const wantSignatures = args.signatures.length > 0 || args['placement-reading'] || wantPlace || planText !== null;
  const settings = PS.load(args.settings ? { file: args.settings } : args.project ? { project: args.project } : { defaultsOnly: true });
  if (wantSignatures && settings.refused) return stop(`the settings were refused: ${settings.refused.join('; ')}`);

  const t0 = Date.now();
  const cache = new Map();
  const ix = build({ ts: T.ts, pkgDir, design, cache });
  if (ix.notMeasured) return stop(ix.notMeasured);
  const buildMs = Date.now() - t0;
  if (!ix.files.length) return stop(`0 corpus files read under ${pkgDir} — nothing was measured`);

  print('INSTRUMENT');
  print(`  tool        ownership-index.js (spike, #647) · TypeScript ${T.ts.version} from ${T.from}`);
  print(`  package     ${pkgDir} · ${ix.made.config ? `tsconfig ${ix.made.config}` : 'no tsconfig: read as JavaScript (allowJs)'}`);
  print(`  design      ${args.design} — id ${R.designId(design)}`);
  // Read from the design alone, on every run and every time, including none (#797).
  const rr = SV.rowReadings(SV.jobsOf(design));
  print(`  job rows    ${plural(rr.ruled, 'ruled job')} · ${rr.cannot.length} cannot have a member file from the row alone · ${rr.labelled.length} carry a label resource that adds nothing`);
  for (const c of rr.cannot) print(`    ${c.id}: ${c.why}`);
  for (const l of rr.labelled) print(`    ${l.id}: ${l.labels.join(', ')} ${l.labels.length === 1 ? 'is a label' : 'are labels'}, not <file>#<name> or <pkg>#<member> — ${l.labels.length === 1 ? 'it adds' : 'they add'} nothing to the job`);
  print(`  label rows  ${rr.labelRows.length} resource row${rr.labelRows.length === 1 ? '' : 's'} of module state or syntax named by a label, not <file>#<name> or <pkg>#<member>, so no file's features can name ${rr.labelRows.length === 1 ? 'it' : 'them'} (as a job's resource or a seed)${rr.labelRows.length ? `: ${rr.labelRows.join(', ')}` : ''}`);
  if (wantSignatures) print('  ' + PS.headline(settings).trimStart());
  print(`  date        ${new Date().toISOString().slice(0, 10)}`);
  print(`  corpus      ${plural(ix.corpusRel.length, 'script file')} listed; ${ix.files.length} in the program; ${ix.identifiers} references resolved`);
  print(`  build       ${buildMs} ms cold`);
  const unmapped = ix.files.filter(sf => ix.compOf(sf) === '(unmapped)').length;
  print(`  unmapped    ${plural(unmapped, 'file')} belong to no component (listed as "(unmapped)", never dropped)`);

  print('');
  print('COULD NOT FOLLOW (counted wherever it happens; any answer it could touch says so)');
  print(`  package bindings traced: ${ix.bindings.size} · member uses recorded: ${ix.uses.length}`);
  print(`  followed into a parameter (a binding passed to a resolved corpus function): ${ix.followedIntoParameter}`);
  print(`  escapes (a package binding handed on, or read with a computed key): ${ix.escapes.length}`);
  for (const [pkg, es] of groupBy(ix.escapes, e => e.pkg)) print(`    ${pkg}: ${es.length} — ${es.slice(0, 4).map(e => `${e.site} ${e.why}`).join('; ')}${es.length > 4 ? ' …' : ''}`);
  print(`  dynamic imports bound to nothing we follow: ${ix.unbound.length}`);
  for (const u of ix.unbound.slice(0, 10)) print(`    ${u.pkg} at ${u.site}`);
  print(`  modules loaded by a computed path (require(x) / import(x), x not a literal): ${ix.computedLoads.length}` +
    (ix.computedLoads.length ? ' — whatever they load, and every caller through it, is not followed' : ''));
  for (const c of ix.computedLoads.slice(0, 10)) print(`    ${c.site} (${c.component})`);
  const escaped = ix.states.filter(s => s.escapes.length);
  print(`  module states that escape (returned, passed, stored): ${escaped.length} of ${ix.states.length}`);

  // mappingId: the id of the file → component mapping alone, so a reader of ledgerFacts can refuse
  // an index whose component names came from a different mapping than its own design's.
  let planExit = 0;
  const json = { version: RJ.VERSION, tool: 'ownership-index.js', status: 'measured', exit: null, instrument: { guard: RJ.guardIdentity(), date: new Date().toISOString(), designFile: path.resolve(args.design), typescript: T.ts.version, designId: R.designId(design), mappingId: mappingId(design), pkgDir, buildMs }, load: [], state: [], define: [], callers: [], findings: [] };

  for (const q of args.load) {
    const [pkg, membersRaw] = q.split('#');
    const members = new Set((membersRaw || '').split(',').filter(Boolean));
    const hits = ix.uses.filter(u => u.pkg === pkg && (!members.size || members.has(u.member)));
    const bindingComps = new Set([...ix.bindings.values()].filter(b => b.pkg === pkg).map(b => b.component));
    const homes = groupBy(hits, h => h.component);
    const esc = ix.escapes.filter(e => e.pkg === pkg);
    const unb = ix.unbound.filter(e => e.pkg === pkg);
    const anyCalls = members.size ? ix.anyCallsOf(members) : [];
    const blind = esc.length + unb.length + anyCalls.length;
    print('');
    print(`LOAD — ${pkg}${members.size ? ` # ${[...members].join(', ')}` : ' (every member)'}`);
    print(`  components binding the package: ${bindingComps.size} — ${[...bindingComps].sort().join(', ')}`);
    print(`  homes (components whose code reaches ${members.size ? 'these members' : 'a member'}): ${homes.size}` +
      (homes.size === 0 && blind ? ' — COULD NOT LOOK: see below' : ''));
    for (const [c, hs] of [...homes].sort()) {
      print(`    ${c}: ${plural(hs.length, 'site')}`);
      for (const h of hs) print(`      ${h.site}  ${h.member} (${h.kind}) in ${h.fn}`);
    }
    print(`  could not tell: ${esc.length} escape${esc.length === 1 ? '' : 's'}, ${unb.length} unbound dynamic import${unb.length === 1 ? '' : 's'}, ` +
      `${anyCalls.length} call${anyCalls.length === 1 ? '' : 's'} of ${members.size ? 'these member names' : 'the members'} on an untraced \`any\``);
    for (const a of anyCalls) print(`    ${a.site} (${a.component}) ${a.text}`);
    json.load.push({ query: q, bindingComponents: [...bindingComps].sort(), homes: Object.fromEntries([...homes].map(([c, hs]) => [c, hs.map(h => ({ site: h.site, member: h.member, kind: h.kind, fn: h.fn }))])), escapes: esc, unbound: unb, anyCalls });
  }

  for (const q of args.state) {
    const [file, name] = q.split('#');
    const st = ix.states.find(s => s.file === file && s.name === name);
    print('');
    print(`STATE — ${q}`);
    if (!st) { print('  NOT FOUND as a module-level let or container in the corpus (could not look, not "no writers")'); json.state.push({ query: q, found: false }); continue; }
    const by = groupBy(st.writes, w => w.component);
    print(`  ${st.kind} in ${st.component} · writers by component: ${by.size}${st.escapes.length ? ` — and it ESCAPES at ${st.escapes.length} site${st.escapes.length === 1 ? '' : 's'}, so writes through those are not seen` : ''}`);
    for (const [c, ws] of [...by].sort()) print(`    ${c}: ${ws.map(w => `${w.fn} (${w.how}, ${w.site})`).join('; ')}`);
    for (const e of st.escapes) print(`    escapes: ${e.site} in ${e.fn}`);
    print(`  reads: ${st.reads}`);
    json.state.push({ query: q, found: true, kind: st.kind, component: st.component, writers: Object.fromEntries([...by].map(([c, ws]) => [c, ws])), escapes: st.escapes, reads: st.reads });
  }

  for (const name of args.define) {
    const ds = ix.definitions.get(name) || [];
    const by = groupBy(ds, d => d.component);
    print('');
    print(`DEFINE — ${name}: defined in ${plural(by.size, 'component')}`);
    for (const [c, xs] of [...by].sort()) print(`    ${c}: ${xs.map(x => x.site).join(', ')}`);
    const pkgUses = ix.uses.filter(u => u.member === name);
    if (pkgUses.length) {
      print(`  listed apart, not counted as homes — ${name} taken from a package:`);
      for (const u of pkgUses) print(`    ${u.site} (${u.component}) ${u.pkg}.${u.member} (${u.kind})`);
    }
    json.define.push({ name, definedIn: Object.fromEntries([...by]), fromPackages: pkgUses.map(u => ({ site: u.site, pkg: u.pkg, kind: u.kind })) });
  }

  for (const rel of args.callers) {
    const r = ix.callersOf(rel);
    print('');
    if (!r) { print(`CALLERS — ${rel}: NOT IN THE PROGRAM (could not look)`); json.callers.push({ file: rel, found: false }); continue; }
    if (r.noModule) { print(`CALLERS — ${rel}: COULD NOT LOOK — the type checker gives the file no module symbol, so its exports cannot be listed`); json.callers.push({ file: rel, found: true, couldNotLook: true }); continue; }
    const used = r.exports.filter(e => e.refs > 0).length;
    const unusedRe = r.exports.filter(e => !e.refs && e.reexportedBy.length).length;
    const unusedIn = r.exports.filter(e => !e.refs && !e.reexportedBy.length && e.inFile).length;
    const none = r.exports.length - used - unusedRe - unusedIn;
    print(`CALLERS — ${rel}: ${plural(r.exports.length, 'export')} = ${used} used from another corpus file + ${unusedRe} used by no other file but re-exported (public surface) + ` +
      `${unusedIn} used only inside the file + ${none} referenced nowhere in the corpus` +
      (r.handedOn ? ` — the module object is handed on at ${r.handedOn} site${r.handedOn === 1 ? '' : 's'} (spread, argument, rest)` : '') +
      (ix.computedLoads.length ? ` — ${ix.computedLoads.length} module${ix.computedLoads.length === 1 ? ' is' : 's are'} loaded by a computed path` : '') +
      (r.handedOn || ix.computedLoads.length ? '; callers through those are NOT counted, so every reference count here is AT LEAST' : ''));
    for (const e of r.exports) {
      const comps = [...new Set(e.by.map(b => b.component))];
      print(`    ${e.name}: ${e.refs} reference${e.refs === 1 ? '' : 's'} from ${plural(comps.length, 'component')}${comps.length ? ' — ' + e.by.map(b => `${b.component}:${b.file.split('/').pop()} ${b.n}`).join(', ') : ''}` +
        (e.reexportedBy.length ? ` · re-exported by ${e.reexportedBy.join(', ')}` : '') + (!e.refs && e.inFile ? ` · ${e.inFile} use${e.inFile === 1 ? '' : 's'} inside the file` : ''));
    }
    json.callers.push({ file: rel, found: true, exports: r.exports });
  }

  for (const q of args.syntax) {
    const [pkg, member] = q.split('#');
    print('');
    if (!pkg || !member) { print(`SYNTAX — ${q}: NOT READ — a syntax is named <pkg>#<member> (the parser entry the owner rules), e.g. acorn#parse`); continue; }
    const hits = ix.uses.filter(u => u.pkg === pkg && u.member === member);
    const by = groupBy(hits, h => h.component);
    const anyCalls = ix.anyCallsOf(new Set([member]));
    const blind = ix.escapes.filter(e => e.pkg === pkg).length + ix.unbound.filter(e => e.pkg === pkg).length + anyCalls.length;
    print(`SYNTAX — ${q} (a ruling input: the member is named, never detected): called or referenced from ${plural(by.size, 'component')}` +
      (by.size === 0 && blind ? ' — COULD NOT LOOK: see the could-not-tell count' : ''));
    for (const [c, hs] of [...by].sort()) print(`    ${c}: ${hs.map(h => `${h.site} (${h.kind}) in ${h.fn}`).join('; ')}`);
    print(`  could not tell: ${blind} (escapes and unbound imports of ${pkg}, and calls of .${member} on an untraced \`any\`)`);
  }

  if (args.owners !== undefined) {
    const area = args.owners;
    const o = ownersOf(ix, design, area);
    const sh = x => x.secondHome ? ' · SECOND HOME' : '';
    const owner = x => x.ledgerOwner ? `ledger owner ${x.ledgerOwner}` : x.framework ? 'a framework (not owned)' : x.platform ? 'a built-in module of the runtime (not owned)' : (x.ledgerRow || x.row) ? 'ledger row with no owner' : 'no ledger row';
    const ctl = n => n ? ` · could not tell ${n}` : '';
    print('');
    print(`OWNERS — ${area}: ${plural(o.files, 'file')} in the program · ${plural(o.declared.length, 'module state')} declared here · ${plural(o.writesElsewhere.length, 'state')} declared elsewhere written from here · ` +
      `${plural(o.libraries.length, 'package')} reached or bound · ${plural(o.syntax.length, 'syntax row')} owned or called` +
      (o.computedLoads ? ` — ${plural(o.computedLoads, 'module')} loaded by a computed path in the package, so every answer is AT LEAST` : ''));
    const n2 = xs => xs.filter(x => x.secondHome).length;
    print(`  second homes: ${n2(o.declared)} of ${o.declared.length} states declared here · ${o.writesElsewhere.length} states elsewhere this area writes (each is one) · ` +
      `${n2(o.libraries)} of ${o.libraries.length} packages · ${n2(o.syntax)} of ${o.syntax.length} syntax rows`);
    print(`  STATE declared in ${area}: ${o.declared.length}`);
    for (const x of o.declared) {
      const w = Object.entries(x.writers);
      print(`    ${x.id} (${x.kind}) — ${w.length ? `written by ${w.map(([c, fns]) => `${c}: ${fns.join(', ')}`).join(' · ')}` : x.couldNotTell ? 'no writer seen — COULD NOT LOOK (it escapes)' : 'never written'} · ${owner(x)}${sh(x)}${ctl(x.couldNotTell)}`);
    }
    print(`  STATE declared elsewhere that ${area} writes: ${o.writesElsewhere.length}`);
    for (const x of o.writesElsewhere)
      print(`    ${x.id} (${x.declaredIn}) — written by ${Object.entries(x.writers).map(([c, fns]) => `${c}: ${fns.join(', ')}`).join(' · ')} · ${owner(x)}${sh(x)}${ctl(x.couldNotTell)}`);
    print(`  LIBRARIES ${area} reaches or binds: ${o.libraries.length}`);
    for (const x of o.libraries) {
      const syms = Object.entries(x.symbols);
      print(`    ${x.pkg} — ${owner(x)} · reached by ${x.reachedBy.join(', ') || 'none'}${x.boundBy.some(c => !x.reachedBy.includes(c)) ? ` · bound (no member read traced) by ${x.boundBy.filter(c => !x.reachedBy.includes(c)).join(', ')}` : ''}${sh(x)}` +
        (x.couldNotTell ? ` · could not tell ${x.couldNotTell} (${x.couldNotTellHere} in ${area})` : ''));
      for (const [k, ms] of syms.slice(0, 8)) print(`      ${k}: ${ms.join(', ')}`);
      if (syms.length > 8) print(`      … and ${syms.length - 8} more symbols (all in --json)`);
      if (!syms.length) print(`      no member read by ${area} is traced: it binds the package only — COULD NOT LOOK at what it does with it`);
    }
    print(`  SYNTAX rows ${area} owns or calls: ${o.syntax.length}${o.unlabelledSyntax.length ? ` · and ${plural(o.unlabelledSyntax.length, 'owned row')} named by a label, not <pkg>#<member>, so no call can be matched: ${o.unlabelledSyntax.join(', ')}` : ''}`);
    for (const x of o.syntax) {
      print(`    ${x.id} — ${owner(x)}${sh(x)}${ctl(x.couldNotTell)}`);
      const s = Object.entries(x.sites);
      if (!s.length) print(`      no call seen${x.couldNotTell ? ' — COULD NOT LOOK' : ''}`);
      for (const [c, xs] of s) print(`      ${c}: ${xs.slice(0, 5).join('; ')}${xs.length > 5 ? ` … and ${xs.length - 5} more` : ''}`);
    }
    json.owners = o;
  }

  if (args.findings) {
    const multi = ix.states.map(s => ({ s, comps: [...new Set(s.writes.map(w => w.component))] })).filter(x => x.comps.length >= 2);
    print('');
    print(`FINDINGS — module states written from two or more components: ${multi.length} of ${ix.states.length} states`);
    for (const { s, comps } of multi) print(`    ${s.file}#${s.name} (${s.component}) — written by ${comps.join(', ')}${s.escapes.length ? ` · escapes at ${s.escapes.length}` : ''}`);
    json.findings = multi.map(({ s, comps }) => ({ state: `${s.file}#${s.name}`, owner: s.component, writers: comps, escapes: s.escapes.length }));
    // The duplication reading the coupling table prints beside every coupling figure (#722): a
    // function copied into a second component instead of imported lowers every import-graph
    // coupling figure, and shows up here as one more component defining the name.
    const top = [...ix.definitions].map(([name, ds]) => [name, ds.filter(d => d.topLevel)]).filter(([, ds]) => ds.length);
    const dup = top.map(([name, ds]) => ({ name, by: groupBy(ds, d => d.component) })).filter(x => x.by.size >= 2)
      .sort((a, b) => b.by.size - a.by.size || (a.name < b.name ? -1 : 1));
    print(`FINDINGS — top-level function names defined in two or more components: ${dup.length} of ${top.length} top-level names ` +
      '(a NAME match, not a clone match: a renamed copy is invisible, and unrelated functions sharing a name are counted)');
    for (const { name, by } of dup) print(`    ${name} — ${[...by].sort().map(([c, ds]) => `${c}: ${ds.map(d => d.site).join(', ')}`).join(' · ')}`);
    json.duplicates = dup.map(({ name, by }) => ({ name, definedIn: Object.fromEntries([...by].sort().map(([c, ds]) => [c, ds.map(d => d.site)])) }));
    json.instrument.topLevelNames = top.length;
  }

  if (args.refresh) {
    const abs = path.join(pkgDir, args.refresh);
    if (!fs.existsSync(abs)) return stop(`--refresh names ${args.refresh}, which does not exist`);
    const before = new Map(ix.program.getSourceFiles().map(sf => [sf.fileName, sf]));
    // The measured tree is never written to, not even a timestamp: restoring an mtime through a
    // Date loses its sub-millisecond part, and anything keyed on mtime would then see the file as
    // changed. The file is made to look changed to this run alone, by dropping it from the cache.
    for (const k of [...cache.keys()]) if (path.resolve(k) === abs) cache.delete(k);
    const t1 = Date.now();
    const again = build({ ts: T.ts, pkgDir, design, oldProgram: ix.program, cache });
    const ms = Date.now() - t1;
    const reused = again.program.getSourceFiles().filter(sf => before.get(sf.fileName) === sf).length;
    print('');
    print(`REFRESH — after ${args.refresh} is re-read as if changed: ${ms} ms (cold was ${buildMs} ms); ${reused} of ${again.program.getSourceFiles().length} parsed files reused, ` +
      `${again.program.getSourceFiles().length - reused} re-parsed; every reference re-resolved by the checker`);
    json.instrument.refreshMs = ms;
  }

  if (wantSignatures) {
    const opt = k => PS.need(settings, k).value;
    const weights = { direct: opt('signatures.weight.direct'), viaDoor: opt('signatures.weight.viaDoor') };
    const minTokenLength = opt('signatures.vocabulary.minTokenLength'), band = opt('signatures.nearTwoBand');
    const t2 = Date.now();
    const sig = SV.fileSignatures(ix, { weights, minTokenLength });
    const jobs = SV.jobsOf(design);
    const jv = SV.jobVectors(sig, jobs);
    const rd = SV.reading(sig, { band });
    const sigMs = Date.now() - t2;
    json.signatures = { settingsId: settings.id, weights, minTokenLength, band, ms: sigMs, files: {}, jobs: jv.perJob.map(j => ({ ...j, vec: Object.fromEntries(Object.entries(j.vec).map(([v, x]) => [v, x ? SV.vecJSON(x) : null])) })),
      homes: jv.perHome.map(o => ({ ...o, vec: Object.fromEntries(Object.entries(o.vec).map(([v, x]) => [v, x ? SV.vecJSON(x) : null])) })), reading: rd.rows };
    for (const s of sig.values()) json.signatures.files[s.file] = { component: s.component, passthrough: s.passthrough, unresolved: s.unresolved,
      doors: Object.fromEntries(s.doors), views: Object.fromEntries(SV.VIEWS.map(v => [v, SV.vecJSON(s.views[v])])) };
    const syntaxRows = Object.values(design.resources || {}).filter(r => r && (r.kind === 'syntax' || r.kind === 'registry')).length;

    print('');
    print(`SIGNATURES — ${plural(sig.size, 'file')} · views ${SV.VIEWS.join(', ')} · runtime NOT MEASURED (no co-execution yet, #712/#713) · ${sigMs} ms`);
    print(`  weights: direct ${weights.direct}, through a door ${weights.viaDoor} · vocabulary tokens of ${minTokenLength}+ letters, weight 1 + ln(count) · types and calls by presence`);
    print(`  syntax and registry features: ${syntaxRows ? plural(syntaxRows, 'ledger row') + ' of those kinds' : 'ABSENT — 0 ledger rows of kind syntax or registry are ruled, so files carry none (absent, not zero)'}`);
    const passthroughs = [...sig.values()].filter(s => s.passthrough).map(s => s.file);
    print(`  passthrough files (only import and re-export; their doors are never ownership): ${passthroughs.length}${passthroughs.length ? ' — ' + passthroughs.slice(0, 12).join(', ') + (passthroughs.length > 12 ? `, and ${passthroughs.length - 12} more` : '') : ''}`);
    const empty = v => [...sig.values()].filter(s => !s.views[v].size).length;
    print(`  files with no feature, per view: ${SV.VIEWS.map(v => `${v} ${empty(v)}`).join(' · ')} (of ${sig.size})`);
    print(`  per job: ${jobs.ruled.length ? plural(jobs.ruled.length, 'ruled job') : 'NOT BUILT — 0 jobs ruled'}${jobs.unruled.length ? ` · ${plural(jobs.unruled.length, 'job row')} not ruled, not used: ${jobs.unruled.join(', ')}` : ''}`);
    print(`  per home: ${jv.perHome.length ? jv.perHome.map(o => `${o.home} (${plural(o.jobs, 'job')})`).join(', ') : 'NOT BUILT — no ruled job with a member file; the reading below uses DIRECTORY PRIORS'}`);
    for (const j of jv.perJob) print(`    job ${j.id} (home ${j.home}): ${plural(j.files.length, 'member file')} — files that touch its ${plural(j.resources, 'resource')} directly or declare its ${plural(j.doors, 'door')}`);
    if (jv.missing.length) print(`  jobs not built: ${jv.missing.join('; ')}`);
    print(`  same member files: ${SV.mergedLine(jv.perHome)}`);
    for (const f of args.signatures) {
      const s = sig.get(f);
      print('');
      if (!s) { print(`SIGNATURE — ${f}: NOT IN THE PROGRAM (could not look)`); continue; }
      const blind = s.unresolved.escapes + s.unresolved.unbound + s.unresolved.computedLoads;
      print(`SIGNATURE — ${f} (${s.component})${s.passthrough ? ' · PASSTHROUGH' : ''}${blind ? ` · AT LEAST: ${s.unresolved.escapes} escapes, ${s.unresolved.unbound} unbound imports, ${s.unresolved.computedLoads} computed loads not followed` : ''}`);
      for (const v of SV.VIEWS) {
        const es = [...s.views[v]].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
        const cap = v === 'vocabulary' ? 15 : 40;
        print(`  ${v} (${es.length}): ${es.length ? es.slice(0, cap).map(([k, x]) => x === 1 ? k : `${k} ×${+x.toFixed(2)}`).join(' · ') + (es.length > cap ? ` · and ${es.length - cap} more` : '') : '(none)'}`);
      }
      print(`  doors used from other components (${s.doors.size}): ${s.doors.size ? [...s.doors].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ') : '(none)'}`);
    }
    if (args['placement-reading']) {
      const rows = rd.rows.filter(r => r.component !== '(unmapped)');
      print('');
      print(`PLACEMENT READING — a reading, not an acceptance: ${jv.perHome.length ? 'home prototypes from ruled jobs (the reading itself still compares directory priors)' : 'DIRECTORY PRIORS (component directories, not owners), each file left out of its own'} · near two = second within ${band * 100}% of the nearest`);
      for (const v of SV.VIEWS) {
        const has = rows.filter(r => !r.views[v].empty), far = has.filter(r => r.views[v].far).length, placed = has.length - far;
        const own = has.filter(r => r.views[v].ownNearest).length, two = has.filter(r => r.views[v].nearTwo).length;
        print(`  ${v.padEnd(11)} ${rows.length} files = ${rows.length - has.length} no feature + ${far} far from every prior + ${placed} near one: ` +
          `own directory nearest ${own} (${placed ? (100 * own / placed).toFixed(1) : '—'}% of ${placed}) · near two ${two}`);
      }
      const featured = rows.filter(r => r.featured >= 2);
      const disagree = featured.filter(r => !r.agree);
      print(`  views agree on the nearest component: ${featured.length - disagree.length} of ${featured.length} files with 2+ views featured; disagree ${disagree.length}`);
      const nearTwoRes = rows.filter(r => !r.views.resources.empty && r.views.resources.nearTwo);
      const show = (title, list, fmt) => { print(`  ${title}: ${list.length}`); for (const r of list.slice(0, 25)) print(`    ${fmt(r)}`); if (list.length > 25) print(`    … and ${list.length - 25} more (all in --json)`); };
      const fmtV = (r, v) => { const x = r.views[v]; return x.empty ? `${v} —` : x.far ? `${v} far` : `${v} ${x.nearest} ${x.d.toFixed(3)}${x.second ? ` / ${x.second} ${x.d2.toFixed(3)}` : ''}`; };
      show('near two under resources', nearTwoRes, r => `${r.file} (${r.component}) — ${fmtV(r, 'resources')}`);
      show('views disagree', disagree, r => `${r.file} (${r.component}) — ${SV.VIEWS.map(v => fmtV(r, v)).join(' · ')}`);
      json.signatures.readingSummary = Object.fromEntries(SV.VIEWS.map(v => { const has = rows.filter(r => !r.views[v].empty); return [v, { featured: has.length, far: has.filter(r => r.views[v].far).length, ownNearest: has.filter(r => r.views[v].ownNearest).length, nearTwo: has.filter(r => r.views[v].nearTwo).length }]; }));
      json.signatures.readingSummary.files = rows.length;
      json.signatures.readingSummary.disagree = disagree.length; json.signatures.readingSummary.featured2 = featured.length;
    }
    if (wantPlace) placeReport({ print, sig, design, settings, task, args, json, weights, band, opt });
    if (planText !== null) planExit = planReport({ print, ix, sig, design, settings, planText, file: args.plan, json, weights, session: args.session || process.env.CLAUDE_CODE_SESSION_ID || null, pkgDir });
  }

  print('');
  print('SUMMARY');
  print(`  ${ix.files.length} files · ${ix.bindings.size} package bindings · ${ix.uses.length} member uses · ${ix.states.length} module states · ` +
    `${ix.escapes.length + ix.unbound.length} package uses not followed · ${escaped.length} states that escape`);
  // The globals check (#801), every run, zero included: a library an owner publishes under a name
  // its row does not list would make every read of it elsewhere invisible as a touch.
  {
    const gc = globalsCheck(ix, design);
    const named = [...(ix.publishedGlobals || new Map()).keys()].sort();
    print(`  globals: ${(ix.globalWrites || []).length} writes and ${(ix.globalReads || []).length} reads on globalThis/window/self · ` +
      `rows name ${named.length ? named.join(', ') : 'none'} · ${gc.readsOfRowGlobals} read${gc.readsOfRowGlobals === 1 ? '' : 's'} of them counted as touches · ` +
      `${gc.onRow.length} owner write${gc.onRow.length === 1 ? '' : 's'} on its row · ${gc.untraced.length} write${gc.untraced.length === 1 ? '' : 's'} not traced to a package (a local value, or a binding the tracer does not follow)`);
    for (const w of gc.notOnRow) print(`    NOT ON THE ROW: ${w.owner} publishes ${w.row} as the global "${w.name}" (${w.site}) — add it to the row's "globals", or a read of it elsewhere is no touch`);
    for (const w of gc.otherComponent) print(`    published outside its owner: ${w.component} writes ${w.row} to the global "${w.name}" (${w.site}); ${w.owner} owns it`);
    for (const w of gc.untraced.slice(0, 10)) print(`    not traced to a package: ${w.site} writes the global "${w.name}"`);
    if (gc.untraced.length > 10) print(`    … and ${gc.untraced.length - 10} more`);
  }
  if (args.json) {
    json.ledgerFacts = ledgerFacts(ix, { syntax: args.syntax.filter(q => /^[^#]+#[^#]+$/.test(q)), define: args.define, design });
    const lf = json.ledgerFacts;
    print(`  ledger facts: ${lf.states.length} module states · ${lf.exports.length} exports referenced from another file (declared there; ${lf.reexports} re-exports counted apart` +
      `${lf.couldNotLook ? `, ${lf.couldNotLook} files COULD NOT LOOK` : ''}) · ${Object.keys(lf.packages).length} packages with member uses · ${lf.syntax.length} syntax queries`);
    json.exit = planExit;
    RJ.writeReport(args.json, json); print(`  index written: ${args.json}`);
  }
  return planExit;
}

module.exports = { build, loadTypeScript, makeProgram, ledgerFacts, ownersOf, mappingId, main };
if (require.main === module) process.exit(main(process.argv.slice(2)));
