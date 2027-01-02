/**
 * Where the program a command runs stands, past its wrappers and their options (HEY-332): an option that takes no value leaves the next word to be the program.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import { threadCpuMs } from "../../lib/thread-cpu-fixture.ts";
import { canWriteBoardFile, isGivenPath } from "./board-file-writes.ts";
import { pushesOf } from "./git-commands.ts";
import { handedScripts, programAt } from "./shell-handoffs.ts";
import type { CommandShape, WordReader } from "./shell-handoffs.types.ts";
import { readCommand, writtenBy } from "./unread-commands.ts";

const program = (command: string): string | undefined => {
  const words = command.split(" ");
  return words[programAt(words)];
};

const written = (command: string): string[] => writtenBy({ words: command.split(" "), writes: [] } as unknown as Parameters<typeof writtenBy>[0]);

const runs = (commands: readonly string[]) => commands.map((command) => ({ name: command, command, expected: "rm" }));

testEach("the program behind a wrapper's flag that takes no value is found", runs([
  "xargs -r rm", "xargs -0 -r rm -f", "xargs --no-run-if-empty rm", "sudo -n rm -f x", "sudo -E rm x", "sudo -- rm x", "doas -n rm x",
  "env -i rm x", "timeout --foreground 10 rm x", "nohup sudo -n rm x", "setsid -w rm x", "command -p rm x", "flock -n /tmp/l rm x",
  "time -p rm x", "/usr/bin/time -v rm x", "exec -- rm x", "doas -- rm x", "timeout inf rm x", "timeout 1e3 rm x", "timeout +5 rm x", "timeout -s KILL 0x5 rm x",
]), ({ command, expected }) => assert.equal(program(command), expected));

testEach("a wrapper option's value is not taken for the program", runs([
  "sudo -u root rm x", "sudo -nu root rm x", "sudo -uroot rm x", "sudo --user root rm x", "sudo --user=root rm x", "env -u HOME rm x",
  "nice -n 10 rm x", "ionice -c 3 rm x", "ionice -c3 rm x", "timeout -s KILL 10 rm x", "timeout -k 5 10 rm x", "xargs -n 1 -P 4 rm",
  "xargs -I {} rm {}", "stdbuf -o L rm x", "exec -a name rm x", "flock /tmp/l rm x", "flock -w 5 /tmp/l rm x", "sudo -n env -u A rm x",
  "env -a n rm x", "nohup env -u HOME rm x", "env --argv0 n rm x", "/usr/bin/time -f %e rm x", "time --format %e rm x", "time -o log rm x", "time --output log rm x",
]), ({ command, expected }) => assert.equal(program(command), expected));

testEach("the program behind a wrapper's flag is found when it is not rm", [{ name: "sudo -n cat", command: "sudo -n cat /path", expected: "cat" }], ({ command, expected }) =>
  assert.equal(program(command), expected));

testEach("a write behind a wrapper's flag is seen", ["sudo -n cp a b", "time -p cp a b", "env -a n cp a b"].map((command) => ({ name: command, command })), ({ command }) =>
  assert.deepEqual(written(command), ["a", "b"]));

testEach("a script written unseen behind a wrapper's flag leaves the command unsure", ["time -p", "env -a n"].map((prefix) => ({ name: prefix, prefix })), ({ prefix }) =>
  assert.equal(readCommand(`${prefix} cp a run.sh; bash run.sh`).sure, false));

testEach("a board file read behind time -p is not judged a write", [{ name: "time -p cat", command: "time -p cat outcome.json" }], ({ command }) => {
  const place = { cwd: "/state/tickets/HEY-1", ticketDir: "/state/tickets/HEY-1" };
  assert.equal(canWriteBoardFile(command, { files: ["outcome.json"], sure: true, place }), false);
});

testEach("a user or variable named like a wrapper is not taken for one", ["sudo -u time -g wheel cat x", "env -u time -C /tmp cat x"].map((command) => ({ name: command, command })), ({ command }) =>
  assert.equal(program(command), "cat"));

testEach("the file time -o names is seen as written", ["time -o f true", "time -of true", "/usr/bin/time -ao f cat x", "time -po f ls", "time --output f true"].map((command) => ({ name: command, command })), ({ command }) =>
  assert.equal(written(command).includes("f"), true));

testEach("a board file time -o names is judged a write", [{ name: "time -o", command: "time -o outcome.json true" }], ({ command }) => {
  const place = { cwd: "/state/tickets/HEY-1", ticketDir: "/state/tickets/HEY-1" };
  assert.equal(canWriteBoardFile(command, { files: ["outcome.json"], sure: true, place }), true);
});

testEach("a script time -o writes and a shell then runs leaves the command unsure", [{ name: "time -f -o", command: "/usr/bin/time -f 'git push' -o run.sh true; bash run.sh" }], ({ command }) =>
  assert.equal(readCommand(command).sure, false));

testEach("a cd behind time -p moves the calls after it", [{ name: "time -p cd", command: "time -p cd /x && git push" }], ({ command }) =>
  assert.deepEqual(pushesOf(command, "/here"), [{ directory: "/x", afterCommit: false }]));

testEach("an -o of a wrapper after time is not taken for the file time writes", ["time stdbuf -oL cat x", "time -p stdbuf -o L cat x"].map((command) => ({ name: command, command })), ({ command }) =>
  assert.deepEqual(written(command), []));

/** What `command`'s words hand on, each script once, a remote one marked. */
const handed = (command: string): string[] => [...new Set([...handedScripts(command.split(" "))].map(({ text, remote }) => (remote ? `remote: ${text}` : text)))];

testEach("HEY-539: the scripts handed on by the program, its wrappers and their arguments", [
  { name: "env -S", command: "env -S true", expected: ["true"] },
  { name: "env before env -S", command: "env A=1 env -S true", expected: ["true"] },
  { name: "env --split-string=", command: "env --split-string=true x", expected: ["true 'x'"] },
  { name: "env -vS with its value joined", command: "env -vStrue x", expected: ["true 'x'"] },
  { name: "the S of env -u", command: "env -uS true", expected: [] },
  { name: "the S of env -C", command: "env -CS true", expected: [] },
  { name: "the S of env -P", command: "env -PS true", expected: [] },
  { name: "the S of env -a", command: "env -aS true", expected: [] },
  { name: "the S of env -f", command: "env -fS true", expected: [] },
  { name: "the -S of sudo", command: "sudo -S true", expected: [] },
  { name: "an -S with no wrapper before it", command: "-S true", expected: [] },
  { name: "an empty joined value before a word", command: "env --split-string= true", expected: [" 'true'"] },
  { name: "a joined value that ends in a runner's name", command: "env --split-string=/bin/eval x", expected: ["/bin/eval 'x'"] },
  { name: "flock -c", command: "flock f -c true", expected: ["true"] },
  { name: "su -c as a user named env", command: "su env -c true", expected: ["true"] },
  { name: "a user named env before env -S", command: "sudo -u env env -S true", expected: ["true"] },
  { name: "two options, two scripts", command: "flock f -c env -S true", expected: ["env", "true"] },
  { name: "an option with no value", command: "env -S", expected: [] },
  { name: "ssh", command: "ssh host rm x", expected: ["remote: rm x"] },
  { name: "eval", command: "sudo -n eval rm x", expected: ["rm x"] },
], ({ command, expected }) => assert.deepEqual(handed(command), expected));

test("HEY-645: a word with a single quote after env -S's value is read back as it was", () => {
  const [given] = [...handedScripts(["env", "-S", "echo", "it's; git push"])];
  assert.equal(given?.text, String.raw`echo 'it'\''s; git push'`);
  assert.deepEqual(readCommand(given.text).commands, [{ words: ["echo", "it's; git push"], remote: false }]);
});

testEach("HEY-663: a value is handed on as shell text that means what env makes of it", [
  { name: "control escapes in a word", value: String.raw`a\fb\nc\rd\te\vf`, text: "a'\f'b'\n'c'\r'd'\t'e'\v'f" },
  { name: "the escapes a shell reads otherwise, in double quotes", value: String.raw`"a\_b\#c\'d\te"`, text: "\"a b#c'd\te\"" },
  { name: "the escapes both read alike, and one env refuses", value: String.raw`\#\$\"\'\\\q "\"\$\\\q\c"`, text: String.raw`\#\$\"\'\\\q "\"\$\\\q\c"` },
  { name: "single quotes, where two escapes count", value: String.raw`'a\\b\'c\_d;e'`, text: String.raw`'a\b'\''c\_d;e'` },
  { name: "the line breaks between words", value: "a\nb\vc\fd\re", text: "a b c d e" },
  { name: "a comment to the end of its line, which GNU's env would drop the rest after, and the lines after it, which uutils' env runs", value: "a #x; y\nb", text: "a b" },
  { name: String.raw`nothing from \c on`, value: String.raw`a\c b`, text: "a" },
], ({ value, text }) => assert.deepEqual([...handedScripts(["env", "-S", value])].map((given) => given.text), [text]));

testEach("HEY-714: a value that may hold a substitution is handed on as the outer shell's to fill in, then as env's literal text", [
  { name: "escapes, but no line break or operator, beside a substitution", value: "$(a\nb;c)\\_d", texts: ["$(a\nb;c) d", "'$('a b';'c')' d"] },
  { name: "a double-quoted stretch with an escaped and a bare backtick and `$(`", value: "\"\\`a`\\$(b$(c\"", texts: ["\"\\`a`\\$(b$(c\"", "\"\\`a\\`\\$(b\\$(c\""] },
  { name: "a quote with no partner", value: "a`'", texts: ["a`'","a'`'''\\'''"] },
], ({ value, texts }) => assert.deepEqual([...handedScripts(["env", "-S", value])].map((given) => given.text), texts));

testEach("HEY-714: a literal backtick or `$(` in env -S's value hides no push", [
  "env -S 'git -c a=`;b push'",
  "env -S 'git -c a=`b push'",
  `env -S 'git -c "a=\`;b" push'`,
  "env -S 'git -c a=`' push",
  `env -S "git -c a=\\\`;b push"`,
  `env -S 'git -c "a=$(;b" push'`,
].map((command) => ({ name: command, command })), ({ command }) => assert.deepEqual(pushesOf(command, "/x"), [{ directory: "/x", afterCommit: false }]));

testEach("HEY-714: a quote with no partner beside a literal backtick stops no reading", [
  `env -S "'(<\`)"; git push`,
  `env -S '"(<\`)'; git push`,
].map((command) => ({ name: command, command })), ({ command }) => assert.deepEqual(pushesOf(command, "/x"), [{ directory: "/x", afterCommit: false }]));

test("HEY-663: a long value of escapes is read at once", () => {
  const value = String.raw`a\_\t"\_"'\'';`.repeat(20_000);
  let scripts = 0;
  assert.ok(threadCpuMs(() => { scripts = [...handedScripts(["env", "-S", value])].length; }) < 1000);
  assert.equal(scripts, 1);
});

test("HEY-714: a long value of backticks is read at once", () => {
  const value = "a`;".repeat(40_000);
  let scripts = 0;
  assert.ok(threadCpuMs(() => { scripts = [...handedScripts(["env", "-S", value])].length; }) < 1000);
  assert.equal(scripts, 2);
});

test("HEY-645: a value's comment is cut from its # on, and the words after it are kept", () => {
  assert.deepEqual([...handedScripts(["env", "-S", "rm #old", "x"])].map(({ text }) => text), ["rm  'x'"]);
});

testEach("HEY-645: a value of several words is read with the words after it, so the command is still followed", ['env -S "sort -u" x', "env -S'sort -u' x"].map((command) => ({ name: command, command })), ({ command }) =>
  assert.equal(readCommand(command).sure, true));

test("HEY-645: a command with more than twenty split options hands on the first value alone", () => {
  assert.deepEqual(handed(`${"env -S ".repeat(21)}true`), ["env"]);
});

test("HEY-539: a script that several wrappers lead to is handed on once", () => {
  assert.deepEqual([...handedScripts("env A=1 env env -S true".split(" "))], [{ text: "true", remote: false }]);
});

/** How often `read` reads a word of `words` by its index. */
function wordReads(words: readonly string[], read: WordReader): number {
  let reads = 0;
  read(new Proxy(words, { get: (target, key, receiver) => { if (typeof key === "string" && /^\d+$/.test(key)) reads += 1; return Reflect.get(target, key, receiver) as unknown; } }));
  return reads;
}

const SHAPES: readonly CommandShape[] = [
  { name: "env -u over and over", of: (times) => `env${" -u".repeat(times)} true` },
  { name: "env and an assignment over and over", of: (times) => `${"env A=1 ".repeat(times)}true` },
  { name: "assignments that end in a wrapper's path", of: (times) => `${"A=/bin/env ".repeat(times)}true` },
  { name: "options that look like a wrapper's path", of: (times) => `env${" -/env".repeat(times)} true` },
  { name: "env -S over and over", of: (times) => `${"env -S ".repeat(times)}true` },
  { name: "env -S with a long tail", of: (times) => `env -S true${" x".repeat(times)}` },
  { name: "env and its option's value over and over", of: (times) => `${"env -a x ".repeat(times)}true` },
];

testEach("HEY-539: twice the words take at most about twice the reads, so a long command does not stall the hook",
  SHAPES.flatMap(({ name, of }) => [{ name: `handedScripts, ${name}`, of, read: (words: readonly string[]) => [...handedScripts(words)] }, { name: `programAt, ${name}`, of, read: programAt }]),
  ({ of, read }) => {
    const [once, twice] = [100, 200].map((times) => wordReads(of(times).split(" "), read)) as [number, number];
    assert.ok(once > 0 && twice <= once * 2.2, `${once} reads for 100 repeats, ${twice} for 200`);
  });

test("HEY-564: the first script handed on costs no more than the words, however many runners follow it", () => {
  const [once, twice] = [100, 200].map((times) => wordReads(`${"env -a eval ".repeat(times)}true`.split(" "), (words) => handedScripts(words).next())) as [number, number];
  assert.ok(once > 0 && twice <= once * 2.2, `${once} reads for 100 repeats, ${twice} for 200`);
});

test("HEY-564: a shell that is handed its script reads no file the command wrote", () => {
  assert.equal(readCommand("cp a run.sh; bash -c true").sure, true);
});

/** What a program that runs `words`, with nothing piped to it, is given. */
const givenTo = (words: readonly string[]) => ({ program: "eval", words, seen: { command: {}, upstream: () => [] } }) as unknown as Parameters<typeof isGivenPath>[0];

test("HEY-564: the board-file reader builds no handed script after the one that holds the path", () => {
  const names = { isPath: (word: string) => word === "ready-run", named: /ready-run/ };
  const [once, twice] = [100, 200].map((times) => wordReads(`${"env -a eval ".repeat(times)}cp a b ready-run`.split(" "), (words) => isGivenPath(givenTo(words), names))) as [number, number];
  assert.ok(once > 0 && twice <= once * 2.2, `${once} reads for 100 repeats, ${twice} for 200`);
});
