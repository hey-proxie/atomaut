// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the child of `pr-hold-cli.test.support.ts`: the real `pr:hold` over the fake code host, and no `gh` anywhere
import { readFileSync, writeFileSync } from "node:fs";
import { substituteCodeHost } from "../active.ts";
import type { CodeHost } from "../contracts/code-host.types.ts";
import { createFakeCodeHost } from "./code-host.ts";
import { fakePull } from "./code-host-pulls.ts";
import { fakeRow } from "./code-host-rows.ts";
import type { HoldRepoSpec } from "./pr-hold-cli.types.ts";
import type { ClosedRow, HoldChildSpec, RowRequest } from "./pr-hold-cli-child.types.ts";
import type { RowOperation } from "./watched-rows.types.ts";

const spec = JSON.parse(readFileSync(String(process.env.PR_HOLD_FAKE_SPEC), "utf8")) as HoldChildSpec;
/** Every call is noted here with the repository it names. The worlds are written out when the process ends, whichever way it ends. */
const asked: string[] = [];

/**
 * The fake code host of one repository, holding the pull requests, rows and labels the spec gives it. It starts no `gh`, so nothing the child runs reaches GitHub.
 * @param repo the repository the host stands for, as `owner/name`
 * @param seed the pull requests, rows and labels the spec gives that repository
 */
function hostOf(repo: string, seed: HoldRepoSpec): ReturnType<typeof createFakeCodeHost> {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = repo;
  seedPulls(world, seed.pulls ?? {});
  const seededRows = Object.entries(seed.rows ?? {});
  for (const [key, row] of seededRows) seedRow(world, key, row);
  if (seed.repoLabels !== undefined) world.tail.pullwork.repoLabels = new Set(seed.repoLabels);
  world.tail.pullwork.closingUnread = new Map(Object.entries(seed.closingUnread ?? {}));
  world.tail.pullwork.onWrite = writeRefusalOf(seed.refuse);
  return host;
}

function seedPulls(world: ReturnType<typeof createFakeCodeHost>["rowsWorld"], pulls: NonNullable<HoldRepoSpec["pulls"]>): void {
  for (const [number, pull] of Object.entries(pulls)) {
    fakePull(world, Number(number), { labels: pull.labels ?? [], comments: pull.comments ?? [], armed: pull.armed ?? false, body: pull.body ?? "",
      closes: (pull.closes ?? []).map((closed) => closedRow(closed)) });
  }
}

function writeRefusalOf(refuse: HoldRepoSpec["refuse"]) {
  return (line: string) => {
    const refusal = refuse?.[line];
    if (refusal !== undefined) throw new Error(refusal);
  };
}

/**
 * Puts `row` in `world`, among its own rows or the foreign ones, as `key` (`number` or `owner/repo#number`) says.
 * @param world the fake world the row goes into
 * @param key the row's number, or `owner/repo#number` for a row of another repository
 * @param row the row's seed from the spec
 */
function seedRow(world: ReturnType<typeof createFakeCodeHost>["rowsWorld"], key: string, row: NonNullable<HoldRepoSpec["rows"]>[string]): void {
  const [other, number] = key.includes("#") ? key.split("#") : [world.repo, key];
  const comments = (row.comments ?? []).map((body, id) => ({ id, body, createdAt: "2026-10-13T08:00:00Z" }));
  const made = fakeRow(world, Number(number), { state: row.state ?? "OPEN", labels: row.labels ?? [], body: row.body ?? "", comments });
  if (other === world.repo) world.rows.set(made.number, made);
  else world.foreignRows.set(key, made);
}

/**
 * A row a pull request closes: by its number in the pull request's own repository, or as `owner/repo#number` in another.
 * @param closed the row's number, or `owner/repo#number` for a row of another repository
 */
function closedRow(closed: number | string): ClosedRow {
  if (typeof closed === "number") return { number: closed, labels: [] };
  const [repository, number] = closed.split("#", 2);
  return { number: Number(number), labels: [], repo: repository };
}

const hosts = new Map(Object.entries(spec.repos).map(([repository, seed]) => [repository, hostOf(repository, seed)]));
const home = hosts.get(spec.home)!;

/**
 * What a call is noted as: the operation, what it did to the label or asked of the pull request, and the repository it named (`(own)` for none) with the number.
 * @param operation the name of the operation called
 * @param request the argument the operation was called with
 */
const noted = (operation: string, request: any): string =>
  `${[operation, request?.how, request?.label, request?.createdWith && `(made with ${JSON.stringify(request.createdWith)})`, request?.fields].filter(Boolean).join(" ")} ${request?.repo ?? "(own)"}#${request?.number ?? ""}`;

/** An operation that names a repository goes to that repository's world, and one that names none to the home world, so each call lands on the world it was aimed at. */
const rows = Object.fromEntries(Object.entries(home.rows!).map(([name, member]) => {
  if (typeof member !== "function" || name === "runnerWith") return [name, member];
  return [name, (...commandArguments: unknown[]) => {
    const request = commandArguments[0] as RowRequest;
    asked.push(noted(name, request));
    const target = hosts.get(typeof request?.repo === "string" ? request.repo : spec.home) ?? home;
    return (target.rows![name as keyof typeof target.rows] as RowOperation).apply(target.rows, commandArguments);
  }];
})) as unknown as NonNullable<CodeHost["rows"]>;
substituteCodeHost({ ...home, rows });

process.on("exit", () => {
  const repos = Object.fromEntries([...hosts].map(([repository, host]) => [repository, {
    pulls: Object.fromEntries([...host.rowsWorld.pulls].map(([number, pull]) => [number, { labels: pull.labels, comments: pull.comments, armed: pull.armed }])),
    repoLabels: host.rowsWorld.tail.pullwork.repoLabels === null ? null : [...host.rowsWorld.tail.pullwork.repoLabels],
    written: host.rowsWorld.calls,
  }]));
  writeFileSync(spec.out, JSON.stringify({ asked, repos }));
});

process.argv[1] = spec.cli;
await import(spec.cli);
