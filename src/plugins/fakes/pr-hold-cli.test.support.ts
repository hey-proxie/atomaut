// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs the real `pr:hold` over the fake code host in this process, with no `gh` on its PATH
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asProgram, crashingAsNode, inProcess } from "../../lib/in-process-command.test.support.ts";
import { HOME_CHECKOUT, parseProjectDeclaration, PROJECT_DECLARATION_PATH, substituteProjectDeclaration } from "../../project/project-config.ts";
import { main } from "../../pulls/pr-hold.ts";
import { substituteCodeHost } from "../active.ts";
import type { CodeHost } from "../contracts/code-host.ts";
import { createFakeCodeHost } from "./code-host.ts";
import { fakePull } from "./code-host-pulls.ts";
import { fakeRow } from "./code-host-rows.ts";

const CLI = new URL("../../pulls/pr-hold.ts", import.meta.url);

/** A pull request one repository holds. `closes` are the rows it closes: by number in its own repository (`1300`), or as `owner/repo#number` in another. */
export type HoldPull = { labels?: string[]; comments?: string[]; armed?: boolean; body?: string; closes?: (number | string)[] };
/** A row: in the repository itself by its number (`"1325"`), in another by `owner/repo#number`. */
export type HoldRow = { state?: "OPEN" | "CLOSED"; labels?: string[]; body?: string; comments?: string[] };

export type HoldRepoSpec = {
  pulls?: Record<string | number, HoldPull>;
  rows?: Record<string | number, HoldRow>;
  /** The labels the repository holds: a label added that is not among them is refused as `not found` unless the caller asked for it to be made. Absent: the repository holds every label. */
  repoLabels?: string[];
  /** A write refused with this message, named as the fake notes it (`editHeldPullLabel #9001 add hold:worker-judge`). */
  refuse?: Record<string, string>;
  /** Pull requests GitHub lists as closing a row (`owner/repo#number`) that cannot be read. */
  closingUnread?: Record<string, { number: number; repo: string }[]>;
};

/** `home` is the repository a call that names none is aimed at; `repos` is one fake world for each repository the command may be aimed at. */
export type HoldSpec = { home: string; repos: Record<string, HoldRepoSpec> };

/** The project the command reads its declared repositories from: the first, and each other repository by its key. */
export type HoldProject = { first: string; keyed: Record<string, string> };

export type HoldRepoAfter = { pulls: Record<number, { labels: string[]; comments: string[]; armed: boolean }>; repoLabels: string[] | null; written: string[] };
export type HoldRun = { status: number | null; stdout: string; stderr: string; asked: string[]; repos: Record<string, HoldRepoAfter> };

/**
 * Runs `pr-hold.ts`'s command in this process with `argv` over the fake code host `spec` describes, in the project `project` declares. No `gh` answer is stubbed, so how GitHub words its answers is left to the GitHub plugin's own tests.
 */
export async function holdOverFake(project: HoldProject, spec: HoldSpec, ...argv: string[]): Promise<HoldRun> {
  const dir = mkdtempSync(join(tmpdir(), "pr-hold-fake-"));
  const world = entered(project, spec);
  try {
    return await ranOver(dir, world, argv);
  } finally {
    leave(dir);
  }
}

/** Puts the `project` and the fake code host of `spec` where the command finds them. */
function entered(project: HoldProject, spec: HoldSpec): ReturnType<typeof worldsOf> {
  const world = worldsOf(spec);
  substituteCodeHost(world.codeHost);
  substituteProjectDeclaration(declarationOf(project));
  return world;
}

/** The command over `world`, run with `argv` in the home `dir`, with a PATH that holds no `gh`, so one that reached for it fails where it stands instead of reaching GitHub. */
async function ranOver(dir: string, world: ReturnType<typeof worldsOf>, argv: string[]): Promise<HoldRun> {
  const { status, stdout, stderr } = await inProcess(crashingAsNode(asProgram(CLI, argv, () => main())), { PATH: dir, HOME: dir });
  return { status, stdout, stderr, asked: world.asked, repos: world.after() };
}

function leave(dir: string): void {
  substituteProjectDeclaration(null);
  substituteCodeHost(null);
  rmSync(dir, { recursive: true, force: true });
}

/** The declaration of `project`: this host's own, with `tracker` and `code` replaced. */
function declarationOf(project: HoldProject) {
  return parseProjectDeclaration(JSON.stringify(declaredAs(project)));
}

/** A fake world for each repository `spec` names, the code host that sends each call to its own, what was asked of it, and each world as it is afterwards. */
function worldsOf(spec: HoldSpec) {
  const asked: string[] = [];
  const hosts = new Map(Object.entries(spec.repos).map(([repo, seed]) => [repo, hostOf(repo, seed)]));
  const home = hosts.get(spec.home)!;
  const rows = routedRows({ hosts, home: spec.home, asked });
  return { codeHost: { ...home, rows }, asked, after: () => afterOf(hosts) };
}

/** An operation that names a repository goes to that repository's world, and one that names none to the home world, so each call lands on the world it was aimed at: the one of `hosts` it names, else `home`'s, noted in `asked`. */
function routedRows({ hosts, home, asked }: { hosts: Map<string, FakeHost>; home: string; asked: string[] }): NonNullable<CodeHost["rows"]> {
  return Object.fromEntries(Object.entries(hosts.get(home)!.rows!).map(([name, member]) => {
    if (typeof member !== "function" || name === "runnerWith") return [name, member];
    return [name, (...args: unknown[]) => {
      const request = args[0] as { repo?: unknown } | null;
      asked.push(noted(name, request));
      const target = hosts.get(typeof request?.repo === "string" ? request.repo : home) ?? hosts.get(home)!;
      return (target.rows![name as keyof typeof target.rows] as (...given: unknown[]) => unknown).apply(target.rows, args);
    }];
  })) as unknown as NonNullable<CodeHost["rows"]>;
}

function afterOf(hosts: Map<string, FakeHost>): Record<string, HoldRepoAfter> {
  return Object.fromEntries([...hosts].map(([repo, host]) => [repo, {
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
const noted = (operation: string, request: any): string =>
  `${[operation, request?.how, request?.label, request?.createdWith && `(made with ${JSON.stringify(request.createdWith)})`, request?.fields].filter(Boolean).join(" ")} ${request?.repo ?? "(own)"}#${request?.number ?? ""}`;

type FakeHost = ReturnType<typeof createFakeCodeHost>;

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
  for (const [key, row] of Object.entries(seed.rows ?? {})) seedRow(world, key, row);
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
function closedRow(closed: number | string): { number: number; labels: string[]; repo?: string } {
  if (typeof closed === "number") return { number: closed, labels: [] };
  const [repo, number] = closed.split("#");
  return { number: Number(number), labels: [], repo };
}

/**
 * The host's own declaration with `tracker` and `code` replaced, so the keys the test names are declared exactly as the first repository is; returns the host file.
 * @param dir the temporary home the host file is written into
 * @param project the project whose repositories are declared
 * @param project.first the repository the primary key is declared with
 * @param project.keyed each other key, with the repository it is declared with
 */
export function declareProject(dir: string, { first, keyed }: HoldProject): string {
  mkdirSync(join(dir, ".agent-org"), { recursive: true });
  writeFileSync(join(dir, PROJECT_DECLARATION_PATH), JSON.stringify(declaredAs({ first, keyed })));
  const host = join(dir, ".agent-org", "host.json");
  writeFileSync(host, JSON.stringify({ schema: 1, home: dir, binDir: dir, primary: "fx", tool: dir, projects: [{ id: "fx", checkout: dir }] }));
  return host;
}

/** This host's own declaration with `tracker` and `code` replaced by `first` and the `keyed` repositories. */
function declaredAs({ first, keyed }: HoldProject): Record<string, unknown> {
  const own = JSON.parse(readFileSync(join(HOME_CHECKOUT, PROJECT_DECLARATION_PATH), "utf8")) as Record<string, unknown>;
  return { ...own, tracker: [{ key: "", repo: first, board: { owner: "a11ign", number: 1 } }],
    code: [{ key: "", repo: first }, ...Object.entries(keyed).map(([key, repo]) => ({ key, repo }))] };
}
