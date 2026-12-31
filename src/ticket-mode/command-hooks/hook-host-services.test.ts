/** HEY-261: a run manages no service of the host, and each refusal names `atomaut process`, which it uses instead */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import { toolVerdict } from "../hook.ts";

const INSTEAD = /For a long-running process of this ticket use `atomaut process start --name=<name> --limit=<time> -- <command>`, and `atomaut process list\|log\|restart\|stop` for the ones it has/;

const VERBS = ["start", "stop", "restart", "try-restart", "reload", "enable", "disable", "kill", "mask", "set-property", "edit"];

const REFUSED = [
  ...VERBS.map((verb) => ({ name: verb, command: `systemctl --user ${verb} pages.service` })),
  { name: "the system's manager", command: "systemctl stop pages" },
  { name: "through sudo", command: "sudo -n systemctl restart pages" },
  { name: "by its path", command: "/usr/bin/systemctl --user stop pages" },
  { name: "after &&", command: "cd /tmp && systemctl --user stop pages" },
  { name: "behind a variable", command: "SYSTEMD_PAGER= systemctl --user stop pages" },
  { name: "in a loop", command: "for unit in a b; do systemctl --user reload-or-restart $unit; done" },
  { name: "in a condition", command: "if true; then systemctl --user stop pages; fi" },
  { name: "over a joined line", command: "systemctl --user \\\n  stop pages" },
  { name: "a unit made with systemd-run", command: "systemd-run --user --unit=pages node server.mjs" },
  { name: "a unit made behind nohup", command: "nohup systemd-run --user node server.mjs" },
  { name: "a unit made before a scope", command: "systemd-run --user node server.mjs; systemd-run --user --scope true" },
  { name: "behind time -p", command: "time -p systemctl --user stop pages" },
  { name: "behind env -a", command: "env -a n systemctl --user stop pages" },
  { name: "through sudo by its path", command: "/usr/bin/sudo -n systemctl restart pages" },
  { name: "behind setsid by its path", command: "/usr/bin/setsid systemctl --user stop pages" },
  { name: "on a later line of a script the reader does not follow", command: "python3 -c 'import os\nsystemctl stop x'" },
  { name: "a heredoc beside an ssh command", command: "ssh h true; bash <<EOF\nsystemctl stop x\nEOF" },
  { name: "a heredoc whose shell pipes to ssh", command: "bash <<EOF | ssh h cat\nsystemctl stop x\nEOF" },
  { name: "a timeout in exponent form", command: "timeout 1e3 systemctl stop x" },
  { name: "a timeout with a sign", command: "timeout -s KILL +5 systemctl stop x" },
  { name: "behind nice", command: "nice systemctl --user stop pages" },
  { name: "behind sudo -u root", command: "sudo -u root systemctl --user stop pages" },
  { name: "behind xargs", command: "xargs systemctl --user stop pages" },
  { name: "behind A=\"b c\"", command: "A=\"b c\" systemctl --user stop pages" },
  { name: "behind pnpm -C dir exec", command: "pnpm -C dir exec systemctl --user stop pages" },
  { name: "behind env a joined line", command: "env \\\n systemctl --user stop pages" },
  { name: "behind doas", command: "doas systemctl --user stop pages" },
  { name: "behind nohup --", command: "nohup -- systemctl --user stop pages" },
  { name: "a quoted script", command: "bash -c 'systemctl --user stop pages'" },
  { name: "a unit made in a quoted script", command: "sh -c 'systemd-run --user node server.mjs'" },
];

const LET_THROUGH = [
  { name: "env -S with nothing to split", command: "env -S" },
  { name: "an option with no wrapper before it", command: "-v foo" },
  { name: "a heredoc another machine's shell reads", command: "ssh h bash <<EOF\nsystemctl stop x\nEOF" },
  { name: "a search pattern that holds one", command: "grep -E 'x|systemctl stop y' f" },
  { name: "a status through sudo", command: "sudo systemctl status x" },
  { name: "another machine's service", command: "ssh h systemctl stop x" },
  { name: "another machine's, quoted", command: "ssh h 'systemctl stop x'" },
  { name: "a user sudo names", command: "sudo -u systemctl stop x" },
  { name: "where it is", command: "command -v systemd-run" },
  { name: "systemd-run's help", command: "systemd-run --help" },
  { name: "systemd-run's short help", command: "systemd-run -h" },
  { name: "status", command: "systemctl --user status atomaut-instance" },
  { name: "show", command: "systemctl --user show agent-org-runs.slice -p MemoryMax" },
  { name: "list-units", command: "systemctl --user list-units --all" },
  { name: "cat", command: "systemctl --user cat atomaut-herdr.service" },
  { name: "a status piped to a word that is a verb", command: "systemctl --user list-units | grep stop" },
  { name: "systemd-run's version", command: "systemd-run --version" },
  { name: "a scope", command: "systemd-run --user --scope --quiet -- node reading.mjs" },
  { name: "a scope over a joined line", command: "systemd-run --user \\\n  --scope -- node reading.mjs" },
  { name: "a commit message that names it", command: "git commit -m \"fix(hook): refuse systemctl stop and systemd-run\"" },
  { name: "a grep that names it", command: "grep -rn \"systemctl --user stop\" src" },
  { name: "the ticket's own process", command: "atomaut process stop pages" },
  { name: "the ticket's own start", command: "atomaut process start --name=pages --limit=2h --port=8080 -- node server.mjs" },
  { name: "a status behind time -p", command: "time -p systemctl --user status x" },
  { name: "a scope behind env -a", command: "env -a n systemd-run --user --scope -- x" },
];

testEach("HEY-261: a run may not manage a service, and is told what to use", REFUSED, ({ command }) => {
  const { code, say } = toolVerdict("Bash", { command });
  assert.equal(code, 2);
  assert.match(say[0], INSTEAD);
});

testEach("HEY-261: a read, a scope and a command that only names one are let through", LET_THROUGH, ({ command }) => {
  assert.deepEqual(toolVerdict("Bash", { command }), { code: 0, say: [] });
});

test("HEY-261: the machine's own refusal stands, and gains the sentence when the command names systemd", () => {
  const machine = [{ pattern: /systemctl.*stop|\bshutdown\b/, why: "the host is the chairman's" }];
  const nested = toolVerdict("Bash", { command: "systemctl --user status stop-watch" }, { machine });
  assert.equal(nested.code, 2);
  assert.match(nested.say[0], /refused, because the host is the chairman's\. For a long-running process/);
  assert.match(nested.say[0], INSTEAD);
  const other = toolVerdict("Bash", { command: "shutdown now" }, { machine });
  assert.deepEqual([other.code, INSTEAD.test(other.say[0])], [2, false]);
});
