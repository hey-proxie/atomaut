/**
 * The wide-search rule (HEY-482) over a made-up host: each program and guarded folder refused, however the command reaches it, and every narrow form allowed.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { threadCpuMs } from "../../lib/thread-cpu-fixture.ts";
import { defaultSearchRoots, searchRootsOf } from "./search-roots.ts";
import { judgeSearch, wideSearchRefusal } from "./wide-search.ts";
import type { SearchHost } from "./wide-search.types.ts";

const HOME = "/u/kim";
const settings = { clones: { web: "/u/kim/code/web", api: "/u/kim/code/api" }, worktreeRoot: "/srv/trees", stateDir: "/u/kim/state/board" };
const host: SearchHost = { roots: searchRootsOf(settings, HOME), real: (path) => path };
const WORKTREE = "/srv/trees/T-1/web";

const bash = (command: string, cwd = WORKTREE): string | undefined => wideSearchRefusal({ tool: "Bash", input: { command }, cwd }, host);

function assertRefused(commands: readonly string[]): void {
  for (const command of commands) assert.ok(bash(command) !== undefined, `refused: ${command}`);
}

function assertAllowed(commands: readonly string[], cwd?: string): void {
  for (const command of commands) assert.equal(bash(command, cwd), undefined, `allowed: ${command}`);
}

test("HEY-482: each search program is refused at the folder of all worktrees", () => {
  assertRefused([
    "grep -r held /srv/trees", "grep -R held /srv/trees", "grep --recursive held /srv/trees", "grep -rn -e held -e other /srv/trees", "grep -d recurse held /srv/trees", "egrep -r held /srv/trees", "fgrep -r held /srv/trees", "zgrep -r held /srv/trees",
    "ugrep -r held /srv/trees", "ug -rli held /srv/trees", "rg held /srv/trees", "rg --files /srv/trees", "rg -e held /srv/trees", "find /srv/trees -name x", "bfs /u/kim/code/web /srv/trees -name x", "bfs -name x -f /srv/trees",
    "fd held /srv/trees", "fdfind held /srv/trees", "fd --search-path /srv/trees held", "fd --base-directory /srv held trees", "fd held /srv/trees -x echo {} ;", "du -sh /srv/trees", "du -d1 /srv/trees", "du --max-depth=1 /srv/trees", "ls -R /srv/trees", "ls -laR /srv/trees", "ls --recursive /srv/trees",
  ]);
});

test("HEY-482: each guarded folder is refused, and so is any folder above one", () => {
  assertRefused(["/", "/u", "/u/kim", "/u/kim/code", "/srv", "/srv/trees", "/u/kim/state", "/u/kim/state/board", "/u/kim/state/board/tickets", "/u/kim/state/board/tickets/writer", "/srv/trees/writer", "/u/kim/.cache", "/u/kim/.local", "/u/kim/.local/share",
    "/u/kim/code/web/results", "/u/kim/code/api/captures", "/srv/trees/T-2/web/results", "/srv/trees/T-2/web/captures/"].map((folder) => `find ${folder} -name x`));
});

test("HEY-482: the command is read behind cd, a pipe, a subshell, bash -c, ~, $HOME, a relative path, a variable, a loop and a budget run", () => {
  assertRefused([
    "cd /srv/trees && rg held", "cd /srv/trees; ls | grep -r held", "cat x | find /srv/trees", "(cd /srv && grep -r held trees)", 'bash -c "rg held /srv/trees"', "sh -c 'cd /srv/trees && du -sh .'",
    "rg held ~", "rg held ~/code", 'rg held "$HOME"', "rg held ${HOME}/code", "grep -r held ../..", "R=/srv; rg held $R/trees", 'export R=/srv/trees && rg held "$R"', "for d in a /srv/trees; do grep -r held $d; done",
    "atomaut budget run --name=s -- rg held /srv/trees", "node /t/src/bin.ts budget run --name=s -- du -sh /srv/trees", "atomaut process start --name=s -- find /srv/trees", "timeout 60 nice -n 10 find /srv/trees", "env A=1 find /", "cd && rg held",
    "echo start; X=$(find /srv/trees -name x)", "for d in /u/kim/code/*; do cd $d; rg held; done", "cd /srv/trees && grep -r held $PWD", "rg held /u/kim/{code,notes}", "ls /x | xargs -I{} grep -r {} /srv/trees", "echo 'rg held /srv/trees' | bash",
  ]);
});

test("HEY-482: a sibling set, and every child of a guarded folder, are refused as a glob", () => {
  assertRefused(["grep -r held /u/kim/code/web-*", "du -sh /srv/trees/T-4*", "find /u/kim/state/board/tickets/T-* -name x", "du -sh /u/kim/code/*", "grep -r held /srv/trees/*/web", "ls -R /u/kim/*", "find /u/kim/code/*/results", "find /u/kim/code/web/results/*"]);
});

test("HEY-482: one worktree, one ticket's folder, one result folder, a clone, git grep and file globs are allowed", () => {
  assertAllowed([
    "rg held", "grep -r held .", `find ${WORKTREE} -name x`, "du -sh /srv/trees/T-1", "find /u/kim/state/board/tickets/T-1", "grep -r held /u/kim/code/web/results/run-1", "find /srv/trees/T-1/web/captures/a", "rg held /u/kim/code/web",
    "du -sh /u/kim/.cache/board", "find /u/kim/.local/share/thing", "git grep held", "cd /u/kim/code/web && git grep held -- /srv/trees", "git ls-files", "grep held /u/kim/state/board/tickets/*/brief.md", "grep -rh held /u/kim/state/board/tickets/*/brief.md",
    "grep held /u/kim/code/*/*.md", "find /u/kim/monitoring*", "find /u/kim/code/web/src/x-*", "rg held /u/kim/code/{web,api}/src", "grep held /srv/trees", "ls /srv/trees", "ls -r /srv/trees", "grep -r /srv/trees .", "grep -r -e /srv/trees src", "rg /srv/trees docs",
  ]);
});

test("HEY-482: a depth of two or less is allowed, and three is not; du has no such exception", () => {
  assertAllowed(["find /srv/trees -maxdepth 1", "find /srv/trees -maxdepth 2 -name x", "bfs /srv -maxdepth 2", "rg --max-depth 2 held /srv/trees", "rg -d1 held /srv/trees", "rg --maxdepth=2 held /srv/trees", "fd -d 2 held /srv/trees", "fd --exact-depth 1 held /srv/trees", "ugrep -r -2 held /srv/trees", "ugrep -r --depth=1,2 held /srv/trees"]);
  assertRefused(["find /srv/trees -maxdepth 3", "rg -d 3 held /srv/trees", "fd --max-depth=3 held /srv/trees", "ugrep -r -3 held /srv/trees", "du -d1 /srv/trees", "du -s /srv/trees"]);
});

test("HEY-482: text that only mentions a search, another machine's disk, piped input and what cannot be read are allowed", () => {
  assertAllowed(["echo 'find / -name x'", "cat <<EOF\nrg held /srv/trees\nEOF", "git commit -m 'no more grep -r / here'", "ssh box find / -name x", "ssh box 'rg held /srv/trees'", "rg --version /", "grep --help", "du --files0-from=list"], "/srv/trees");
  assertAllowed(["ls | rg held", "rg held < file", "rg held <<< 'text'", "rg held <<EOF\nx\nEOF"], "/srv/trees");
  assertAllowed(["rg held $WHERE", "rg held $(pwd)/..", 'grep -r held "${A:-/}"', "cd $X && rg held", "cd - && rg held", "read d; grep -r held $d", "cat list | xargs grep -r held", "cat list | xargs du -sh"]);
  assert.equal(judgeSearch({ tool: "Bash", input: { command: "rg held $WHERE; du $(ls)" }, cwd: WORKTREE }, host).unread, 2, "each unread root is counted");
  assert.equal(wideSearchRefusal({ tool: "Bash", input: { command: "rg held" } }, host), undefined, "with no directory, a relative root is unread");
});

test("HEY-482: a moved folder is compared as written and as the disk resolves it, on both sides", () => {
  const linked: SearchHost = { roots: host.roots, real: (path) => path.replace(/^\/old\/trees/, "/srv/trees").replace(/^\/u\/kim\/code/, "/disk/code") };
  const judged = (command: string) => wideSearchRefusal({ tool: "Bash", input: { command }, cwd: WORKTREE }, linked);
  assert.ok(judged("find /old/trees") !== undefined, "the root resolves to a guarded folder");
  assert.ok(judged("find /disk/code") !== undefined, "the guarded folder resolves to the root");
  assert.ok(judged("find /disk/code/web/results") !== undefined, "and so does a clone");
});

test("HEY-482: the Grep and Glob tools are judged by their path, and a Glob by its pattern's fixed start and depth", () => {
  const tool = (name: string, input: Record<string, unknown>, cwd = WORKTREE) => wideSearchRefusal({ tool: name, input, cwd }, host);
  assert.ok(tool("Grep", { pattern: "x", path: "/srv/trees" }) !== undefined);
  assert.ok(tool("Grep", { pattern: "x", path: "~" }) !== undefined);
  assert.ok(tool("Grep", { pattern: "x" }, "/u/kim/code") !== undefined, "no path is the current directory");
  assert.equal(tool("Grep", { pattern: "/srv/trees", path: WORKTREE }), undefined);
  assert.equal(tool("Grep", { pattern: "x" }), undefined);
  assert.ok(tool("Glob", { pattern: "**/*.ts", path: "/u/kim" }) !== undefined);
  assert.ok(tool("Glob", { pattern: "/srv/trees/**/x" }) !== undefined);
  assert.ok(tool("Glob", { pattern: "code/*/src/*.ts", path: "/u/kim" }) !== undefined, "three parts is past a small depth");
  assert.ok(tool("Glob", { pattern: "**/x" }, "/srv/trees") !== undefined);
  assert.ok(tool("Glob", { pattern: "web-*/**", path: "/u/kim/code" }) !== undefined);
  assert.equal(tool("Glob", { pattern: "*/*.md", path: "/srv/trees" }), undefined, "a small depth");
  assert.equal(tool("Glob", { pattern: "**/*.ts" }), undefined, "inside one worktree");
  assert.equal(tool("Glob", { pattern: "web/src/**/*.ts", path: "/u/kim/code" }), undefined, "its fixed start is one repository");
  assert.equal(tool("Read", { file_path: "/srv/trees" }), undefined);
  assert.equal(tool("Grep", { pattern: "x", path: "$WHERE" }), undefined, "a path that cannot be read");
  for (const pattern of ["/u/kim/state/board/tickets/*/brief.md", "/u/kim/.zshrc", "/u/kim/.cache/run.log", "/u/kim/code/web/results/summary.json"]) assert.equal(tool("Glob", { pattern }), undefined, pattern);
  assert.equal(tool("Glob", { pattern: "results/*/summary.json" }), undefined);
});

test("HEY-482: where the shell may not be where the text reads, a relative root is allowed", () => {
  const code = "/u/kim/code";
  assertAllowed([`pushd ${code} > /dev/null; popd > /dev/null; rg x`, "pushd ~ && ls && popd && rg x", "pushd; rg x", "cd web 2>/dev/null || cd ~; rg x", `cd ${code}/web || cd ..; rg x`, "if false; then cd ~; fi; rg x",
    "D=src; if false; then D=~; fi; rg x $D", "D=src; [ -d src ] || D=~; rg x $D", "D=~; [ -d src ] || D=src; rg x $D", "true || rg x"]);
  assertRefused(["cd /srv/trees; true || rg x", "cd /srv/trees || exit 1; rg x", "rg x src || rg x ~", "if true; then rg x /srv/trees; fi", "popd; rg x /srv/trees"]);
});

test("HEY-482: a cd in a pipeline, a subshell, a substitution or a background job moves nothing after it", () => {
  assertAllowed([
    "cd /srv/trees | cat; rg x", "ls | cd /srv/trees; rg x", "ls | cd /srv/trees | cat; rg x", "(cd /srv/trees); rg x", "echo $(cd /srv/trees); rg x", "bash -c 'cd /srv/trees'; rg x", "{ cd /srv/trees; } | cat; rg x", "ls | { cd /srv/trees; }; rg x",
    "ls | while read d; do cd /srv/trees; done; rg x", "for d in a; do cd /srv/trees; done | cat; rg x", "cd /srv/trees & rg x", "{ cd /srv/trees; } & rg x", "(D=~); rg x $D", "D=~ | cat; rg x $D", "echo $(D=~); rg x $D",
  ]);
  assertRefused(["cd /srv/trees; rg x", "cd /srv/trees; ls | rg x src /srv/trees", "(cd /srv/trees; rg x)", "cd /srv/trees | cat; rg x /srv/trees", "{ cd /srv/trees; rg x; } | cat", "ls | { cd /srv/trees; rg x .; }", "{ cd /srv/trees; }; rg x", "echo $(cd /srv/trees; rg x)", "ls & cd /srv/trees; rg x", "D=~; (true); rg x $D"]);
});

test("HEY-482: a function's cd moves nothing until the function is called, and then the directory is one that cannot be read", () => {
  assertAllowed([
    "f() { cd /srv/trees; }; rg x", "function f { cd /srv/trees; }; rg x", "function f() { ls; cd /srv/trees; }; rg x", "f() {\n  cd /srv/trees\n}\nrg x", "f() (cd /srv/trees); f; rg x", "f() { cd /srv/trees; }; f; rg x",
    "f() { cd /srv/trees; }; g() { f; }; g; rg x", "f() { cd src; }; cd /srv/trees; f; rg x", "f() { D=src; }; D=~; f; rg x $D", "f() { D=~; }; D=src; rg x $D", "function f { ls; cd /srv/trees; }; rg x", "function f { cd src; }; cd /srv/trees; f; rg x", "f() { cd src; }; g() { f; }; cd /srv/trees; g; rg x",
  ]);
  assertRefused(["f() { cd /srv/trees; }; f; rg x /srv/trees", "f() { cd src; }; f; cd /srv/trees; rg x", "f() { cd src; }; (f); cd /srv/trees; true; rg x", "cd /srv/trees; f() { cd src; }; (f); rg x", "cd /srv/trees; f() { echo; }; f; rg x", "f() { rg x /srv/trees; }", "true; true; true; { cd /srv/trees; }; rg x", "cd /srv/trees; (f() { cd src; }); f; rg x"]);
});

test("HEY-482: a cd after && holds through its list, and what follows the list is unread", () => {
  assertAllowed(["false && cd /srv/trees; rg x", "test -d x && cd /srv/trees || exit 1\nrg x"]);
  assertRefused(["true && cd /srv/trees && rg x", "test -d x && cd /srv/trees; rg x /srv/trees", "cd /srv/trees && ls; rg x", "(false && cd src); cd /srv/trees; rg x", "cd /srv/trees; (false && cd src); rg x", "true && cd /srv/trees || exit 1 && rg x", "true && cd /srv/trees && ls | grep -r held", "(ls) & cd /srv/trees; rg x"]);
});

test("HEY-482: a cd in a branch or a loop that may not run leaves the directory after it unread", () => {
  assertAllowed(["if false; then :; cd /srv/trees; fi; rg x", "while false; do cd /srv/trees; done; rg x", "until true; do cd /srv/trees; done; rg x", "case $x in a) cd /srv/trees;; esac; rg x"]);
  assertRefused(["cd /srv/trees; if true; then :; fi; rg x", "if cd src; then :; fi; cd /srv/trees; rg x", "for d in a; do cd /srv/trees; done; rg x", "cd /srv/trees; { cd .; }; rg x"]);
});

test("HEY-482: a cd goes where its variables say when it runs, not where they say later", () => {
  assertAllowed(["D=src; cd $D; D=/srv/trees; rg x"]);
  assertRefused(["D=/srv/trees; cd $D; D=src; rg x"]);
});

test("HEY-482: after a call of a function whose subshell holds a cd the directory is unread", () => {
  assertAllowed(["cd /srv/trees; f() { (cd /tmp); }; f; rg x"]);
});

test("HEY-482: the time to read a long command grows with its length, not with its square", () => {
  const long = [`${"x | ".repeat(100_000)}grep -r x /srv/trees`, `${"(cd a) | ".repeat(5000)}rg x /srv/trees`, `${"if a; then ".repeat(5000)}rg x /srv/trees${"; fi".repeat(5000)}`, `${"v=1; f() { cd a; }; f; (rg y src); ".repeat(2000)}rg x /srv/trees`];
  assert.ok(threadCpuMs(() => assertRefused(long)) < 10_000);
});

test("HEY-482: a ) of a case pattern closes no shell, so a piped case is read to its end", () => {
  assertAllowed(["case x in a) cd /srv/trees;; esac | cat; ls; rg x", "f() { case x in a) echo;; b) ls;; esac; }; rg x"]);
  assertRefused(["case x in a) echo;; esac | cat; ls; rg x /srv/trees", "(cd src); case x in a) echo;; esac | cat; rg x /srv/trees"]);
});

test("HEY-482: a searching program is known by its name however it is quoted or broken over lines", () => {
  assertRefused([String.raw`r\g x /srv/trees`, `"r"'g' x /srv/trees`, "r\\\ng x /srv/trees"]);
});

test("HEY-482: a search inside a container reads the container's disk", () => {
  assertAllowed(["docker exec box sh -c 'du -sh /'", "docker run --rm img bash -c 'find / -name x'", "podman run img sh -c 'grep -r x /'", "kubectl exec p -- sh -c 'find / -name x'", "docker compose exec web sh -lc 'ls -R /'",
    "echo 'find / -name x' | docker exec -i box sh", "docker exec -i box bash <<EOF\nfind /\nEOF"]);
});

test("HEY-482: find's paths are read wherever they stand, as bfs takes them, and a word an option or a test takes is none", () => {
  assertRefused([
    "find -maxdepth 3 /srv/trees -name x", "bfs -maxdepth 3 /srv/trees", "find -name x /srv/trees", "find -L -type f /srv/trees -size +1M", "find web -name x /srv/trees", String.raw`find -exec ls {} \; /srv/trees`, "find -exec ls {} + /srv/trees",
    "find ! -name x /srv/trees", "find -fprintf out fmt /srv/trees", "find -newer ref /srv/trees", "find -newermt yesterday /srv/trees", "cd /srv/trees; find ! -name x", "find -maxdepth 1 -maxdepth 3 /srv/trees",
  ]);
  assertAllowed(["find -maxdepth 2 /srv/trees -name x", "bfs -maxdepth 1 /srv/trees", "find -maxdepth 3 -maxdepth 1 /srv/trees"]);
  const values = ["-name", "-iname", "-path", "-ipath", "-wholename", "-iwholename", "-regex", "-samefile", "-newer", "-anewer", "-cnewer", "-neweraa", "-lname", "-printf", "-fprint", "-fprint0", "-fls", "-files0-from"];
  assertAllowed(values.map((each) => `find web ${each} /srv/trees`));
  assertAllowed(["find web -fprintf /srv/trees /srv/trees", "find web -exec ls + /srv/trees {} +", "find web -exec ls /srv/trees", String.raw`find web -exec ls /srv/trees {} \; -print`, "find web -ok ls /srv/trees + {} +", String.raw`find web -maxdepth 3 -exec du -maxdepth 1 /srv/trees {} \;`]);
});

test("HEY-482: a placeholder is no root, and -f names one only outside a command that is run", () => {
  const code = "/u/kim/code";
  assertAllowed([String.raw`find web/src -name '*.tmp' -exec rm -f {} \;`, String.raw`find web/src -exec cp -f {} /tmp/o \;`, "ls -d web | xargs -I{} du -sh {}"], code);
  assertRefused(["rgrep x ~", "bfs -f /srv/trees -name x", "bfs web -f /srv/trees"]);
});

test("HEY-482: a help flag is no search, and only an assignment or a loop sets a variable", () => {
  assertAllowed(["rg -h", "rg -V", "rg --type-list", "rg --pcre2-version", "fd -h"], "/srv/trees");
  assert.equal(judgeSearch({ tool: "Bash", input: { command: "for d; do rg x $d; done" }, cwd: WORKTREE }, host).unread, 1, "a loop over the arguments gives its variable no value");
  assertAllowed(["echo R in /srv/trees; rg x $R", "echo R=/srv/trees; rg x $R", "R=/srv/trees true; rg x $R", "R=/srv/trees; read R; rg x $R"]);
  assertRefused(["local R=/srv/trees; rg x $R", "for in /srv/trees; do rg x /srv/trees; done", "rg x /srv/trees | cat", "ls | rg x /srv/trees", "rg x /*", "du /*/", "R=/srv/trees; for d in $R; do rg x $d; done"]);
});

test("HEY-482: a command built to grow without end is read as far as it can be, and never throws", () => {
  const many = "$a ".repeat(12_000);
  const doubled = `A=0123456789; ${"A=$A$A; ".repeat(40)}rg x $A`;
  assertAllowed([`X='${many}'`, `rg x ${"$a".repeat(12_000)}`, doubled, `rg x ${"a{1,2}".repeat(30)}`, `for d in ${"a{1,2}".repeat(30)}; do rg x $d; done`]);
});

test("HEY-482: the refusal names the program, the folder and what to do instead", () => {
  assert.equal(bash("cd /srv && bfs trees -name x"), "refused, because `bfs` would read everything under `/srv/trees`, which holds every worktree, repository or cache of this host, and stalls its disk for every run. "
    + "Name one worktree, one ticket's folder or one result folder; use `git grep` in one repository; or read the path from the ticket's own record (`/u/kim/state/board/tickets/<KEY>/brief.md` and `outcome.json`). `find -maxdepth 2` is allowed.");
  const fallback = wideSearchRefusal({ tool: "Bash", input: { command: "rg x ~" }, cwd: WORKTREE }, { roots: defaultSearchRoots(HOME) });
  assert.match(String(fallback), /\(`brief\.md` and `outcome\.json` in its ticket folder\)/);
});
