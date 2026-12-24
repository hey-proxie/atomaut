// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- herdr is a script on a temporary PATH, and the child process is handed a declared GitHub config directory it never reads
/**
 * HEY-153: `prompt:session` RUNS ON A TICKET-ONLY HOST.
 *
 * `handoff-queue.ts` once evaluated `SESSIONS_FILE = roleBriefPath("sessions.json").absolute` when it was imported. That reads
 * `<root>/.agent-org/project.json`, and a ticket-only host's checkout root is blank, so `node src/sessions/prompt-session.ts liaison hello`
 * died with `ProjectDeclarationRefusal` before it reached herdr. `sessionsFile()` (HEY-104) resolves the roster per call and answers a
 * ticket-only host with the one the tool ships.
 *
 * `src/messaging/ticket-host-delivery.test.ts` proves that the modules import and that `converse.ts` delivers. This file runs the
 * entry point the ticket names, as a process, because `prompt-session.ts` reads the host, the roster and the queue path when it runs.
 * Each case is a child process, because the checkout is resolved when `project-config.ts` is imported, and this process's is the
 * fixture project's.
 *
 * EXIT CODE `2` IS "HELD", NOT "FAILED". An order that declares no decision is recorded as FYI and queued for the next real order
 * (`EXIT.QUEUED`); it is delivered by `--decision`.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const PROMPT_SESSION = fileURLToPath(new URL("../../sessions/prompt-session.ts", import.meta.url));
const SESSION = "board-x";
const CALL_END = "\n--end of call--\n";
const HELD = 2;

const scratch = mkdtempSync(join(tmpdir(), "prompt-session-ticket-host-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
let made = 0;

/** What `prompt-session.ts` did as a process: how it ended, what it printed, and the argv of each herdr call. */
type Ran = { status: number | null; stdout: string; stderr: string; calls: string[][] };

/** `prompt:session liaison hello` plus `flags` (extra command-line words), run as `node` runs it on a new ticket-only host whose herdr session is {@link SESSION} and whose liaison is idle. */
function promptLiaison(...flags: string[]): Ran {
  const dir = join(scratch, `case-${made++}`);
  const home = join(dir, "home");
  const bin = join(dir, "bin");
  mkdirSync(home, { recursive: true });
  mkdirSync(bin);
  const hostPath = join(dir, "host.json");
  writeFileSync(hostPath, JSON.stringify({ clones: {}, tickets: { port: 4899, herdrSession: SESSION } }));
  const log = join(dir, "herdr-calls");
  const listing = JSON.stringify({ result: { workspaces: [{ workspace_id: "w1", label: "liaison", agent_status: "idle" }], panes: [] } });
  writeFileSync(join(bin, "herdr"), `#!/bin/sh\nprintf '%s\\t' "$@" >> "${log}"\nprintf '${CALL_END.replaceAll("\n", "\\n")}' >> "${log}"\ncase "$*" in *"workspace list"*) echo '${listing}';; esac\n`);
  chmodSync(join(bin, "herdr"), 0o755);
  const env = { PATH: `${bin}:${process.env.PATH ?? ""}`, HOME: home, ATOMAUT_HOST: hostPath, GH_CONFIG_DIR: join(home, "gh") };
  const ran = spawnSync(process.execPath, [PROMPT_SESSION, "liaison", "hello", ...flags], { env, cwd: dir, encoding: "utf8", timeout: 60_000 });
  const calls = existsSync(log) ? readFileSync(log, "utf8").split(CALL_END).filter(Boolean).map((call) => call.replace(/\t$/, "").split("\t")) : [];
  return { status: ran.status, stdout: ran.stdout, stderr: ran.stderr, calls };
}

/** The sessions that the herdr `calls` named, one entry per distinct `--session <name>` prefix. */
const sessionsNamed = (calls: string[][]): string[] => [...new Set(calls.map((args) => `${args[0]} ${args[1]}`))];

test("`node src/sessions/prompt-session.ts liaison hello` on a ticket-only host does not refuse, and asks herdr in the host's session", () => {
  const ran = promptLiaison();
  const output = `${ran.stdout}${ran.stderr}`;
  assert.doesNotMatch(output, /ProjectDeclarationRefusal|REFUSED|cannot be read/, output);
  assert.equal(ran.status, HELD, `an FYI order is held, which is exit ${HELD}: ${output}`);
  assert.match(output, /HELD handoff\/liaison\//);
  assert.ok(ran.calls.length > 0, "herdr was asked");
  assert.deepEqual(sessionsNamed(ran.calls), [`--session ${SESSION}`], ran.calls.map((args) => args.slice(0, 5).join(" ")).join(" | "));
});

test("`prompt:session liaison hello --decision` on a ticket-only host delivers to the liaison in the host's session, and does not clear it", () => {
  const ran = promptLiaison("--decision");
  assert.equal(ran.status, 0, `${ran.stdout}${ran.stderr}`);
  assert.match(ran.stdout, /PROMPTED liaison, context kept \(not cleared\)/);
  assert.deepEqual(sessionsNamed(ran.calls), [`--session ${SESSION}`]);
  const prompts = ran.calls.filter((args) => args[2] === "agent" && args[3] === "prompt" && args[4] === "liaison");
  assert.equal(prompts.length, 1, `one order and no /clear: ${prompts.map((args) => args[5]).join(" | ")}`);
  assert.ok(prompts[0][5].includes("hello"));
  assert.ok(!ran.calls.some((args) => args.some((word) => /^\/(?:clear|compact)/.test(word))), "the shipped roster makes the liaison a persistent seat, so it is neither cleared nor compacted");
});
