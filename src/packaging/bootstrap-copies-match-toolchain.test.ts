// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads two package manifests and runs pairs of pure helpers, one of them over a throwaway local git repository; no network, no GitHub.
/**
 * agent-org#715: THE TICK KEEPS SEVEN OF THE TOOLCHAIN'S HELPERS AS COPIES, AND THIS IS THE CHECK THAT SAYS WHEN ONE DRIFTED.
 *
 * `work-gate.ts`, `work-tick.ts` and `wake.ts` run from the host's installed checkout BEFORE any install, so nothing they reach can be a bare
 * `@hey-proxie/toolchain` import: a tick that cannot load raises nothing and the org sleeps (#2174, #535). The ceo ruled on agent-org#522 that
 * the stems they reach stay declared copies. A copy with no check is the `cross-repo-copies` defect (chairman, #4425), so: after install,
 * compare each copy with the toolchain's `lib/<stem>` at the version `package.json` declares. The comparison reads NAMES and BEHAVIOUR,
 * never text, so a copy that differs in a comment is not drift. Siblings in a11ign: `bootstrap-copies-match-toolchain.test.ts` (#4707),
 * `bootstrap-copies-gate-match-toolchain.test.ts` (#4591) and `bootstrap-copies-changed-match-toolchain.test.ts` (#4719).
 *
 * THE STEMS ARE DERIVED, NEVER LISTED: the closure of the three tick entries (`localImports`, the copy of `local-import-closure`), intersected
 * with the files whose header says `COPIED FROM`. An eighth copy the tick starts to reach is compared on the next run, by its exported names
 * and by every function that has a probe; one with no probe table is REPORTED, never skipped. A copy the tick stops reaching drops out.
 *
 * POSITIVE CONTROLS (each run on every compared stem, so an empty or an always-different comparison cannot pass):
 *   - the derivation is fed a synthetic tree and must return exactly the reached, headed file;
 *   - `compare` is fed a copy of the real source with a comment appended (no difference) and with an extra export (reported);
 *   - `compare` is fed the real toolchain module with each export replaced in turn, and each replacement must be reported by that export's OWN
 *     probe, which is what proves the probe table calls the thing it names.
 * The observable test below it checks the comparisons are not two silent answers (a refusal that exits, a fixture that resolves).
 *
 * NOT PROBED, and why: `changed-files`' and `cli-flags`' command-line entry is behind an `import.meta.url` guard against `process.argv[1]`, so
 * importing either side runs nothing. `repoRoot`'s default (`process.cwd()`) is not probed: a worker thread may not `chdir`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  INSTALLED, LIB, ROOT, STEMS, TICK_ENTRIES, TOOLCHAIN, VERSION, call, closureOf, copiedStemsIn, declaredRange, fixtures, inProcess, put, satisfies, scratch,
  type Context, type Module,
} from "./bootstrap-copies/copy-check-fixture.ts";
type Outcome = { value: unknown } | { threw: string };
type Probes = Record<string, Array<(module: Module, ctx: Context) => unknown>>;

/**
 * `refuseUnknownFlags` exits the process on refusal: capture the exit code and stderr instead of dying.
 * @param options the call's settings
 * @param options.module the toolchain module that holds `refuseUnknownFlags`
 * @param options.known the flags the command accepts
 * @param options.argv the arguments the command was run with
 * @param options.entryMatches whether the running script counts as the entry point
 */
function refusal({ module, known, argv, entryMatches }: { module: Module; known: string[]; argv: string[]; entryMatches: boolean }) {
  const lines: string[] = [];
  const script = process.argv[1] ? realpathSync(process.argv[1]) : fileURLToPath(import.meta.url);
  const entry = entryMatches ? pathToFileURL(script).href : "file:///not-this-script";
  const stub = stubExitAndConsole(lines);
  runUntilExit(module, { known, argv, entry }, stub.restore);
  return { exitCode: stub.exitCode(), lines };
}

function runUntilExit(module: Module, command: { known: string[]; argv: string[]; entry: string }, restore: () => void): void {
  try {
    call(module, "refuseUnknownFlags", command.known, { entry: command.entry, argv: command.argv, command: "probe" });
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "exit") throw error;
  } finally {
    restore();
  }
}

function stubExitAndConsole(lines: string[]): { restore: () => void; exitCode: () => unknown } {
  const realExit = process.exit;
  const realError = console.error;
  let exitCode: unknown = "no exit";
  process.exit = ((code?: number) => { exitCode = code; throw new Error("exit"); }) as typeof process.exit;
  console.error = (...parts: unknown[]) => { lines.push(parts.join(" ")); };
  return {
    restore: () => {
      process.exit = realExit;
      console.error = realError;
    },
    exitCode: () => exitCode,
  };
}

const KNOWN = ["--role=", "--list", "-v", "--verbose"];
const ARGVS = [[], ["--list"], ["--role=x", "-v"], ["--lst"], ["--rolee=x", "-q"], ["--", "--list"], ["a", "-e"]];

/** The same case as text for `blankComments`: a scanner that cannot tell a string from code blanks the import between the string and the closer. */
const GLOB_IN_A_STRING_TEXT = 'const glob = "agent/*";\nimport "./x.ts";\n/* the closer */';

const COMMENT_TEXTS = [
  "", "no comment at all", "a // line\nb", "/* block\nspans */ x", "// has /* an opener\ncode();\n/* later */ tail",
  "/* has // inside */ code // tail", '"//in a string" // real', "x /* a */ y /* b */ z", "line // one\r\nline // two\r\n", "/**/ empty",
  GLOB_IN_A_STRING_TEXT,
];
/** The text a `.tsx` file holds that a `.ts` one does not: a `//` and a quote in an element's text are text, and the comment after them is real. */
const JSX_TEXT = "<p>it's // text</p>\n/* real */ x";

/** The fake file system `worktree-resolution` takes by injection: the scope its links sit under, and the calls -- four links of the four kinds, one of which does not resolve. */
const FAKE_FS = {
  scope: "@a11ign",
  exists: (path: string) => path !== "/wt-without/node_modules/@a11ign",
  list: () => ["z-gone", "b-copy", "a-own", "c-foreign"],
  realpath: (path: string) => {
    const known: Record<string, string> = {
      "/wt": "/real/wt",
      "/wt/node_modules/@a11ign/a-own": "/real/wt/packages/a",
      "/wt/node_modules/@a11ign/b-copy": "/real/wt/node_modules/.store/b",
      "/wt/node_modules/@a11ign/c-foreign": "/elsewhere/packages/c",
    };
    if (path in known) return known[path];
    throw new Error(`ENOENT ${path}`);
  },
};
const OWN_ONLY_FS = { ...FAKE_FS, list: () => ["a-own"] };

/** What each stem is probed with. A function exported by a copy and named in no table is reported by `compare`, never passed over. */
const PROBE_TABLES: Record<string, () => Probes> = {
  "cli-flags": () => ({
    nameOf: ["--role=x", "--list", "-v", "plain", "--a=b=c", ""].map((arg) => (m: Module) => call(m, "nameOf", arg)),
    flagValue: [[["--role=x"], "role"], [["--role", "x"], "role"], [["--list"], "role"], [["--role="], "role"], [["--role=a", "--role=b"], "role"]]
      .map(([argv, name]) => (m: Module) => call(m, "flagValue", argv, name)),
    unknownFlags: ARGVS.map((argv) => (m: Module) => call(m, "unknownFlags", argv, KNOWN)),
    didYouMean: ["--lst", "--rolee", "--zzzzzzzzzz", "--verbos", "--listxxxx", "--listxxxxx"].map((flag) => (m: Module) => call(m, "didYouMean", flag, KNOWN)),
    refuseUnknownFlags: [
      ...ARGVS.map((argv) => (m: Module) => refusal({ module: m, known: KNOWN, argv, entryMatches: true })),
      (m) => refusal({ module: m, known: KNOWN, argv: ["--bogus"], entryMatches: false }),
      (m) => refusal({ module: m, known: [], argv: ["--bogus"], entryMatches: true }),
      (m) => call(m, "refuseUnknownFlags", KNOWN, { entry: "", argv: [] }),
    ],
  }),
  "git-env": () => {
    const env = { PATH: "/usr/bin", HOME: "/h", GIT_DIR: "/x", GIT_WORK_TREE: "/y", GIT_FUTURE_VAR: "1", NOT_GIT: "2" };
    return {
      KNOWN_GIT_REDIRECT_VARS: [(m) => m.KNOWN_GIT_REDIRECT_VARS],
      sandboxGitEnv: [
        (m) => inProcess({ env }, () => call(m, "sandboxGitEnv")),
        (m) => inProcess({ env }, () => call(m, "sandboxGitEnv", { GIT_AUTHOR_NAME: "a", EXTRA: "b" })),
        (m) => inProcess({ env: {} }, () => call(m, "sandboxGitEnv", {})),
      ],
    };
  },
  "npm-cli-executable": () => {
    const withPath = (path: string, extra: Record<string, string> = {}) => ({ env: { PATH: path, ...extra } });
    const names = ["npm", "npx"] as const;
    const scenario = (path: (ctx: Context) => string, extra: (ctx: Context) => Record<string, string> = () => ({})) =>
      (run: (m: Module) => unknown) => (m: Module, ctx: Context) => inProcess(withPath(path(ctx), extra(ctx)), () => run(m));
    const onBin = scenario((ctx) => ctx.bin);
    const onNothing = scenario((ctx) => join(ctx.dir, "empty"));
    return {
      npmCliScriptCandidates: names.flatMap((name) => [onBin((m) => call(m, "npmCliScriptCandidates", name)), onNothing((m) => call(m, "npmCliScriptCandidates", name))]),
      resolveNpmCliScript: names.flatMap((name) => [onBin((m) => call(m, "resolveNpmCliScript", name)), onNothing((m) => call(m, "resolveNpmCliScript", name))]),
      npmCliInvocation: names.map((name) => onNothing((m) => call(m, "npmCliInvocation", name, ["install", "--x"]))),
      pnpmCliInvocation: [
        scenario((ctx) => join(ctx.dir, "empty"), (ctx) => ({ npm_execpath: join(ctx.dir, "pnpm.cjs") }))((m) => call(m, "pnpmCliInvocation", ["run", "t"])),
        scenario((ctx) => join(ctx.dir, "empty"), (ctx) => ({ npm_execpath: join(ctx.dir, "not-pnpm.js") }))((m) => call(m, "pnpmCliInvocation", ["run", "t"])),
        onBin((m) => call(m, "pnpmCliInvocation", ["run", "t"])),
        onNothing((m) => call(m, "pnpmCliInvocation", ["run", "t"])),
        scenario((ctx) => ctx.cmd)((m) => call(m, "pnpmCliInvocation", ["run", "t"])),
        scenario((ctx) => ctx.cmdWithScript)((m) => call(m, "pnpmCliInvocation", ["run", "t"])),
      ],
    };
  },
  "changed-files": () => {
    const run = (range: string[], options: Record<string, unknown> = {}) => (m: Module, ctx: Context) => call(m, "changedFiles", range, { repoRoot: ctx.repo, ...options });
    return {
      changedFiles: [
        run(["origin/main...HEAD"]), run(["origin/main", "HEAD"]), run(["HEAD~1", "HEAD"]), run(["HEAD~1", "HEAD"], { pathspec: ["packages"] }),
        run(["HEAD~1", "HEAD"], { pathspec: ["scripts", "tools"] }), run(["HEAD", "HEAD"]), run(["HEAD~1", "HEAD"], { pathspec: [] }),
        (m, ctx) => call(m, "changedFiles", ["HEAD~1", "HEAD"], { repoRoot: join(ctx.dir, "no-such-repository") }),
      ],
    };
  },
  "local-import-closure": () => {
    const at = (ctx: Context, file: string) => join(ctx.imports, file);
    return {
      stripComments: COMMENT_TEXTS.map((text) => (m: Module) => call(m, "stripComments", text)),
      localImports: [
        (m, ctx) => call(m, "localImports", at(ctx, "a.ts")),
        (m, ctx) => call(m, "localImports", at(ctx, "b.ts")),
        (m, ctx) => call(m, "localImports", at(ctx, "no-such-file.ts")),
        (m, ctx) => call(m, "localImports", at(ctx, "after-glob.ts")),
      ],
      importedNamesFor: [
        (m, ctx) => call(m, "importedNamesFor", at(ctx, "a.ts"), at(ctx, "b.ts")),
        (m, ctx) => call(m, "importedNamesFor", at(ctx, "a.ts"), at(ctx, "c.ts")),
        (m, ctx) => call(m, "importedNamesFor", at(ctx, "a.ts"), at(ctx, "d.mjs")),
        (m, ctx) => call(m, "importedNamesFor", at(ctx, "a.ts"), at(ctx, "e.js")),
        (m, ctx) => call(m, "importedNamesFor", at(ctx, "a.ts"), at(ctx, "sub/index.ts")),
        (m, ctx) => call(m, "importedNamesFor", at(ctx, "a.ts"), at(ctx, "nowhere.ts")),
        (m, ctx) => call(m, "importedNamesFor", at(ctx, "b.ts"), at(ctx, "a.ts")),
        (m, ctx) => call(m, "importedNamesFor", at(ctx, "after-glob.ts"), at(ctx, "b.ts")),
        ...["only-mjs.mjs", "only-js.js", "ts-and-mjs.ts", "ts-and-mjs.mjs", "mjs-and-js.mjs", "mjs-and-js.js"]
          .map((file) => (m: Module, ctx: Context) => call(m, "importedNamesFor", at(ctx, "a.ts"), at(ctx, file))),
      ],
    };
  },
  "blank-comments": () => ({
    blankComments: [
      ...COMMENT_TEXTS.flatMap((text) => [(m: Module) => call(m, "blankComments", text), (m: Module) => call(m, "blankComments", text, { jsx: true })]),
      (m) => call(m, "blankComments", JSX_TEXT, { jsx: true }),
    ],
    isJsxFile: ["a.ts", "a.tsx", "a.jsx", "a.mjs", "A.TSX", "dir.tsx/a.ts"].map((file) => (m: Module) => call(m, "isJsxFile", file)),
  }),
  "worktree-resolution": () => {
    const real = (name: string) => (m: Module, ctx: Context) => call(m, "worktreeResolution", ctx.kinds[name]);
    const verdicts = (env: Record<string, string>, deps: typeof FAKE_FS) => (m: Module) => call(m, "suiteStartVerdict", "/wt", { env, ...deps });
    const kindNames = ["allOwn", "stale", "foreign", "dangling", "bare"];
    return {
      RESOLUTION: [(m) => m.RESOLUTION],
      OVERRIDE_ENV: [(m) => m.OVERRIDE_ENV],
      classifyResolvedPath: [
        ["/wt", "/wt/node_modules/@a11ign/x"], ["/wt", "/wt/packages/x"], ["/wt", "/other/packages/x"], ["/wt", "/other/node_modules/.store/x"],
        ["/wt", "/wt"], ["/wt", "/wtx/packages/x"], ["/wt", "/other"],
      ].map(([worktree, resolved]) => (m: Module) => call(m, "classifyResolvedPath", worktree, resolved)),
      resolvedScopeEntries: [
        (m) => call(m, "resolvedScopeEntries", "/wt", FAKE_FS),
        (m) => call(m, "resolvedScopeEntries", "/wt-without", FAKE_FS),
        (m) => call(m, "resolvedScopeEntries", "/wt-unresolvable", { ...FAKE_FS, realpath: () => { throw new Error("ENOENT"); } }),
        ...kindNames.map((name) => (m: Module, ctx: Context) => call(m, "resolvedScopeEntries", ctx.kinds[name])),
      ],
      worktreeResolution: [
        (m) => call(m, "worktreeResolution", "/wt", FAKE_FS), (m) => call(m, "worktreeResolution", "/wt", OWN_ONLY_FS), (m) => call(m, "worktreeResolution", "/wt-without", FAKE_FS),
        ...kindNames.map(real),
        (m, ctx) => call(m, "worktreeResolution", ctx.kinds.unscoped),
      ],
      resolutionLine: [
        (m) => call(m, "resolutionLine", "/wt", call(m, "worktreeResolution", "/wt", FAKE_FS)),
        (m) => call(m, "resolutionLine", "/wt", call(m, "worktreeResolution", "/wt", OWN_ONLY_FS)),
        (m) => call(m, "resolutionLine", "/wt", call(m, "worktreeResolution", "/wt-without", FAKE_FS)),
        (m) => call(m, "resolutionLine", "/wt", { kind: "stale-copy", scope: "@a11ign", entries: [{ kind: "stale-copy" }, { kind: "own-packages" }], checkouts: [] }),
        (m) => call(m, "resolutionLine", "/wt", { kind: "other-checkout", scope: "@a11ign", entries: [{ kind: "other-checkout" }], checkouts: ["/a", "/b"] }),
      ],
      suiteStartVerdict: [
        verdicts({}, FAKE_FS), verdicts({ TOOLCHAIN_ALLOW_FOREIGN_RESOLUTION: "1" }, FAKE_FS), verdicts({ TOOLCHAIN_ALLOW_FOREIGN_RESOLUTION: "0" }, FAKE_FS),
        verdicts({}, OWN_ONLY_FS), (m: Module) => call(m, "suiteStartVerdict", "/wt-without", { env: {}, ...FAKE_FS }),
      ],
    };
  },
};

function assertReplacementReported({ stem, name, reference, probes }: { stem: string; name: string; reference: Module; probes: Probes }): void {
  const drifted = { ...reference, [name]: typeof reference[name] === "function" ? () => "drifted" : { drifted: true } };
  const reported = compare({ reference, copy: drifted, probes, ctx: fixtures() });
  assert.ok(reported.some((line) => line.startsWith(`${name} probe `)), `replacing ${stem}.${name} was not reported by a probe of ${name}: ${JSON.stringify(reported)}`);
}

/**
 * Every way `copy` differs from `reference`: the exported names, then each probe's outcome. Empty means no drift.
 * @param options the modules and probes compared
 * @param options.reference the toolchain's module, the answer the copy must match
 * @param options.copy the copy under test
 * @param options.probes the probes run on both modules
 * @param options.ctx the fixtures the probes read
 */
function compare({ reference, copy, probes, ctx }: { reference: Module; copy: Module; probes: Probes; ctx: Context }): string[] {
  const differences: string[] = [];
  const left = Object.keys(reference).sort();
  const right = Object.keys(copy).sort();
  if (JSON.stringify(left) !== JSON.stringify(right)) differences.push(`exports differ: toolchain [${left}] vs copy [${right}]`);
  for (const name of new Set([...left, ...right])) {
    if (!(name in probes)) differences.push(`${name} is exported and has no probe`);
  }
  for (const [name, runs] of Object.entries(probes)) {
    runs.forEach((run, index) => {
      const want = outcomeOf(() => run(reference, ctx));
      const got = outcomeOf(() => run(copy, ctx));
      try {
        assert.deepEqual(got, want);
      } catch {
        differences.push(`${name} probe ${index}: toolchain ${JSON.stringify(want)} vs copy ${JSON.stringify(got)}`);
      }
    });
  }
  return differences;
}

function outcomeOf(run: () => unknown): Outcome {
  try {
    return { value: run() };
  } catch (error) {
    return { threw: error instanceof Error ? error.message : String(error) };
  }
}

const importFile = async (path: string): Promise<Module> => import(pathToFileURL(path).href);
const toolchainModule = async (stem: string): Promise<Module> => import(`${TOOLCHAIN}/lib/${stem}`);
const copyModule = async (stem: string): Promise<Module> => importFile(join(LIB, `${stem}.ts`));

/** A copy of the real `stem` source and the files it imports, laid out as in `src/lib`, with `edit` applied to the stem's own text. */
async function alteredCopy(stem: string, edit: (text: string) => string): Promise<Module> {
  const root = scratch("altered");
  put(join(root, "package.json"), '{ "type": "module" }\n');
  for (const file of closureOf([join(LIB, `${stem}.ts`)])) assertAndLayOut({ root, stem, file, edit });
  return importFile(join(root, "lib", `${stem}.ts`));
}

function assertAndLayOut({ root, stem, file, edit }: { root: string; stem: string; file: string; edit: (text: string) => string }): void {
  assert.ok(!relative(LIB, file).startsWith(".."), `${stem} imports ${file}, outside src/lib: the altered copy cannot be laid out beside it`);
  const text = readFileSync(file, "utf8");
  put(join(root, "lib", relative(LIB, file)), file === join(LIB, `${stem}.ts`) ? edit(text) : text);
}


test(`the installed ${TOOLCHAIN} (${VERSION}) satisfies the version package.json declares (${declaredRange()})`, () => {
  assert.ok(INSTALLED, `${TOOLCHAIN} is not installed under any node_modules above ${ROOT}: run the install first, this comparison is for after it`);
  assert.ok(satisfies(INSTALLED.version, declaredRange()),
    `${TOOLCHAIN}@${INSTALLED.version} is installed at ${INSTALLED.dir} but package.json declares ${declaredRange()}: the copies would be compared with a version the tool does not claim`);
});

test("the version check reads ranges: an install the manifest does not declare is refused, one it does is accepted", () => {
  const cases: Array<[string, string, boolean]> = [
    ["0.7.1", "^0.7.0", true], ["0.7.0", "^0.7.0", true], ["0.8.0", "^0.7.0", false], ["0.6.9", "^0.7.0", false], ["0.1.2", "^0.7.0", false],
    ["1.2.3", "^1.2.0", true], ["2.0.0", "^1.2.0", false], ["1.1.9", "^1.2.0", false], ["0.0.3", "^0.0.3", true], ["0.0.4", "^0.0.3", false],
    ["1.2.9", "~1.2.0", true], ["1.3.0", "~1.2.0", false], ["1.2.3", "1.2.3", true], ["1.2.4", "1.2.3", false], ["0.7.1-beta.1", "^0.7.0", false],
  ];
  for (const [version, range, expected] of cases) assert.equal(satisfies(version, range), expected, `${version} against ${range}`);
  assert.throws(() => satisfies("1.0.0", ">=1.0.0"), /teach `satisfies` that form/);
});

test("the stems are derived from the tick's closure and every one is reached", () => {
  const closure = closureOf(TICK_ENTRIES);
  for (const entry of TICK_ENTRIES) assert.ok(closure.includes(entry), `${entry} is not in its own closure: the walk found nothing`);
  assert.ok(closure.length > TICK_ENTRIES.length, "the closure of the tick is only its three entries, so the walk followed no import");
  assert.ok(STEMS.length > 0, "no `// COPIED FROM` file is in the tick's closure: the comparison below has nothing to compare, and the control that proves the walk works is the next test");
  for (const stem of STEMS) assert.ok(closure.includes(join(LIB, `${stem}.ts`)), `${stem} was derived without being in the closure`);
});

test("positive control: the derivation returns the headed file the entry reaches, and neither an unheaded one it reaches nor a headed one it does not", () => {
  const root = scratch("derive");
  const lib = join(root, "lib");
  const header = (name: string) => `#!/usr/bin/env node\n// COPIED FROM \`pkg/${name}.ts\` at abc1234 (#1): a test copy.\n// ==== end of copy header ====\nexport {};\n`;
  put(join(root, "entry.ts"), 'import "./lib/reached-copy.ts";\nimport "./lib/reached-plain.ts";\n// import "./lib/in-a-comment.ts";\n');
  put(join(lib, "reached-copy.ts"), `${header("reached-copy")}import "./second-hop-copy.ts";\n`);
  put(join(lib, "second-hop-copy.ts"), header("second-hop-copy"));
  put(join(lib, "reached-plain.ts"), "export {};\n");
  put(join(lib, "unreached-copy.ts"), header("unreached-copy"));
  put(join(lib, "in-a-comment.ts"), header("in-a-comment"));
  assert.deepEqual(copiedStemsIn(closureOf([join(root, "entry.ts")]), lib), ["reached-copy", "second-hop-copy"]);
});

test("the stems and the toolchain version this run compares are named, and each has a probe table", () => {
  console.log(`bootstrap-copies: comparing ${STEMS.length} copies [${STEMS.join(", ")}] with ${TOOLCHAIN}@${VERSION} (declared ${declaredRange()})`);
  assert.ok(STEMS.every((stem) => stem in PROBE_TABLES), `no probe table for [${STEMS.filter((stem) => !(stem in PROBE_TABLES))}]: add one to PROBE_TABLES, the stem is compared by its exported names only until then`);
});

for (const stem of STEMS) {
  test(`src/lib/${stem}.ts behaves like ${TOOLCHAIN}/lib/${stem} at ${VERSION}`, async () => {
    const probes = PROBE_TABLES[stem]?.() ?? {};
    const reference = await toolchainModule(stem);
    const copy = await copyModule(stem);
    assert.ok(Object.keys(reference).length > 0, `${TOOLCHAIN}/lib/${stem} exports nothing: the comparison would pass anything`);
    for (const [name, value] of Object.entries(copy)) {
      if (typeof value === "function") assert.notEqual(value, reference[name], `${stem}.${name} is the toolchain's own function: both sides are one module and nothing was compared`);
    }
    assert.deepEqual(compare({ reference, copy, probes, ctx: fixtures() }), [], `${stem} has drifted from ${TOOLCHAIN}@${VERSION}`);
  });
}

for (const stem of STEMS.filter((name) => name in PROBE_TABLES)) {
  test(`positive control: the comparison for ${stem} passes a copy altered only in a comment and reports an extra export`, async () => {
    const probes = PROBE_TABLES[stem]();
    const reference = await toolchainModule(stem);
    const commented = await alteredCopy(stem, (text) => `${text}\n// a comment only, not drift\n`);
    assert.deepEqual(compare({ reference, copy: commented, probes, ctx: fixtures() }), compare({ reference, copy: await copyModule(stem), probes, ctx: fixtures() }),
      "a copy that differs only in a comment must read exactly as the unaltered copy does");
    const extended = await alteredCopy(stem, (text) => `${text}\nexport const driftedExport = 1;\n`);
    assert.match(compare({ reference, copy: extended, probes, ctx: fixtures() }).join("\n"), /driftedExport/, "an export the toolchain does not have must be reported");
  });

  test(`positive control: each export of ${stem} replaced in turn is reported by its own probe`, async () => {
    const probes = PROBE_TABLES[stem]();
    const reference = await toolchainModule(stem);
    assert.deepEqual(compare({ reference, copy: { ...reference }, probes, ctx: fixtures() }), [], "the unaltered pair must report nothing, or every replacement below is reported for the wrong reason");
    for (const name of Object.keys(reference)) {
      assertReplacementReported({ stem, name, reference, probes });
    }
  });
}

test("the fixtures are observable: the comparisons do not pass on two silent or empty answers", async () => {
  const ctx = fixtures();
  const flags = await toolchainModule("cli-flags");
  const refused = refusal({ module: flags, known: KNOWN, argv: ["--lst"], entryMatches: true });
  assert.equal(refused.exitCode, 2, "the toolchain's refusal must exit 2 for the refusal probes to compare anything");
  assert.match(refused.lines.join("\n"), /did you mean --list/);
  assert.equal(refusal({ module: flags, known: KNOWN, argv: ["--lst"], entryMatches: false }).exitCode, "no exit");

  const git = await toolchainModule("git-env");
  assert.ok(!Object.keys(inProcess({ env: { GIT_DIR: "/x", KEEP: "1" } }, () => call(git, "sandboxGitEnv") as Record<string, string>)).includes("GIT_DIR"));

  const npm = await toolchainModule("npm-cli-executable");
  const candidates = inProcess({ env: { PATH: ctx.bin } }, () => call(npm, "npmCliScriptCandidates", "npm") as string[]);
  assert.equal(candidates.at(-1), join(ctx.bin, "npm-cli.js"), "the PATH-derived candidate must be the fixture's, or the PATH probes compare the node install's alone");
  assert.equal((inProcess({ env: { PATH: ctx.cmdWithScript } }, () => call(npm, "pnpmCliInvocation", ["x"]) as { args: string[] })).args.length, 2);

  const changed = await toolchainModule("changed-files");
  assert.deepEqual((call(changed, "changedFiles", ["origin/main...HEAD"], { repoRoot: ctx.repo }) as string[]).sort(),
    ["docs/guide.md", "packages/evidence/src/new.ts", "packages/judge/src/a.ts", "scripts/move-me.mjs", "tools/move-me.mjs"]);

  const closure = await toolchainModule("local-import-closure");
  assert.deepEqual((call(closure, "localImports", join(ctx.imports, "a.ts")) as string[]).map((file) => relative(ctx.imports, file)),
    ["b.ts", "c.ts", "d.mjs", "e.js", "sub", "b.ts", "c.ts", "d.mjs", "only-mjs.mjs", "only-js.js", "ts-and-mjs.ts", "mjs-and-js.mjs"]);  assert.deepEqual(call(closure, "importedNamesFor", join(ctx.imports, "a.ts"), join(ctx.imports, "only-mjs.mjs")), ["fromMjs"]);
  assert.deepEqual(call(closure, "importedNamesFor", join(ctx.imports, "a.ts"), join(ctx.imports, "b.ts")), ["b", "y", "z"]);
  assert.deepEqual((call(closure, "localImports", join(ctx.imports, "after-glob.ts")) as string[]).map((file) => relative(ctx.imports, file)), ["b.ts"]);
  assert.deepEqual(call(closure, "importedNamesFor", join(ctx.imports, "after-glob.ts"), join(ctx.imports, "b.ts")), ["b"]);

  const blanking = await toolchainModule("blank-comments");
  assert.ok((call(blanking, "blankComments", GLOB_IN_A_STRING_TEXT) as string).split("\n").includes('import "./x.ts";'), "the toolchain's blankComments must keep the import after a `/*` in a string, or the new text probes compare two blanked answers");
  assert.equal(call(blanking, "isJsxFile", "a.tsx"), true);
  assert.equal(call(blanking, "isJsxFile", "a.ts"), false);

  const resolution = await toolchainModule("worktree-resolution");
  const kindOf = (name: string) => (call(resolution, "worktreeResolution", ctx.kinds[name]) as { kind: string }).kind;
  assert.deepEqual(["allOwn", "stale", "foreign", "dangling", "bare"].map(kindOf),
    ["own-packages", "stale-copy", "other-checkout", "nothing-linked", "nothing-linked"]);
  assert.equal((call(resolution, "suiteStartVerdict", "/wt", { env: {}, ...FAKE_FS }) as { action: string }).action, "refuse");
});
