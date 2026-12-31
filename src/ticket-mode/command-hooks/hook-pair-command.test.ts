import assert from "node:assert/strict";

import { testEach } from "../../lib/test-each.ts";
import { toolVerdict } from "../hook.ts";

const RUNS = [
  { kind: "a worker", options: {} },
  { kind: "a verifier", options: { writer: true } },
];

const REFUSED = [
  { name: "the launcher", command: "atomaut ticket:pair" },
  { name: "the launcher agent-org", command: "agent-org ticket:pair" },
  { name: "the board's code", command: "agent-org ticket:pair --board" },
  { name: "the terminal's code", command: "agent-org ticket:pair --terminal" },
  { name: "agent-org by its path", command: "/home/ai/.local/bin/agent-org ticket:pair" },
  { name: "through env", command: "env -u ATOMAUT_TICKET agent-org ticket:pair" },
  { name: "behind a bare assignment", command: "A=b atomaut ticket:pair" },
  { name: "through pnpm exec", command: "pnpm exec atomaut ticket:pair" },
  { name: "through npx", command: "npx atomaut ticket:pair" },
  { name: "through timeout", command: "timeout 5 agent-org ticket:pair" },
  { name: "over ssh", command: "ssh agents-ts agent-org ticket:pair" },
  { name: "bin.ts", command: "node /home/ai/.agent-org/tool/versions/v0.423.3/src/bin.ts ticket:pair" },
  { name: "its file, run with node", command: "node src/commands/ticket-mode/pair-cli.ts" },
  { name: "the file it had before, run with node", command: "node src/ticket-mode/remote-access/pair-command.ts" },
  { name: "its file, run with tsx", command: "npx tsx src/ticket-mode/remote-access/pair-command.ts" },
  { name: "its file, run directly", command: "./src/ticket-mode/pair-command.ts" },
  { name: "after a semicolon", command: "cd /tmp; agent-org ticket:pair" },
  { name: "after &&", command: "cd /tmp && agent-org ticket:pair" },
  { name: "piped", command: "true | agent-org ticket:pair" },
  { name: "on a later line", command: "true\nagent-org ticket:pair" },
  { name: "inside $()", command: "echo $(agent-org ticket:pair)" },
  { name: "inside backquotes", command: "echo `agent-org ticket:pair`" },
  { name: "with its output redirected", command: "agent-org ticket:pair >code.txt" },
  { name: "behind time -p", command: "time -p atomaut ticket:pair" },
  { name: "behind env -a", command: "env -a n atomaut ticket:pair" },
  { name: "behind nice", command: "nice atomaut ticket:pair" },
  { name: "behind sudo -u root", command: "sudo -u root atomaut ticket:pair" },
  { name: "behind xargs", command: "xargs atomaut ticket:pair" },
  { name: "behind A=\"b c\"", command: "A=\"b c\" atomaut ticket:pair" },
  { name: "behind pnpm -C dir exec", command: "pnpm -C dir exec atomaut ticket:pair" },
  { name: "behind env a joined line", command: "env \\\n atomaut ticket:pair" },
  { name: "behind doas", command: "doas atomaut ticket:pair" },
  { name: "behind nohup --", command: "nohup -- atomaut ticket:pair" },
  { name: "a quoted script", command: "bash -c 'atomaut ticket:pair'" },
];

const LET_THROUGH = [
  { name: "a commit message that names it", command: "git commit -m \"fix(hook): refuse atomaut ticket:pair\"" },
  { name: "a pull request title that names it", command: "gh pr create --draft --title \"fix: agent-org ticket:pair\" --body-file body.md" },
  { name: "a grep that names it", command: "grep -rn \"agent-org ticket:pair\" src docs" },
  { name: "git add of its file", command: "git add src/ticket-mode/remote-access/pair-command.ts" },
  { name: "cat of its file", command: "cat src/ticket-mode/remote-access/pair-command.ts" },
  { name: "eslint of its file", command: "npx eslint src/ticket-mode/remote-access/pair-command.ts" },
  { name: "a test run of its file", command: "pnpm exec rstest run src/ticket-mode/remote-access/pair-command.test.ts" },
  { name: "a longer command name", command: "agent-org ticket:pair-check" },
  { name: "another command", command: "agent-org ticket:ui-served" },
  { name: "behind time -p, a grep that names it", command: "time -p grep -rn \"atomaut ticket:pair\" src" },
  { name: "a name env -a takes", command: "env -a atomaut ticket:pair" },
];

for (const { kind, options } of RUNS) {
  testEach(`${kind} may not start ticket:pair from Bash, however it is spelled`, REFUSED, ({ command }) => {
    const verdict = toolVerdict("Bash", { command }, options);
    assert.equal(verdict.code, 2, command);
    assert.match(verdict.say[0], /atomaut ticket:pair prints a code that pairs a browser as the person, so a run never starts it/);
  });

  testEach(`${kind} may run a command that only names ticket:pair or a neighbour`, LET_THROUGH, ({ command }) => {
    assert.deepEqual(toolVerdict("Bash", { command }, options), { code: 0, say: [] });
  });
}
