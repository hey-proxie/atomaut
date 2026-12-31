import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { present } from "../../../lib/present.ts";
import { exitCodeOf } from "../../../lib/processes/command-end.ts";
import { asProgram, crashingAsNode, inProcess } from "../../../lib/stand-ins/in-process-command.test.support.ts";
import { HOME_CHECKOUT, parseProjectDeclaration, PROJECT_DECLARATION_PATH, substituteProjectDeclaration } from "../../../project/project-config.ts";
import { main } from "../../../pulls/pr-hold.ts";
import { substituteCodeHost } from "../../active.ts";
import type { CodeHost } from "../../contracts/code-host.types.ts";
import { createFakeCodeHost } from "../code-host.ts";
import { fakeRow } from "../code-host-rows.ts";
import type { RowOperation } from "../watched-rows.types.ts";
import { fakePull } from "./code-host-pulls.ts";
import type { ClosedRow, EnteredWorld, FakeHost, HoldProject, HoldRepositoryAfter, HoldRepositorySpec, HoldRun, HoldSpec, RoutedRowsInput, RowRequest } from "./pr-hold-cli.types.ts";

export type { HoldPull, HoldRepositorySpec } from "./pr-hold-cli.types.ts";

const CLI = new URL("../../../commands/pulls/pr-hold-cli.ts", import.meta.url);

/**
 * Runs `pr-hold.ts`'s command in this process with `argv` over the fake code host `spec` describes, in the project `project` declares. No `gh` answer is stubbed, so how GitHub words its answers is left to the GitHub plugin's own tests.
 */
export async function holdOverFake(project: HoldProject, spec: HoldSpec, ...argv: string[]): Promise<HoldRun> {
  const directory = mkdtempSync(join(tmpdir(), "pr-hold-fake-"));
  const world = entered(project, spec);
  try {
    return await ranOver(directory, world, argv);
  } finally {
    leave(directory);
  }
}

/** Puts the `project` and the fake code host of `spec` where the command finds them. */
function entered(project: HoldProject, spec: HoldSpec): EnteredWorld {
  const world = worldsOf(spec);
  substituteCodeHost(world.codeHost);
  substituteProjectDeclaration(declarationOf(project));
  return world;
}

/** The command over `world`, run with `argv` in the home `directory`, with a PATH that holds no `gh`, so one that reached for it fails where it stands instead of reaching GitHub. */
async function ranOver(directory: string, world: EnteredWorld, argv: string[]): Promise<HoldRun> {
  const { status, stdout, stderr } = await inProcess(crashingAsNode(asProgram(CLI, argv, async () => { process.exitCode = await exitCodeOf(main); })), { PATH: directory, HOME: directory });
  return { status, stdout, stderr, asked: world.asked, repos: world.after() };
}

function leave(directory: string): void {
  substituteProjectDeclaration(null);
  substituteCodeHost(null);
  rmSync(directory, { recursive: true, force: true });
}

/** The declaration of `project`: this host's own, with `tracker` and `code` replaced. */
function declarationOf(project: HoldProject) {
  return parseProjectDeclaration(JSON.stringify(declaredAs(project)));
}

/** A fake world for each repository `spec` names, the code host that sends each call to its own, what was asked of it, and each world as it is afterwards. */
function worldsOf(spec: HoldSpec): EnteredWorld {
  const asked: string[] = [];
  const hosts = new Map(Object.entries(spec.repos).map(([repository, seed]) => [repository, hostOf(repository, seed)]));
  const home = present(hosts.get(spec.home), "the code host of the home repository");
  const rows = routedRows({ hosts, home: spec.home, asked });
  return { codeHost: { ...home, rows }, asked, after: () => afterOf(hosts) };
}

/** An operation that names a repository goes to that repository's world, and one that names none to the home world, so each call lands on the world it was aimed at: the one of `hosts` it names, else `home`'s, noted in `asked`. */
function routedRows({ hosts, home, asked }: RoutedRowsInput): NonNullable<CodeHost["rows"]> {
  const homeHost = present(hosts.get(home), "the code host of the home repository");
  return Object.fromEntries(Object.entries(homeHost.rows).map(([name, member]) => {
    if (typeof member !== "function" || name === "runnerWith") return [name, member];
    return [name, (...commandArguments: unknown[]) => {
      const request = commandArguments[0] as RowRequest | null;
      asked.push(noted(name, request));
      const target = hosts.get(typeof request?.repo === "string" ? request.repo : home) ?? homeHost;
      return (target.rows[name as keyof typeof target.rows] as RowOperation).apply(target.rows, commandArguments);
    }];
  })) as unknown as NonNullable<CodeHost["rows"]>;
}

function afterOf(hosts: Map<string, FakeHost>): Record<string, HoldRepositoryAfter> {
  return Object.fromEntries([...hosts].map(([repository, host]) => [repository, {
    pulls: Object.fromEntries([...host.rowsWorld.pulls].map(([number, pull]) => [number, { labels: pull.labels, comments: pull.comments, armed: pull.armed }])),
    repoLabels: host.rowsWorld.tail.pullwork.repoLabels === null ? null : [...host.rowsWorld.tail.pullwork.repoLabels],
    written: host.rowsWorld.calls,
  }]));
}

/**
 * What a call is noted as: the operation, what it did to the label or asked of the pull request, and the repository it named (`(own)` for none) with the number.
 * @param operation the name of the operation called
 * @param request the argument the operation was called with
 */
const noted = (operation: string, request: RowRequest | null): string =>
  `${[operation, request?.how, request?.label, request?.createdWith && `(made with ${JSON.stringify(request.createdWith)})`, request?.fields].filter(Boolean).join(" ")} ${request?.repo ?? "(own)"}#${request?.number ?? ""}`;

/**
 * The fake code host of one repository, holding the pull requests, rows and labels the spec gives it. It starts no `gh`, so nothing the child runs reaches GitHub.
 * @param repository the repository the host stands for, as `owner/name`
 * @param seed the pull requests, rows and labels the spec gives that repository
 */
function hostOf(repository: string, seed: HoldRepositorySpec): ReturnType<typeof createFakeCodeHost> {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = repository;
  seedPulls(world, seed.pulls ?? {});
  const seededRows = Object.entries(seed.rows ?? {});
  for (const [key, row] of seededRows) seedRow(world, key, row);
  if (seed.repoLabels !== undefined) world.tail.pullwork.repoLabels = new Set(seed.repoLabels);
  world.tail.pullwork.closingUnread = new Map(Object.entries(seed.closingUnread ?? {}));
  world.tail.pullwork.onWrite = writeRefusalOf(seed.refuse);
  return host;
}

function seedPulls(world: ReturnType<typeof createFakeCodeHost>["rowsWorld"], pulls: NonNullable<HoldRepositorySpec["pulls"]>): void {
  for (const [number, pull] of Object.entries(pulls)) {
    fakePull(world, Number(number), { labels: pull.labels ?? [], comments: pull.comments ?? [], armed: pull.armed ?? false, body: pull.body ?? "",
      closes: (pull.closes ?? []).map((closed) => closedRow(closed)) });
  }
}

function writeRefusalOf(refuse: HoldRepositorySpec["refuse"]) {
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
function seedRow(world: ReturnType<typeof createFakeCodeHost>["rowsWorld"], key: string, row: NonNullable<HoldRepositorySpec["rows"]>[string]): void {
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

/**
 * The host's own declaration with `tracker` and `code` replaced, so the keys the test names are declared exactly as the first repository is; returns the host file.
 * @param directory the temporary home the host file is written into
 * @param project the project whose repositories are declared
 * @param project.first the repository the primary key is declared with
 * @param project.keyed each other key, with the repository it is declared with
 */
export function declareProject(directory: string, { first, keyed }: HoldProject): string {
  mkdirSync(join(directory, ".agent-org"), { recursive: true });
  writeFileSync(join(directory, PROJECT_DECLARATION_PATH), JSON.stringify(declaredAs({ first, keyed })));
  const host = join(directory, ".agent-org", "host.json");
  writeFileSync(host, JSON.stringify({ schema: 1, home: directory, binDir: directory, primary: "fx", tool: directory, projects: [{ id: "fx", checkout: directory }] }));
  return host;
}

/** This host's own declaration with `tracker` and `code` replaced by `first` and the `keyed` repositories. */
function declaredAs({ first, keyed }: HoldProject): Record<string, unknown> {
  const own = JSON.parse(readFileSync(join(HOME_CHECKOUT, PROJECT_DECLARATION_PATH), "utf8")) as Record<string, unknown>;
  return { ...own, tracker: [{ key: "", repo: first, board: { owner: "a11ign", number: 1 } }],
    code: [{ key: "", repo: first }, ...Object.entries(keyed).map(([key, repository]) => ({ key, repo: repository }))] };
}
