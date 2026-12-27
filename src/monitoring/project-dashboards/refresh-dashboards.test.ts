/** HEY-497: the dashboards of the repositories `tickets.monitoring.dashboards` names reach Grafana's folder, and atomaut's own are the release's. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { defaultPlace } from "../install-program.ts";
import { MONITORING_DIR } from "../journal.ts";
import { marksFor } from "./annotations.ts";
import { refreshDashboards } from "./refresh-dashboards.ts";
import type { DashboardCode, Act, DashboardName, Marked, World } from "./project-dashboards.types.ts";

const SHOP = "example/shop";
const BLOG = "example/blog";
const RELEASE = join(MONITORING_DIR, "grafana/dashboards");

/** A dashboard of `uid` and `title` with `more`, which already holds both marks, so that it is installed byte for byte. */
const dashboard = (uid: string, title: string, more: Record<string, unknown> = {}): string => JSON.stringify({ uid, title, panels: [], annotations: { list: [{ name: "Deploys" }, { name: "Restarts" }] }, ...more });
const unmarked = (uid: string, title: string, more: Record<string, unknown> = {}): string => JSON.stringify({ uid, title, panels: [], ...more });


const OWN = JSON.parse(readFileSync(join(RELEASE, "hosts-and-failures.json"), "utf8")) as DashboardName;
const BOXES = dashboard("the-boxes", "The boxes");
const LARGE = "x".repeat(1_000_000);

test("a good file is installed and said, and a second run writes and says nothing", () => {
  const { run, path, read } = store();
  const world = { [SHOP]: { "the-boxes.json": BOXES } };
  assert.deepEqual(run(world), { said: [`installed the dashboard "The boxes" of ${SHOP}`], failure: "" });
  assert.equal(read(SHOP, "the-boxes.json"), BOXES);
  utimesSync(path(SHOP, "the-boxes.json"), 1, 1);
  assert.deepEqual(run(world), { said: [], failure: "" });
  assert.equal(statSync(path(SHOP, "the-boxes.json")).mtimeMs, 1000);
  const folderOfShop = dirname(path(SHOP, "the-boxes.json"));
  assert.deepEqual(readdirSync(folderOfShop), ["the-boxes.json"]);
});

const REFUSED: readonly (readonly [why: RegExp, name: string, text: string])[] = [
  [/its name is not/, "the boxes.json", BOXES],
  [/larger than 1 MB/, "a.json", dashboard("big", "Big", { pad: LARGE })],
  [/not a JSON object with a panels list/, "a.json", "{"],
  [/not a JSON object with a panels list/, "a.json", "[]"],
  [/not a JSON object with a panels list/, "a.json", "null"],
  [/not a JSON object with a panels list/, "a.json", JSON.stringify({ uid: "a", title: "A" })],
  [/no uid/, "a.json", JSON.stringify({ title: "A", panels: [] })],
  [/no uid/, "a.json", dashboard("a b", "A")],
  [/no uid/, "a.json", dashboard("a".repeat(41), "A")],
  [/no title/, "a.json", dashboard("a", "")],
  [/no title/, "a.json", JSON.stringify({ uid: "a", panels: [] })],
  [new RegExp(`its uid "${OWN.uid}" is used by atomaut's own hosts-and-failures.json`), "a.json", dashboard(OWN.uid, "Mine")],
  [new RegExp(`its title "${OWN.title}" is used by atomaut's own`), "a.json", dashboard("mine", OWN.title)],
];

test("each file that cannot be taken is refused with the repository, the file and the reason, once the others are in place", () => {
  for (const refusal of REFUSED) assertRefused(...refusal);
});

/** The file `name` holding `text` is refused for `why`, and a good file beside it is installed. */
function assertRefused(why: RegExp, name: string, text: string): void {
  const { run, read } = store();
  const { said, failure } = run({ [SHOP]: { [name]: text, "z.json": BOXES } });
  assert.ok(failure.startsWith(`${SHOP} grafana/${name} is refused: `), failure);
  assert.match(failure, why);
  assert.deepEqual([read(SHOP, name), read(SHOP, "z.json"), said.length], [null, BOXES, 1]);
}

/** A store with the release's dashboards installed. `run` refreshes it from `world` and the repositories `named`, and gives what was said and what the step threw. */
function store() {
  const place = defaultPlace(temporaryDirectory("dashboards-"));
  const folder = join(place.dir, "grafana/dashboards");
  mkdirSync(folder, { recursive: true });
  mkdirSync(place.unitDir, { recursive: true });
  writeFileSync(join(place.unitDir, "monitoring-vector.service"), "unit");
  writeFileSync(join(place.dir, "compose.yaml"), "compose");
  for (const name of readdirSync(RELEASE)) writeFileSync(join(folder, name), readFileSync(join(RELEASE, name)));
  const run = (world: World, named: readonly string[] = Object.keys(world), release = RELEASE) => {
    const said: string[] = [];
    const failure = failureOf(() => refreshDashboards({ place, seams: { release, repositories: () => named, code: () => codeOf(world), say: (line) => void said.push(line) } }));
    assertOwnUntouched(folder, release);
    return { said, failure };
  };
  const path = (repository: string, name: string) => join(folder, "projects", repository, name);
  const read = (repository: string, name: string) => (existsSync(path(repository, name)) ? readFileSync(path(repository, name), "utf8") : null);
  return { place, folder, run, path, read };
}

/** Every one of the dashboards of `release` is in `folder`, byte for byte. */
function assertOwnUntouched(folder: string, release: string): void {
  for (const name of readdirSync(release)) assert.deepEqual(readFileSync(join(folder, name)), readFileSync(join(release, name)), name);
}

/** What `refresh` threw, or nothing. */
function failureOf(refresh: Act): string {
  try {
    refresh();
    return "";
  } catch (error) {
    return (error as Error).message;
  }
}

/** A stand-in code host over `world`. */
function codeOf(world: World): DashboardCode {
  const filesOf = (repository: string): Record<string, string> => {
    const files = world[repository];
    if (files === undefined || files === "refused") throw new Error(`HTTP 404: ${repository}\nNot Found`);
    return files;
  };
  return {
    run: () => "",
    rows: {
      treeFilesOf: ({ repo: repository }) => ["README.md", "grafana/deeper/no.json", "docs/grafana/no.json", ...Object.keys(filesOf(repository)).map((name) => `grafana/${name}`)],
      rawFileTextOf: ({ repo: repository, path }) => {
        const text = filesOf(repository)[path.slice("grafana/".length)];
        if (text === undefined || text === "refused") throw new Error(`cannot read ${path}`);
        return text;
      },
    },
  };
}

test("a uid or title goes to the first repository in the setting, and the first file by name", () => {
  const { run, read } = store();
  const world = { [SHOP]: { "b.json": BOXES, "a.json": BOXES }, [BLOG]: { "c.json": dashboard("other", "The boxes") } };
  const { failure } = run(world, [SHOP, BLOG]);
  assert.match(failure, /example\/shop grafana\/b.json is refused: its uid "the-boxes" is used by example\/shop's grafana\/a.json/);
  assert.match(failure, /example\/blog grafana\/c.json is refused: its title "The boxes" is used by example\/shop's grafana\/a.json/);
  assert.deepEqual([read(SHOP, "a.json"), read(SHOP, "b.json"), read(BLOG, "c.json")], [BOXES, null, null]);
});

test("a file a person copied in stays, and the project's is refused with the file to delete", () => {
  const { folder, run, read } = store();
  const copied = join(folder, "old/the-boxes.json");
  mkdirSync(dirname(copied), { recursive: true });
  writeFileSync(copied, BOXES);
  const { failure } = run({ [SHOP]: { "the-boxes.json": BOXES } });
  assert.ok(failure.includes(`used by ${copied} (delete that file if a person copied it in)`), failure);
  assert.deepEqual([readFileSync(copied, "utf8"), read(SHOP, "the-boxes.json")], [BOXES, null]);
});

test("a changed file is replaced, and one whose new version is refused keeps the last good one", () => {
  const { run, read } = store();
  run({ [SHOP]: { "a.json": BOXES } });
  const changed = dashboard("the-boxes", "The boxes, again");
  assert.deepEqual(run({ [SHOP]: { "a.json": changed } }).said, [`replaced the dashboard "The boxes, again" of ${SHOP}`]);
  const { said, failure } = run({ [SHOP]: { "a.json": "{" } });
  assert.deepEqual([said, read(SHOP, "a.json")], [[], changed]);
  assert.match(failure, /a.json is refused/);
});

test("a repository or a file that cannot be read keeps what is installed, with a warning and no failure", () => {
  const { run, read } = store();
  run({ [SHOP]: { "a.json": BOXES } });
  const unlisted = run({ [SHOP]: "refused" });
  assert.deepEqual([unlisted.failure, read(SHOP, "a.json")], ["", BOXES]);
  assert.deepEqual(unlisted.said, [`cannot read grafana/ of ${SHOP}: HTTP 404: ${SHOP} Not Found; its dashboards are left as they are level=warn`]);
  const unread = run({ [SHOP]: { "a.json": "refused", "b.json": "refused" } });
  assert.deepEqual([unread.failure, read(SHOP, "a.json"), read(SHOP, "b.json")], ["", BOXES, null]);
  assert.deepEqual(unread.said, ["a", "b"].map((name) => `cannot read grafana/${name}.json of ${SHOP}: cannot read grafana/${name}.json; it is left as it is level=warn`));
});

test("an installed file whose uid an earlier one now has is removed, saying why, also while its repository cannot be read", () => {
  for (const shop of [{ "a.json": BOXES }, "refused"] as const) assertGivesWay(shop);
});

/** With the shop's repository holding `shop`, its installed file gives way to the same uid of the blog, which now comes first. */
function assertGivesWay(shop: World[string]): void {
  const { run, read } = store();
  run({ [SHOP]: { "a.json": BOXES } });
  const { said } = run({ [BLOG]: { "c.json": BOXES }, [SHOP]: shop }, [BLOG, SHOP]);
  assert.ok(said.includes(`removed the dashboard "The boxes" of ${SHOP}: its uid "the-boxes" is used by ${BLOG}'s grafana/c.json`), said.join("\n"));
  assert.deepEqual([read(SHOP, "a.json"), read(BLOG, "c.json")], [null, BOXES]);
}

test("a uid that moves to another file is removed from the first before the second is written", () => {
  const { run, read } = store();
  run({ [SHOP]: { "b.json": BOXES } });
  assert.equal(run({ [SHOP]: { "a.json": BOXES } }).failure, "");
  assert.deepEqual([read(SHOP, "a.json"), read(SHOP, "b.json")], [BOXES, null]);
});

test("a file gone from the repository, and a repository gone from the setting, are removed with their folders", () => {
  const { folder, run, read } = store();
  run({ [SHOP]: { "a.json": BOXES, "b.json": dashboard("b", "B") } });
  assert.deepEqual(run({ [SHOP]: { "b.json": dashboard("b", "B") } }).said, [`removed the dashboard "The boxes" of ${SHOP}: it is gone from the repository`]);
  assert.equal(read(SHOP, "a.json"), null);
  assert.deepEqual(run({}, []).said, [`removed the dashboard "B" of ${SHOP}: its repository is not in tickets.monitoring.dashboards`]);
  assert.equal(existsSync(join(folder, "projects/example")), false);
});

test("an old dashboard of atomaut's is replaced by the release's and said", () => {
  const { folder, run } = store();
  writeFileSync(join(folder, "hosts-and-failures.json"), "old");
  assert.deepEqual(run({}, []).said, ["replaced atomaut's dashboard hosts-and-failures.json with this release's"]);
});

test("a repository whose name ends in .json is refreshed like any other", () => {
  const { run, read } = store();
  const world = { "example/shop.json": { "a.json": BOXES } };
  run(world);
  assert.deepEqual(run(world), { said: [], failure: "" });
  assert.equal(read("example/shop.json", "a.json"), BOXES);
});

test("a dashboard a later release drops is removed and said, and a copied-in file stays", () => {
  const { folder, run } = store();
  const older = temporaryDirectory("release-");
  writeFileSync(join(older, "old-name.json"), dashboard("renamed", "Renamed"));
  run({}, [], older);
  writeFileSync(join(folder, "copied.json"), "{}");
  const newer = temporaryDirectory("release-");
  writeFileSync(join(newer, "new-name.json"), dashboard("renamed", "Renamed"));
  const { said } = run({}, [], newer);
  assert.deepEqual(said, ["removed atomaut's dashboard old-name.json, which this release no longer holds", "installed atomaut's dashboard new-name.json with this release's"]);
  assert.deepEqual([existsSync(join(folder, "old-name.json")), existsSync(join(folder, "copied.json"))], [false, true]);
});

test("with no repository named the code host is not asked for, and a host that is no store does nothing", () => {
  const { place, folder } = store();
  const asked = () => assert.fail("the code host was asked for");
  refreshDashboards({ place, seams: { repositories: () => [], code: asked, say: asked } });
  writeFileSync(join(folder, "hosts-and-failures.json"), "old");
  for (const needed of [join(place.unitDir, "monitoring-vector.service"), join(place.dir, "compose.yaml")]) without(needed, () => refreshDashboards({ place, seams: { repositories: asked, code: asked, say: asked } }));
  assert.equal(readFileSync(join(folder, "hosts-and-failures.json"), "utf8"), "old");
});

/** Runs `act` while the file at `path` is away. */
function without(path: string, act: Act): void {
  const text = readFileSync(path, "utf8");
  rmSync(path);
  act();
  writeFileSync(path, text);
}

test("a project's file has the deploy and restart marks for all hosts once installed, and keeps one of the same name it holds", () => {
  const { run, read } = store();
  const own = { name: "Deploys", expr: "vector(1)" };
  run({ [SHOP]: { "plain.json": unmarked("plain", "Plain"), "marked.json": dashboard("marked", "Marked", { annotations: { list: [own] } }) } });
  const marksOf = (name: string) => (JSON.parse(read(SHOP, name)!) as Marked).annotations.list;
  assert.deepEqual(marksOf("plain.json"), marksFor(""));
  assert.deepEqual(marksOf("marked.json"), [own, marksFor("")[1]]);
  assert.match(marksFor("")[0]!.expr, /atomaut_deployed_at_seconds\[1h\]/);
});

test("a file that already holds both marks is installed as it is", () => {
  const { run, read } = store();
  const both = dashboard("marked", "Marked", { annotations: { list: [{ name: "Deploys" }, { name: "Restarts" }] } });
  run({ [SHOP]: { "marked.json": both } });
  assert.equal(read(SHOP, "marked.json"), both);
});

test("an installed file with no marks gets them while its repository cannot be read, or its new version is refused", () => {
  for (const later of ["refused", { "plain.json": "{" }] as const) assertMarkedWhileKept(later);
});

/** A file installed without marks has them after a refresh from `later`, which cannot give a new one. */
function assertMarkedWhileKept(later: World[string]): void {
  const { run, path, read } = store();
  const plain = unmarked("plain", "Plain");
  run({ [SHOP]: { "plain.json": plain } });
  writeFileSync(path(SHOP, "plain.json"), plain);
  assert.equal(run({ [SHOP]: later }).said.filter((line) => line.startsWith("replaced")).length, 1);
  assert.match(read(SHOP, "plain.json")!, /atomaut_deployed_at_seconds/);
}

test("a clash still refuses and fails the step while the repository of the installed file cannot be read", () => {
  const { run } = store();
  run({ [SHOP]: {}, [BLOG]: { "x.json": dashboard("x", "Shared") } });
  const { failure } = run({ [SHOP]: { "x.json": dashboard("x", "Mine") }, [BLOG]: "refused" });
  assert.match(failure, new RegExp(`${BLOG} grafana/x.json is refused: its uid "x" is used by`));
});

test("an installed file that its marks took past 1 MB stays when its repository cannot be read", () => {
  const { run, read } = store();
  const nearly = unmarked("big", "Big", { pad: "x".repeat(999_900) });
  run({ [SHOP]: { "big.json": nearly } });
  const installed = read(SHOP, "big.json");
  assert.ok(Buffer.byteLength(installed!) > 1_000_000);
  assert.equal(run({ [SHOP]: "refused" }).failure, "");
  assert.equal(read(SHOP, "big.json"), installed);
});

test("adding the marks keeps what else the file says of its annotations", () => {
  const { run, read } = store();
  run({ [SHOP]: { "plain.json": unmarked("plain", "Plain", { annotations: { enable: true } }) } });
  assert.equal((JSON.parse(read(SHOP, "plain.json")!) as Marked).annotations.enable, true);
});
