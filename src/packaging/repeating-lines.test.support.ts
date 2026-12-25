// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- builds journal text, and runs the gate with `gh` and `journalctl` stubbed on PATH; nothing here reaches the real one
/**
 * The journal `repeating-lines.test.ts` and `repeating-lines.e2e.test.ts` read, and the gate run as a process over it.
 */
import { chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stateEntryPath } from "../host/host-config.ts";

const GATE_ENTRY = fileURLToPath(new URL("../work-gate.ts", import.meta.url));
const STUB_MODE = 0o755;
const TICK_MINUTES = 2;

/** The two lines measured on 2026-10-01 at `b47add378`, with the numbers of ONE decline in them; `n` makes each copy a different one. */
export const NOT_RELEASED = (n: number) => `NOT RELEASED decline of #${n} as worker-${n} did not land (Refusing rather than ignoring it: an ignored flag runs the default and reports success.)`;
export const UNDELIVERED = (n: number) => `UNDELIVERED claim release not done -- decline of #${n} as worker-${n} did not land (Refusing rather than ignoring it: an ignored flag runs the default and reports success.)`;

const pad = (n: number) => String(n).padStart(2, "0");
/**
 * A journal of `perTick` entries, one array of raw lines per tick.
 *
 * @param perTick one array of raw lines per tick
 * @param opts the options
 * @param opts.lastFinished false leaves the last tick unfinished
 */
export const journal = (perTick: string[][], opts?: { lastFinished?: boolean }) =>
  perTick.map((lines, i) => tickText(i, lines, { finished: i < perTick.length - 1 || opts?.lastFinished !== false })).join("\n");
/**
 * One tick's `journalctl -o short-iso` text: systemd's start line, the lines, systemd's finish line. `finished: false` is the tick still running.
 *
 * @param index the tick's place in the journal
 * @param lines the raw lines the tick logged
 * @param options the tick's own state
 * @param options.finished false when the tick is still running
 */
function tickText(index: number, lines: string[], { finished = true } = {}) {
  const at = `2026-10-01T${pad(Math.floor((index * TICK_MINUTES) / 60))}:${pad((index * TICK_MINUTES) % 60)}:00+01:00`;
  const row = (unit: string, message: string) => `${at} agents ${unit}[1]: ${message}`;
  return [row("systemd", "Starting a11ign-work-tick.service - a11ign: ask work-gate whether there is work..."),
    ...lines.map((line) => row("node", line)),
    ...(finished ? [row("systemd", "Finished a11ign-work-tick.service - a11ign: ask work-gate whether there is work.")] : [])].join("\n");
}

/**
 * `count` ticks each carrying `make(i)`, so every copy of the line has different numbers in it.
 *
 * @param count how many ticks to make
 * @param make the lines of the tick at index i
 */
export const run = (count: number, make: (i: number) => string[]) => Array.from({ length: count }, (_, i) => make(i));

/**
 * The real gate as a process, with `gh` returning empty lists and `journalctl` printing `journalText`. #5050: the label lists are connection reads over `gh api graphql`
 * now (`issue list --label` was a SEARCH), so the stub answers those -- and the newest-updated closed rows' -- with an empty connection, as it answered `[]` before.
 *
 * The run is PACED BELOW THE GRAPHQL FLOOR (flag `gate.graphqlPacing` on, and a probe that says 100 points are left), so the gate skips org health and the other repositories'
 * lanes. It reads the journal either way, and two such runs start few enough programs for one `*.e2e.test.ts`; an unpaced run alone starts more than the 50 it may.
 *
 * The project is the recorded `fixtures/org-health` one, as in the other gate tests: the host's own project declares units, and the gate asks `systemctl` about each.
 *
 * @param journalText what the stub `journalctl` prints
 */
export function gateWithJournal(journalText: string) {
  const dir = mkdtempSync(join(tmpdir(), "repeating-gate-"));
  try {
    return runGateInDirectory(dir, journalText);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runGateInDirectory(dir: string, journalText: string) {
  writeGateStubs(dir, journalText);
  switchPacingOn(dir);
  const { project, host } = layFixtureProject(dir);
  const ran = spawnSync(process.execPath, [GATE_ENTRY], { cwd: project, encoding: "utf8", env: { ...process.env, HOME: dir, ATOMAUT_HOST: host, PATH: `${dir}:${process.env.PATH ?? ""}` } });
  const orders = ran.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line) as { cause: string; session: string; prompt: string });
  return { ran, orders };
}

function layFixtureProject(dir: string): { project: string; host: string } {
  const project = join(dir, "project");
  cpSync(fileURLToPath(new URL("./fixtures/org-health/project", import.meta.url)), project, { recursive: true });
  const host = join(dir, "host.json");
  writeFileSync(host, JSON.stringify({ schema: 1, home: dir, binDir: join(dir, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout: project }],
    gh: { workers: join(dir, "workers"), leads: join(dir, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
  return { project, host };
}

function switchPacingOn(home: string): void {
  const host = { home, host: {}, env: {} };
  mkdirSync(stateEntryPath("", host), { recursive: true });
  writeFileSync(stateEntryPath("machinery-canary.json", host), JSON.stringify({ flags: { "gate.graphqlPacing": { on: true } }, samples: [], memo: {} }));
}

function writeGateStubs(dir: string, journalText: string): void {
  const emptyConnection = `{"data":{"repository":{"issues":{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[]}}}}`;
  const lowPool = "HTTP/2.0 200 OK\\nX-Ratelimit-Limit: 5000\\nX-Ratelimit-Remaining: 100\\nX-Ratelimit-Resource: graphql\\n\\n{}";
  writeFileSync(join(dir, "gh"), "#!/bin/sh\ncase \"$*\" in\n  \"pr list\"*|\"issue list\"*) printf '%s' '[]' ;;\n"
    + `  "api graphql"*"viewer { login } } -i") printf '${lowPool}' ;;\n`
    + `  "api graphql"*'labels:[$label]'*|"api graphql"*'issues(states:CLOSED,first:$first'*) printf '%s' '${emptyConnection}' ;;\n  *) exit 1 ;;\nesac\n`);
  writeFileSync(join(dir, "journal.txt"), journalText);
  writeFileSync(join(dir, "journalctl"), `#!/bin/sh\ncat "${join(dir, "journal.txt")}"\n`);
  chmodSync(join(dir, "gh"), STUB_MODE);
  chmodSync(join(dir, "journalctl"), STUB_MODE);
}
