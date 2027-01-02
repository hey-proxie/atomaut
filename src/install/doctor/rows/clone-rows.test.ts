import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { diagnose } from "../diagnose.ts";
import type { DoctorDependencies } from "../doctor-dependencies.types.ts";
import { assertRow, byName, dependencies, HOST, HOST_WITH_PROJECT } from "../fake-machine-fixture.ts";
import type { HostFileWithTickets } from "./clone-rows.types.ts";

const checksOf = async (over: Partial<DoctorDependencies> = {}) => byName(await diagnose(dependencies(over)));

/** The doctor's machine readings, with `tickets.cloneOrganisation` on in the host file. */
const cloning = (): DoctorDependencies["readFile"] => {
  const read = dependencies().readFile;
  return (path) => {
    const text = read(path);
    if (text !== HOST) return text;
    const host = JSON.parse(HOST) as HostFileWithTickets;
    return JSON.stringify({ ...host, tickets: { ...host.tickets, cloneOrganisation: true } });
  };
};

test("with tickets.cloneOrganisation off, doctor's row is green and says how many repositories have no clone, that this is by choice, and the setting", async () => {
  const organisationClonesChecks = await checksOf({ unclonedRepositories: () => ({ uncloned: ["acme/corpus", "acme/.github"] }) });
  const row = organisationClonesChecks["organisation clones"];
  assert.deepEqual([row.ok, row.warning, row.fix], [true, undefined, null]);
  assert.equal(row.detail, "2 live repositories of the organisation have no clone, by choice: the board clones only the repositories a person picked (`tickets.cloneOrganisation` is off)");
});

test("A11-355: doctor lists every live organisation repository with no clone, as a warning that says the board clones them", async () => {
  const asked: string[][] = [];
  const checks = await checksOf({ readFile: cloning(), unclonedRepositories: (clones) => { asked.push(Object.keys(clones)); return { uncloned: ["acme/corpus", "acme/.github"] }; } });
  const row = checks["organisation clones"];
  assert.deepEqual([row.ok, row.warning], [true, true], "a warning: the board clones each one, so an install is not stopped");
  assert.equal(row.detail, "2 live repositories of the organisation have no clone: acme/corpus, acme/.github");
  assert.match(row.fix ?? "", /the board clones each one on its next sweep \(every few minutes\), and the moment a plan or a worker names it/);
  assert.equal(asked.length, 1, "it is asked of the host file's own clones");
});

test("A11-355: doctor says one repository in the singular, passes when none lacks a clone, and says when the organisation cannot be listed", async () => {
  const row = async (reading: ReturnType<NonNullable<DoctorDependencies["unclonedRepositories"]>> | Error) => {
    const checks = await checksOf({ readFile: cloning(), unclonedRepositories: () => { if (Error.isError(reading)) throw reading; return reading; } });
    return checks["organisation clones"];
  };
  const corpusRow = await row({ uncloned: ["acme/corpus"] });
  assert.equal(corpusRow.detail, "1 live repository of the organisation has no clone: acme/corpus");
  const none = await row({ uncloned: [] });
  assert.deepEqual([none.ok, none.warning, none.detail], [true, undefined, "every live repository of the organisation has a clone"]);
  const unreadable = await row({ unreadable: "the repositories of acme could not be listed" });
  assert.deepEqual([unreadable.ok, unreadable.warning], [true, true]);
  assert.equal(unreadable.detail, "could not check: the repositories of acme could not be listed");
  assert.match(unreadable.fix ?? "", /gh auth status/);
  assert.equal(unreadable.repair?.item, "access");
  const thrownRow = await row(new Error("gh is not signed in\nsecond line"));
  assert.equal(thrownRow.detail, "could not check: gh is not signed in", "a throw is said by its first line");
  const limited = await row({ unreadable: "rate limited, retry after 2026-12-25T10:32:00Z" });
  assert.deepEqual([limited.ok, limited.warning, limited.detail, limited.fix, limited.repair],
    [true, true, "could not check: rate limited, retry after 2026-12-25T10:32:00Z", "run `atomaut doctor` again after that time", undefined]);
  const organisationClonesChecks = await checksOf();
  assert.equal(organisationClonesChecks["organisation clones"], undefined, "a doctor given no reading asks nothing of the organisation");
});

const withClones = (clones: Record<string, string>) => JSON.stringify({ ...JSON.parse(HOST_WITH_PROJECT), clones });
const remoteReaderOf = (remotes: Record<string, string>) => {
  const remoteOf = (path: string) => remotes[path];
  return async () => remoteOf;
};
const KEYS_DECLARED: DoctorDependencies["declaredRepositories"] = async () => [{ key: ".github", repo: "a11ign/.github" }, { key: "lab-2", repo: "a11ign/lab" }, { key: "Lab", repo: "a11ign/Lab" }];
/**
 * The repositories the project declares: each must have a clone that a reviewer's label resolves to. A key the label cannot carry, or a clone the host lists under neither the key nor the name, is a repository nobody reviews.
 */
const DECLARED: DoctorDependencies["declaredRepositories"] = async () => [{ key: "", repo: "a11ign/a11ign" }, { key: "agent-org", repo: "a11ign/agent-org" }, { key: "github", repo: "a11ign/.github" }];
const cloneRows = (checks: Awaited<ReturnType<typeof diagnose>>) => checks.filter((check) => check.name.startsWith("clone of "));

test("A11-292: doctor passes a declared repository whose clone the host lists under its NAME, and says which label found it; the primary needs none", async () => {
  const rows = cloneRows(await diagnose(dependencies({ readFile: () => withClones({ "agent-org": "/c/agent-org", ".github": "/c/github" }), declaredRepositories: DECLARED })));
  assert.deepEqual(rows.map((row) => [row.name, row.ok]), [["clone of a11ign/agent-org", true], ["clone of a11ign/.github", true]], "one row per keyed repository, and none for the primary");
  assert.equal(rows[1].detail, "/c/github, found from the reviewer label `reviewer-github-1`");
});

test("A11-360: doctor fails a `clones` entry that is no repository (not a declared key or name, and its origin names none), and passes one a remote or the declaration names", async () => {
  const remotes: Record<string, string> = { "/c/stopgap": "https://github.com/a11ign/.github.git" };
  const cloneChecks = await diagnose(dependencies({ readFile: () => withClones({ "agent-org": "/c/agent-org", ".github": "/c/github", stopgap: "/c/stopgap", bogus: "/c/bogus" }), declaredRepositories: DECLARED, cloneRemotes: remoteReaderOf(remotes) }));
  const rows = cloneChecks.filter((check) => check.name.startsWith("clone ") && !check.name.startsWith("clone of "));
  assert.deepEqual(rows.map((row) => row.name), ["clone bogus"], "only the entry that names no repository");
  assert.match(rows[0].detail, /`bogus` in `clones` is no repository/);
  const askedNothing = await diagnose(dependencies({ readFile: () => withClones({ bogus: "/c/bogus" }), declaredRepositories: DECLARED }));
  const unasked = askedNothing.filter((check) => check.name === "clone bogus");
  assert.deepEqual(unasked, [], "a doctor given no remote reader asks nothing");
});

test("A11-292: doctor fails a declared repository with no clone under its key or its name, and names both and the entry that fixes it", async () => {
  const rows = cloneRows(await diagnose(dependencies({ readFile: () => withClones({ "agent-org": "/c/agent-org" }), declaredRepositories: DECLARED })));
  const github = present(rows.find((row) => row.name === "clone of a11ign/.github"), "the clone row of a11ign/.github");
  assert.equal(github.ok, false);
  assert.equal(github.detail, "host.json `clones` has no clone for a11ign/.github under `github` or `.github`, so a reviewer of it has no checkout");
  assert.equal(github.fix, 'add `".github": "<absolute path of the clone>"` to `clones` in the host file');
  assert.equal(present(rows.find((row) => row.name === "clone of a11ign/agent-org"), "the clone row of a11ign/agent-org").ok, true, "a repository that has one still passes");
});

test("A11-292: doctor fails a declared key that does not round-trip through a reviewer's label, even when its clone is listed", async () => {
  const rows = cloneRows(await diagnose(dependencies({ readFile: () => withClones({ ".github": "/c/github", "lab-2": "/c/lab", Lab: "/c/Lab" }), declaredRepositories: KEYS_DECLARED })));
  assert.equal(rows.length, 3);
  for (const row of rows) assertKeyRefused(row);
});

function assertKeyRefused(row: Awaited<ReturnType<typeof diagnose>>[number]): void {
  assert.equal(row.ok, false, row.name);
  assert.match(row.detail, /does not survive a reviewer's label: `reviewer-.+-1` reads back as no reviewer, so no pull request of a11ign\/.+ is reviewed$/);
  assert.match(row.fix ?? "", /^give a11ign\/.+ a key of lower-case letters, digits and hyphens that does not end in `-<digits>`, in `code` of project.json$/);
}

test("A11-292: doctor asks the project's repositories only of a host that has a project, and says when the declaration cannot be read", async () => {
  const hostOnly = await diagnose(dependencies({ readFile: () => HOST, declaredRepositories: DECLARED }));
  assert.deepEqual(cloneRows(hostOnly), [], "a ticket-only host declares no repository");
  const unread = await diagnose(dependencies({ readFile: () => withClones({ netbox: "/src/netbox" }), declaredRepositories: async () => { throw new Error("ENOENT: project.json\nsecond line"); } }));
  assertRow(byName(unread), "repository clones", { ok: false, detail: "the project's repositories cannot be read (ENOENT: project.json)" });
});

const FORESAY_ORIGIN = "https://github.com/a11ign/foresay.git";
const renamedHost = (clones: Record<string, string>, repository: string, key = "announcement-emulator") => dependencies({ readFile: () => withClones(clones), cloneRemotes: remoteReaderOf({ "/c/a": FORESAY_ORIGIN }),
  declaredRepositories: async () => [{ key: "", repo: "a11ign/a11ign" }, { key, repo: repository }] });

test("HEY-706: doctor warns once when project.json still declares the old name of a clone, and says what to change", async () => {
  const checks = await diagnose(renamedHost({ "announcement-emulator": "/c/a", foresay: "/c/a" }, "a11ign/announcement-emulator"));
  const rows = checks.filter((check) => check.name.startsWith("declaration of "));
  assert.deepEqual(rows.map((row) => [row.name, row.warning, row.detail, row.fix]), [["declaration of a11ign/foresay", true,
    "project.json declares a11ign/announcement-emulator for a clone whose origin is a11ign/foresay", "change a11ign/announcement-emulator to a11ign/foresay in `code` of project.json"]]);
});

test("HEY-706: a renamed clone the board can review has no row, whether declared by its new name or not declared", async () => {
  const declared = await diagnose(renamedHost({ "old-name": "/c/a" }, "a11ign/foresay", "emulator"));
  assert.deepEqual(declared.filter((check) => check.name === "clone of a11ign/foresay").map((row) => [row.ok, row.detail]), [[true, "/c/a, found from the reviewer label `reviewer-emulator-1`"]]);
  assert.deepEqual(declared.filter((check) => check.name.startsWith("declaration of ")), []);
  const undeclared = await diagnose(renamedHost({ "announcement-emulator": "/c/a" }, "a11ign/lab", "lab"));
  assert.deepEqual(undeclared.filter((check) => check.name.includes("foresay") || check.name === "clone announcement-emulator"), []);
});
