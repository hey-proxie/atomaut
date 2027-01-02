/**
 * HEY-332: a board file is protected from writes, not from being named
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import { threadCpuMs } from "../../lib/thread-cpu-fixture.ts";
import { toolVerdict } from "../hook.ts";
import { canWriteBoardFile } from "./board-file-writes.ts";

const FILES = ["ready-run", "waiting.json"];
const PLACE = { ticketDir: "/state/tickets/HEY-1", cwd: "/state/tickets/worktrees/HEY-1/repo" };
const doesWrite = (command: string): boolean => canWriteBoardFile(command, { files: FILES, sure: true, place: PLACE });
const doesWriteUnfollowed = (command: string): boolean => canWriteBoardFile(command, { files: FILES, sure: false, place: PLACE });
const named = (commands: readonly string[]) => commands.map((command) => ({ name: command, command }));

testEach("a redirection or a known writer that writes a board file is refused", named([
  "echo x > ready-run",
  "echo x >> /t/ready-run",
  "echo x >| /t/ready-run",
  "echo x &> /t/ready-run",
  "cat > /t/ready-run <<'E'\nx\nE",
  "echo x > /t/ready-ru?n-none; echo x > /t/*ready-run",
  "echo x > \"$(pwd)/ready-run\"",
  "echo x | tee /t/ready-run",
  "cp a /t/ready-run",
  "mv a /t/waiting.json",
  "install a /t/ready-run",
  "dd if=a of=/t/ready-run",
  "ln -s a /t/ready-run",
  "sort -o /t/ready-run a",
  "git log --output=/t/ready-run",
  "uniq a /t/ready-run",
  "sed -i s/a/b/ /t/ready-run",
  "sed -ni.bak p /t/ready-run",
  "sed --in-place s/a/b/ /t/ready-run",
  "sed -n 'w /t/ready-run' a",
  "sed 's/a/b/w /t/ready-run' a",
]), ({ command }) => assert.equal(doesWrite(command), true));

testEach("a program not known to only read, given a board file as a path, is refused", named([
  "touch /t/ready-run",
  "rm -f /t/ready-run",
  "rm /t/{ready-run,x}",
  "truncate -s 0 /t/waiting.json",
  "chmod 000 /t/ready-run",
  "rsync a /t/ready-run",
  "curl -s -o /t/ready-run http://x",
  "unknown-program --out=/t/ready-run",
  "find /t -name ready-run -delete",
  "find /t -name ready-run -exec rm {} ;",
  "sudo rm /t/ready-run",
  "echo /t/ready-run | xargs rm",
  "cd /t && touch ready-run",
  "bash -c 'touch /t/ready-run'",
  "echo $(touch /t/ready-run)",
  "eval 'rm /t/ready-run'",
  "ssh host 'rm /t/ready-run'",
  "flock /t/ready-run -c true",
]), ({ command }) => assert.equal(doesWrite(command), true));

testEach("a variable that holds a board file's path is judged as that path", named([
  "F=/t/ready-run; echo x > $F",
  "F=/t/ready-run; rm \"${F}\"",
  "export F=/t/ready-run; touch $F",
  "F=/t/ready-run; G=$F; rm $G",
  "printf -v F %s /t/ready-run; rm $F",
  "for f in /t/ready-run /t/x; do rm $f; done",
]), ({ command }) => assert.equal(doesWrite(command), true));

testEach("a write through a default expansion, a wrapper's option, a read or a found path, or an output option is refused", named([
  "F=/t/ready-run; rm \"${F:?}\"",
  "F=/t/ready-run; echo x > \"${F:?}\"",
  "F=/t/ready-run; cp x \"${F:-/dev/null}\"",
  "ls /t/ready-run | xargs -r rm",
  "find /t -name ready-run -print0 | xargs -0 rm -f",
  "cd /t && ls ready-run | xargs -n1 rm",
  "sudo -n rm -f /t/ready-run",
  "env -i rm -f /t/ready-run",
  "command -p rm -f /t/ready-run",
  "find /t -name ready-run | while read -r f; do rm \"$f\"; done",
  String.raw`printf '%s\n' ready-run x | while read -r f; do rm "/t/$f"; done`,
  "read -r f <<< /t/ready-run; rm \"$f\"",
  "f=$(find /t -name ready-run); rm \"$f\"",
  "f=$(ls /t/ready-run); rm \"$f\"",
  "rm \"$(dirname \"$(realpath \"$OUT\")\")/ready-run\"",
  "sort -o/t/ready-run a",
  "sort -uo /t/ready-run a",
  "sort --output /t/ready-run a",
  "less -o /t/ready-run a",
  "git log -1 --output /t/ready-run",
]), ({ command }) => assert.equal(doesWrite(command), true));

testEach("a command that reads or names a board file is let through", named([
  "git grep -n ready-run",
  "sed -n 1,5p /t/ready-run",
  "sed -n '/ready-run/p' a",
  "sed -i s/ready-run/x/ notes.md",
  "cat /t/ready-run",
  "ls -l /t/ready-run && stat /t/ready-run && file /t/ready-run",
  "test -f /t/ready-run",
  "if [ -f /t/ready-run ]; then echo y; fi",
  "find . -name ready-run",
  "git commit -m \"fix: ready-run\"",
  "git add src/ready-run.test.ts",
  "rm src/ready-run.test.ts",
  "cat > notes.md <<'E'\ntouch /state/tickets/HEY-1/ready-run\nE",
  "F=/t/ready-run; cat $F",
  "for f in ready-run waiting.json; do cat /t/$f; done",
  "diff /t/ready-run a > out",
  "bash -c 'cat /t/ready-run'",
  "python3 -c 'print(\"ready-run\")'",
  "sudo -n cat /t/ready-run",
  "ls /t/ready-run | xargs -r cat",
  "find /t -name ready-run | while read -r f; do cat \"$f\"; done",
  "d=$(cat /t/ready-run); touch \"$d\"",
  "grep -o x /t/ready-run",
]), ({ command }) => assert.equal(doesWrite(command), false));

testEach("unread code that names a board file is refused when it reaches the board's folders", named([
  "python3 -c 'open(\"/state/tickets/HEY-1/ready-run\",\"w\")'",
  "python3 -c 'open(\"/state/held/ready-run\",\"w\")'",
  "python3 -c 'open(\"../ready-run\",\"w\")'",
  "python3 -c 'open(\"HEY-1/ready-run\",\"w\")'",
  "python3 -c 'import os; os.chdir(\"/state\"); open(\"ready-run\",\"w\")'",
  "cd ../../../HEY-1 && python3 -c 'open(\"ready-run\",\"w\")'",
]), ({ command }) => assert.equal(doesWrite(command), true));

test("unread code in a worktree that names no board folder is let through, and so is a path under the worktrees", () => {
  for (const command of [
    "python3 -c 'open(\"ready-run\",\"w\")'",
    "python3 -c 'open(\"/state/tickets/worktrees/HEY-1/a/x\", \"w\").write(\"ready-run\")'",
  ]) assert.equal(doesWrite(command), false, command);
});

test("a command the reader is not sure of is unread code", () => {
  assert.equal(doesWriteUnfollowed("cat /state/tickets/HEY-1/ready-run"), true);
  assert.equal(doesWriteUnfollowed("cat ready-run"), false);
});

test("with no ticket folder to tell by, unread code that names a board file is refused", () => {
  assert.equal(toolVerdict("Bash", { command: "python3 -c 'open(\"ready-run\",\"w\")'" }).code, 2);
});

const DATABASE = "/state/tickets/board.db";
const hooked = (command: string): number => toolVerdict("Bash", { command }, { ticketDir: PLACE.ticketDir, cwd: PLACE.cwd }).code;

testEach("a write to the board's database is refused by its path", named([
  `sqlite3 ${DATABASE} "DELETE FROM operator_runs"`,
  `node -e 'new (require("node:sqlite").DatabaseSync)("${DATABASE}").exec("DELETE FROM meta")'`,
  `python3 -c 'import sqlite3; sqlite3.connect("${DATABASE}").execute("delete from meta")'`,
  `rm -f ${DATABASE}-wal`,
  `rm ${DATABASE}*`,
  `echo x > ${DATABASE}`,
  `echo x | tee ${DATABASE}`,
  `cp other.db ${DATABASE}`,
  "cd /state/tickets && sqlite3 board.db .dump",
  "sqlite3 ../../../board.db .dump",
  `F=${DATABASE}; sqlite3 $F .dump`,
  "D=/state/tickets; sqlite3 $D/board.db .dump",
  `sqlite3 -readonly ${DATABASE} ".shell rm x"`,
]), ({ command }) => assert.equal(hooked(command), 2));

testEach("the board's database is let be read, and another board.db is nobody's", named([
  `cat ${DATABASE} | wc -c`,
  `ls -l ${DATABASE} && stat ${DATABASE}`,
  `sqlite3 -readonly ${DATABASE} "select value from operator_runs"`,
  'sqlite3 board.db "DELETE FROM mine"',
  "rm -f board.db board.db-wal",
  "python3 -c 'open(\"board.db\",\"w\")'",
  "echo x > fixtures/board.db",
]), ({ command }) => assert.equal(hooked(command), 0));

test("a file tool may not write the board's database, and may write another", () => {
  const verdict = (file: string): number => toolVerdict("Write", { file_path: file }, { ticketDir: PLACE.ticketDir }).code;
  assert.equal(verdict(DATABASE), 2);
  assert.equal(verdict(`${DATABASE}-wal`), 2);
  assert.equal(verdict(`${PLACE.cwd}/board.db`), 0);
});

test("every board file is refused a write, and let be read", () => {
  const listed = /(?:refused, because )?(review-run, .+?) are the board's to write/.exec(toolVerdict("Bash", { command: "touch ready-run" }).say.join(""));
  const files = (listed?.[1] ?? "").split(", ");
  assert.ok(files.length > 20, `${files.length} names`);
  for (const file of files) {
    assert.equal(toolVerdict("Bash", { command: `touch /t/${file}` }).code, 2, file);
    assert.equal(toolVerdict("Bash", { command: `cat /t/${file}` }).code, 0, file);
  }
});

testEach("HEY-564: a board file in no script the command hands on is a path it is given", named([
  "cp ready-run eval true",
  "cp ready-run waiting.json eval cat waiting.json",
  "echo ready-run | xargs cp a",
  "echo ready-run | xargs env -a eval cp a",
]), ({ command }) => assert.equal(doesWrite(command), true));

testEach("HEY-564: a board file only in a script the command hands on is judged by that script", named([
  "env -a eval cat ready-run",
  "nice -n 5 eval cat ready-run",
  "echo ready-run | cp a eval true",
  "cat ready-run; echo x | xargs cp a",
]), ({ command }) => assert.equal(doesWrite(command), false));

/** The smaller size the growth test judges. It is well past the 500 handed-on scripts the reader reads: there twice the runners cost about 2.3 times as much. Just past that cap they cost about 2.7 times, which CI measured as 3.8. */
const MANY_RUNNERS = 1000;

/** The less CPU of two judgements of a command with `times` runners before a board file. */
function leastCpuMs(times: number): number {
  const command = `${"env -a eval ".repeat(times)}cp a b ready-run`;
  return Math.min(...[0, 1].map(() => threadCpuMs(() => { doesWrite(command); })));
}

test("HEY-564: twice the runners before a board file take about twice the time to judge, not four times or more", () => {
  const [once, twice] = [leastCpuMs(MANY_RUNNERS), leastCpuMs(2 * MANY_RUNNERS)];
  assert.ok(twice < once * 3.5, `${once} ms of CPU for ${MANY_RUNNERS} runners, ${twice} for twice as many`);
});

const doesWriteOutcome = (command: string): boolean => canWriteBoardFile(command, { files: ["outcome.json"], sure: true, place: PLACE });

testEach("HEY-645: a board file env -S's command only reads is let be", named(["env -S cat outcome.json"]), ({ command }) => assert.equal(doesWriteOutcome(command), false));

testEach("HEY-645: a value of several words that only reads a board file is let be, with words after it", named([
  'env -S "grep x ready-run" y',
  "env -S 'cat ready-run' out",
  'env -S "grep -e ready-run" /t/log',
  "env -S'grep x ready-run' y",
  'env --split-string="grep x ready-run" y',
]), ({ command }) => assert.equal(doesWrite(command), false));

testEach("HEY-645: a comment in env -S's value hides none of the words after it", named([
  'env -S "rm #" ready-run',
  'env -S "rm -f #old" ready-run',
  'env --split-string="cp x #" ready-run',
]), ({ command }) => assert.equal(doesWrite(command), true));

testEach("HEY-645: a board file env -S's command writes is refused", named(["env -S cp a outcome.json"]), ({ command }) => assert.equal(doesWriteOutcome(command), true));
