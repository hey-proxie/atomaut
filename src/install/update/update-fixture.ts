// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a git repository this file builds in a temporary directory stands for the remote; the services, `systemctl` and the dependency install are stand-ins
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { COMMANDS } from "../../commands.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { clearDrain, drainPath, readDrain, writeDrain } from "./update-drain.ts";
import { migrateInstall } from "../tool-copy/tool-migrate.ts";
import type { RunResult, ServiceName, ServiceState, ServiceDependencies } from "../service.ts";
import { toolVersionAt, versionNameOf } from "../tool-copy/tool-versions.ts";
import { buildVersion, completeUiBuild, currentVersionName, fetchMirror, mainVersionName, mirrorGit, pruneVersions, swapCurrent, uiBuildReleased, didSeedMirror } from "../tool-copy/tool-install.ts";
import type { UpdateDependencies } from "../update.ts";
import { memoryWorld } from "./release-world-memory.ts";
import type { UiSource } from "./ui-asset.types.ts";
import type { ReleaseWorld } from "./release-world.types.ts";
import type { Exec } from "../tool-copy/tool-install.types.ts";
import type { UpdateStatus } from "./update-safety.types.ts";
import type { Drain } from "./update-drain.types.ts";
import type { RunDirectory } from "./index.types.ts";
import type { ChangelogEntry, FixtureState, FixtureUi, ReleaseOptions, ReleaseWriting, UpdateFixtureOptions } from "./update-fixture.types.ts";

/** Where UI builds are fetched from unless a test says: nowhere. A release that declares a build fails on it, and one that does not never asks. */
const OFFLINE: UiSource = { releases: () => null, exec: () => { throw new Error("the update tests reach no network"); } };

export const NOW = Date.parse("2026-10-21T10:00:00.000Z");
export const HOUR = 3600e3;


interface FixtureScene {
  world: ReleaseWorld;
  remote: ReturnType<typeof releaseRemote>;
  stub: ReturnType<typeof stubServices>;
  git: ReturnType<typeof mirrorGit>;
  home: string;
  tool: string;
  checkout: string;
  env: NodeJS.ProcessEnv;
  state: FixtureState;
  drainFile: string;
  hostPath: string;
  binDir: string;
  restarted: ServiceName[];
  said: string[];
  errors: string[];
  statuses: UpdateStatus[];
  installs: string[];
}

const uiSource = (state: FixtureState): FixtureUi => ({ ui: state.ui });

/**
 * Everything `update` is given, real where it touches files, with the programs and the machine-wide parts stood in for.
 * @param options the settings a test sets, all optional
 * @param options.states the state each named service starts in
 * @param options.live the number of live runs
 * @param options.inUse the versions in use, or null for none known
 * @param options.platform the platform whose service units are written
 * @param options.world where the releases are built: in memory unless an end-to-end test gives the real one
 */
export function updateFixture(options: UpdateFixtureOptions = {}) {
  const scene = fixtureScene(options);
  return { ...scene.remote, ...scene.stub, ...fixtureViews(scene) };
}

function fixtureScene(options: NonNullable<Parameters<typeof updateFixture>[0]>): FixtureScene {
  const world = options.world ?? memoryWorld();
  const remote = releaseRemote(world);
  const home = join(remote.root, "home");
  const tool = join(home, ".atomaut", "tool");
  mkdirSync(join(home, ".atomaut"), { recursive: true });
  const stub = stubServices(home, options.states, options.platform);
  const checkout = join(remote.root, "atomaut");
  const environment = { ATOMAUT_HOME: join(home, ".atomaut"), HOME: home } as NodeJS.ProcessEnv;
  const state = fixtureState(options, checkout);
  return { world, remote, stub, git: mirrorGit(tool, world.exec), home, tool, checkout, env: environment, state, drainFile: drainPath(environment, home), hostPath: join(home, ".atomaut", "host.json"), binDir: join(home, ".local", "bin"), restarted: [], said: [], errors: [], statuses: [], installs: [] };
}

function fixtureState(options: NonNullable<Parameters<typeof updateFixture>[0]>, root: string): FixtureState {
  return { ui: OFFLINE, failBuild: false, pauses: [], startingAfter: undefined, live: options.live ?? 0, restartsItself: [], starting: 0, inUse: options.inUse === undefined ? [] : options.inUse, now: NOW, root };
}

function fixtureViews(scene: FixtureScene) {
  return {
    world: scene.world, home: scene.home, tool: scene.tool, checkout: scene.checkout, env: scene.env, state: scene.state,
    restarted: scene.restarted, said: scene.said, errors: scene.errors, statuses: scene.statuses, installs: scene.installs,
    drainFile: scene.drainFile, hostPath: scene.hostPath, binDir: scene.binDir,
    ...fixtureMethods(scene),
    mainName: () => mainVersionName(scene.git), versionOf: toolVersionAt, versionNameOf,
  };
}

function fixtureMethods(scene: FixtureScene) {
  const { state } = scene;
  return {
    deps: (over: Partial<UpdateDependencies> = {}): UpdateDependencies => fixtureDependencies(scene, over),
    runFromVersion: (name: string) => { state.root = join(scene.tool, "versions", name); },
    fetchUiFrom: (releases: string, exec: UiSource["exec"] = scene.world.exec) => { state.ui = { releases: () => releases, exec }; },
  };
}

function fixtureDependencies(scene: FixtureScene, over: Partial<UpdateDependencies>): UpdateDependencies {
  return { ...repositoryDependencies(scene), ...ownDependencies(scene), ...storeDependencies(scene), ...reportDependencies(scene), ...over };
}

function repositoryDependencies(scene: FixtureScene): Pick<UpdateDependencies, "root" | "git" | "fetch" | "build" | "completeUi" | "released" | "swap" | "current" | "pinned"> {
  return {
    root: scene.state.root, git: scene.git,
    fetch: (channel) => fetchChannel(scene, channel),
    build: (name, ref) => (scene.state.failBuild ? { state: "failed", folder: join(scene.tool, "versions", name), reason: "pnpm could not reach the registry" } : buildVersion({ tool: scene.tool, name, ref, ...uiSource(scene.state), unpacker: scene.world.exec, exec: standInInstall(scene, name) })),
    completeUi: (name) => completeUiBuild({ tool: scene.tool, name, ...uiSource(scene.state) }),
    released: (tag) => uiBuildReleased({ tool: scene.tool, tag, ui: scene.state.ui }),
    swap: (name) => swapCurrent(scene.tool, name),
    current: () => currentVersionName(scene.tool),
    pinned: () => undefined,
  };
}

/**
 * The dependency install of the release `name`: it is noted, and leaves the `node_modules` a real one leaves.
 * @param scene the fixture, which keeps the note
 * @param name the release installed
 */
const standInInstall = (scene: FixtureScene, name: string): Exec => (_file, _arguments, run) => {
  scene.installs.push(name);
  mkdirSync(join((run as RunDirectory).cwd, "node_modules"), { recursive: true });
};

function fetchChannel(scene: FixtureScene, channel: Parameters<UpdateDependencies["fetch"]>[0]): void {
  if (!existsSync(join(scene.tool, "repo.git", "HEAD"))) didSeedMirror(scene.tool, scene.remote.work, scene.world.exec);
  fetchMirror(scene.git, channel);
}

function ownDependencies(scene: FixtureScene): Pick<UpdateDependencies, "state" | "restart" | "liveRuns" | "startingRuns" | "restartsItself" | "pause" | "inUse" | "prune" | "migrate"> {
  return {
    state: (name) => scene.stub.states[name] ?? "not-registered",
    restart: (name) => { scene.restarted.push(name); },
    liveRuns: () => scene.state.live, startingRuns: () => scene.state.starting,
    restartsItself: (name) => scene.state.restartsItself.includes(name),
    pause: (ms) => notePause(scene.state, ms),
    inUse: () => scene.state.inUse,
    prune: (inUse) => pruneVersions({ tool: scene.tool, inUse, self: scene.state.root }),
    migrate: () => migrateInstall({ oldRoot: scene.checkout, tool: scene.tool, home: scene.home, env: scene.env, services: scene.stub.services, hostPath: scene.hostPath, binDir: scene.binDir }),
  };
}

function notePause(state: FixtureState, ms: number): void {
  state.pauses.push(ms);
  if (state.startingAfter !== undefined) Object.assign(state, { starting: state.startingAfter(state.pauses.length) });
}

function storeDependencies(scene: FixtureScene): Pick<UpdateDependencies, "drain" | "maxDeferHours" | "now" | "status" | "repair"> {
  return {
    drain: { read: (): Drain => readDrain(scene.drainFile), write: (record) => writeDrain(scene.drainFile, record), clear: () => clearDrain(scene.drainFile) },
    maxDeferHours: 2,
    now: () => scene.state.now,
    status: { write: (status) => { scene.statuses.push(status); } },
    repair: { diagnose: () => Promise.resolve([]), runsLive: () => false },
  };
}

function reportDependencies(scene: FixtureScene): Pick<UpdateDependencies, "upkeep" | "conventions" | "herdr" | "hostInstall" | "hostCheckHistory" | "runsSlice" | "watchdog" | "listener" | "restarts" | "out"> {
  return {
    upkeep: () => [],
    conventions: () => ({ said: [], failed: [] }),
    herdr: () => ({ said: [], failed: [], newFailures: 0 }),
    hostInstall: () => ({ said: [], failed: [] }),
    hostCheckHistory: () => ({ said: [], failed: [] }),
    runsSlice: () => ({ said: [], failed: [] }),
    watchdog: () => ({ said: [], failed: [] }), listener: () => ({ said: [], failed: [] }), restarts: () => ({ said: [], failed: [] }),
    out: { log: (line: string) => { scene.said.push(line); }, error: (line: string) => { scene.errors.push(line); } },
  };
}

/**
 * The services as a machine has them: units on disk (a map), `systemctl` recorded, and a state for each service. Machine-wide services are stood in for, so no test touches the real machine.
 * @param home the test's throwaway home folder
 * @param states the state each named service starts in
 * @param platform the platform whose service units are written
 */
export function stubServices(home: string, states: Partial<Record<ServiceName, ServiceState>> = {}, platform: "linux" | "darwin" = "linux") {
  const files = new Map<string, string>([[join(home, ".atomaut", "host.json"), "{}"], ["/opt/bin/herdr", ""]]);
  const calls: string[] = [];
  const services: ServiceDependencies = {
    platform, env: { PATH: "/opt/bin:/usr/bin" }, home, uid: 1000, node: "/opt/node/bin/node", toolRoot: "/unset", commands: COMMANDS, user: "alice",
    exists: (path) => files.has(path), read: (path) => files.get(path) ?? null, write: (path, text) => { files.set(path, text); },
    run: (file, commandArguments): RunResult => { calls.push([file, ...commandArguments].join(" ")); return { status: 0, stdout: "", stderr: "" }; },
  };
  return { services, files, calls, states };
}

/** A remote repository that cuts releases: each `release` commits `src/bin.ts`, a `package.json` that declares a dependency, and the changelog, and tags it.
 * @param world where the repository is
 */
export function releaseRemote(world: ReleaseWorld) {
  const { root, work } = newRemote(world);
  let changelog = "# atomaut\n";
  // eslint-disable-next-line unicorn/prefer-options-parameter -- the positional summary is the release helper's API for the tests of several chunks, which call it with a summary as their second argument
  const release = (version: string, summary = "a fix", { shipsUiBuild = false, files = {} }: ReleaseOptions = {}) => {
    writeRelease({ work, version, files, shipsUiBuild });
    changelog = nextChangelog({ work, previous: changelog, version, summary });
    world.commit(work, `v${version}`);
    world.tag(work, `v${version}`);
  };
  const onMain = (label: string) => { writeFileSync(join(work, "src", "main.txt"), `${label}\n`); world.commit(work, label); };
  return { root, work, release, onMain };
}

function newRemote(world: ReleaseWorld) {
  const root = temporaryDirectory("update-");
  const work = join(root, "remote");
  mkdirSync(work);
  world.init(work);
  return { root, work };
}

function writeRelease({ work, version, files, shipsUiBuild }: ReleaseWriting) {
  mkdirSync(join(work, "src"), { recursive: true });
  writeFiles(work, files);
  writeFileSync(join(work, "src", "bin.ts"), `// atomaut ${version}\n`);
  writeFileSync(join(work, "package.json"), `${JSON.stringify({ name: "atomaut", version, dependencies: { "left-pad": "1.0.0" }, ...(shipsUiBuild ? { atomaut: { shipsUiBuild: true } } : {}) })}\n`);
}

function writeFiles(work: string, files: Readonly<Record<string, string>>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(work, path)), { recursive: true });
    writeFileSync(join(work, path), text);
  }
}

function nextChangelog({ work, previous, version, summary }: ChangelogEntry): string {
  const text = previous.replace("# atomaut\n", () => `# atomaut\n\n## ${version}\n\n### Minor Changes\n\n- 1a2b3c4: ${summary}\n`);
  writeFileSync(join(work, "CHANGELOG.md"), text);
  return text;
}
