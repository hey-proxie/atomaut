// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- host files in a temporary directory and plain readings; nothing is started (`pr-open-ticket-only-host.e2e.test.ts` runs `pr:open`)
/**
 * A ticket worker's `pr:open` on a machine that runs only the ticket board. Its host file keeps `clones` and `tickets` and declares no `primary`
 * project, so on 2026-10-19 every worker's `pr:open` died loading the project (`host.json has no primary field`) and no ticket pull request opened.
 * These tests pin that a ticket run on such a host loads and reaches the ticket's own checks, that any other run still refuses by name,
 * that the diff base follows the repository's default branch, and that no acceptance report is demanded where no project's CI reads one.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { diffBaseOf } from "../../pulls/pr-open.ts";
import { isTicketOnlyHost } from "../../project/project-config.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { DEFAULT_KEYWORDS } from "../ticket-source/source.ts";
import { ticketBodyReports } from "./pr-open-ticket.ts";

const scratch = temporaryDirectoryForFile("ticket-only-host-");

const hostFile = (name: string, host: object): string => {
  const path = join(scratch, name);
  writeFileSync(path, JSON.stringify(host));
  return path;
};
const TICKET_ONLY = hostFile("ticket-only.json", { clones: { app: "/work/app" }, tickets: { max: 1 } });
const WITH_PROJECT = hostFile("with-project.json", { primary: "p", projects: [], tickets: { max: 1 } });
const NO_TICKETS = hostFile("no-tickets.json", { clones: {} });

test("isTicketOnlyHost: a host with `tickets` and no `primary` is a ticket-only one, in a ticket run or any other", () => {
  assert.equal(isTicketOnlyHost(TICKET_ONLY), true);
});

test("isTicketOnlyHost: not with a `primary`, with no `tickets`, or with an unreadable host file", () => {
  assert.equal(isTicketOnlyHost(WITH_PROJECT), false);
  assert.equal(isTicketOnlyHost(NO_TICKETS), false);
  assert.equal(isTicketOnlyHost(join(scratch, "missing.json")), false);
});

const develop = (): string => "origin/develop\n";
const unset = (): string => { throw new Error("fatal: ref refs/remotes/origin/HEAD is not a symbolic ref"); };

test("diffBaseOf: `--base` wins, then the branch origin/HEAD names, then main", () => {
  assert.equal(diffBaseOf(["--base", "release"], develop), "origin/release");
  assert.equal(diffBaseOf([], develop), "origin/develop");
  assert.equal(diffBaseOf([], unset), "origin/main");
});

test("ticketBodyReports: the acceptance report is CI's by default and left out when no project's CI reads one", () => {
  const names = (reports: ReturnType<typeof ticketBodyReports>) => reports.map((report) => report.name);
  assert.ok(names(ticketBodyReports("NBF-1", { prReview: null, keywords: DEFAULT_KEYWORDS })).includes("acceptance"));
  assert.ok(!names(ticketBodyReports("NBF-1", { prReview: null, keywords: DEFAULT_KEYWORDS, acceptance: false })).includes("acceptance"));
});
