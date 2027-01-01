/**
 * The schema, not the docs, holds the example the writer test reads, because the docs' key table no longer carries example values.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { SCHEMA } from "../config-schema/config-schema.ts";
import { IMPROVEMENT_ROWS } from "../config-schema/config-schema-improvements.ts";
import { clones } from "../settings-view/settings-fixture.ts";
import type { ImprovementSettings } from "./index.types.ts";
import { defaultInstance } from "./instance-identity.ts";
import { hasPlansInBatches } from "./planning-readers.ts";
import { parseTicketSettings } from "./settings-parse.ts";
import { TicketSettingsRefusalError } from "./settings-refusal.ts";

test("HEY-52: the switch for a reviewer's ask is off by default, is its own, and takes only true or false", () => {
  assert.equal(parseTicketSettings({ clones }).autoAnswer?.reviews, false);
  const on = parseTicketSettings({ clones, tickets: { autoAnswerReviews: true } }).autoAnswer;
  assert.deepEqual([on?.reviews, on?.on], [true, false], "it does not turn the run's own questions on");
  assert.equal(parseTicketSettings({ clones, tickets: { autoAnswer: true } }).autoAnswer?.reviews, false);
  assert.throws(() => parseTicketSettings({ clones, tickets: { autoAnswerReviews: "yes" } }), /tickets\.autoAnswerReviews.*must be true or false/);
});

test("only `clones` is required, every repository in it is offered, and every other setting has a default", () => {
  const settings = parseTicketSettings({ clones }, { home: "/home/me" });
  assert.deepEqual(Object.keys(settings.clones), ["nbl-ui-netbox", "nbl-ui-platform", "platform-monorepo"]);
  assert.equal(settings.max, 3);
  assert.equal(settings.port, 4747);
  assert.equal(settings.uiPort, 4748);
  assert.equal(settings.herdrSession, "tickets", "never the org's own session");
  assert.equal(settings.stateDir, "/home/me/.local/state/atomaut");
  assert.equal(settings.worktreeRoot, "/home/me/.local/state/atomaut/tickets/worktrees");
  assert.equal(settings.providers.blocks.tracker.settings.key.value, undefined, "the key is the tracker plugin's: the block holds none, and the plugin defaults it to the Keychain service");
});

test("the `tickets` block and `stateDir` override the defaults", () => {
  const settings = parseTicketSettings({ clones, stateDir: "/state", tickets: { max: 5, port: 5000, herdrSession: "nbl", worktreeRoot: "/wt", linearKey: { path: "/keys/linear" } } });
  assert.deepEqual({ ...settings, clones: undefined, providers: undefined }, {
    clones: undefined,
    providers: undefined,
    stackRequired: true,
    takenStates: [],
    max: 5,
    port: 5000,
    uiPort: 4748,
    herdrSession: "nbl",
    instance: defaultInstance(),
    worktreeRoot: "/wt",
    stateDir: "/state",
    binDir: join(homedir(), ".local", "bin"),
    brief: null,
    review: null,
    deny: [],
    plugins: [],
    terminal: null,
    plan: null,
    planner: null,
    writer: null,
    preflight: [],
    workingState: null,
    dependencyEpic: undefined,
    toolRepository: undefined,
    connectors: [],
    neverHold: [],
    eventSources: {},
    publish: null,
    drafts: true,
    designTools: false,
    fixRedMain: true,
    lessons: true,
    localReview: false,
    autoAnswer: { on: false, reviews: false, threshold: 0.9, model: "haiku" },
    readiness: false,
    capture: false,
    prReview: null,
    reviewer: null,
    reviewerRequired: false,
    publishWhen: "ready-to-merge",
    pick: "assigned",
    stallMinutes: 30,
    fleetCommand: ["fleet"],
    overlapReserveMinutes: 30,
    stallTimeoutHours: { run: 3, pull: 3 },
    filing: { afterHours: 6, dailyCap: 10 },
    idleFill: { enabled: true, perDay: 10 },
    monitoring: null, operator: { enabled: true, runsPerDay: 24, actionsPerRun: 8, model: "haiku", maxBudgetUsd: 0.5 },
    suggestMinSample: 20,
    evalTokenCap: 300_000_000,
    evalLive: false,
    competitive: undefined,
    triage: undefined,
    improvements: undefined,
    ciBudgetMinutes: 300,
    ciHoldPublic: false,
    githubLineMinutes: 15,
    updateMaxDeferHours: 2,
    reviewComments: [],
  });
});

test("A11-261: the CI budget is a whole number of weighted minutes per ticket, 300 by default, and 0 is none", () => {
  assert.equal(parseTicketSettings({ clones }).ciBudgetMinutes, 300);
  assert.equal(parseTicketSettings({ clones, tickets: { ciBudgetMinutes: 120 } }).ciBudgetMinutes, 120);
  assert.equal(parseTicketSettings({ clones, tickets: { ciBudgetMinutes: 0 } }).ciBudgetMinutes, 0, "0 is no budget, not a refusal");
  for (const refused of [-1, 1.5, "300", null, true]) assert.throws(() => parseTicketSettings({ clones, tickets: { ciBudgetMinutes: refused } }), /tickets\.ciBudgetMinutes.*must be a whole number of 0 or more/, String(refused));
});

test("the page's port is its own: it can be moved, and is refused when it is the instance's", () => {
  assert.equal(parseTicketSettings({ clones, tickets: { uiPort: 5001 } }).uiPort, 5001);
  assert.throws(() => parseTicketSettings({ clones, tickets: { port: 5001, uiPort: 5001 } }), /tickets\.uiPort` in the host file must differ from tickets\.port, which is 5001 too/);
});

test("a machine can add notes to every brief and refuse commands of its own", () => {
  const deny = [{ pattern: String.raw`\bnpm\s+run\s+dev\b(?!:atomic)`, reason: "a fixed port collides with other workers" }];
  const settings = parseTicketSettings({ clones, tickets: { brief: "/work/.agent-org/worker-notes.md", deny } }, { home: "/home/me" });
  assert.equal(settings.brief, "/work/.agent-org/worker-notes.md");
  assert.deepEqual(settings.deny, deny);
});

test("a machine can say how its pull requests are reviewed, in notes added to every review run's brief", () => {
  assert.equal(parseTicketSettings({ clones, tickets: { review: "/work/.agent-org/review-notes.md" } }, { home: "/home/me" }).review, "/work/.agent-org/review-notes.md");
});

test("a machine names the plugins its workers run with, each as name@marketplace", () => {
  assert.deepEqual(parseTicketSettings({ clones, tickets: { plugins: ["nbl-ui@applied-ai"] } }, { home: "/home/me" }).plugins, ["nbl-ui@applied-ai"]);
  assert.deepEqual(parseTicketSettings({ clones }, { home: "/home/me" }).plugins, [], "none by default");
});

test("a machine names where it serves a run's terminal, as a web address naming the run's workspace or pane", () => {
  const terminal = "http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal";
  assert.equal(parseTicketSettings({ clones, tickets: { terminal } }, { home: "/home/me" }).terminal, terminal);
  assert.equal(parseTicketSettings({ clones }, { home: "/home/me" }).terminal, null, "none by default, so the board shows no link");
});

test("a machine names how the board recognises a ticket's plan among the files uploaded to it, as a regular expression", () => {
  assert.equal(parseTicketSettings({ clones, tickets: { plan: String.raw`-plan-[^/]*\.md$` } }, { home: "/home/me" }).plan, String.raw`-plan-[^/]*\.md$`);
  assert.equal(parseTicketSettings({ clones }, { home: "/home/me" }).plan, null, "none by default, so the board marks no ticket");
});

test("a machine names the connector tools its workers may call, each a pattern anchored at the tool's name", () => {
  const connectors = ["^mcp__claude_ai_Linear__(get|list|search|extract)_"];
  assert.deepEqual(parseTicketSettings({ clones, tickets: { connectors } }, { home: "/home/me" }).connectors, connectors);
  assert.deepEqual(parseTicketSettings({ clones }, { home: "/home/me" }).connectors, [], "none by default, so every connector is refused");
});

test("a machine names how a ticket with no plan is planned first, and where the plan leaves the ticket", () => {
  const plan = String.raw`-plan-[^/]*\.md$`;
  const run = "Run the planning skill with: unattended: plan {key} into {dir}";
  assert.deepEqual(parseTicketSettings({ clones, tickets: { plan, planner: { run, state: "Planned" } } }, { home: "/home/me" }).planner, { run, state: "Planned" });
  assert.deepEqual(parseTicketSettings({ clones, tickets: { plan, planner: { run } } }, { home: "/home/me" }).planner, { run, state: null }, "no state leaves the ticket's alone");
  assert.equal(parseTicketSettings({ clones, tickets: { plan } }, { home: "/home/me" }).planner, null, "none by default, so the board plans nothing");
});

test("a planner that names {keys} plans the tickets queued together in one run, and one that names only {key} plans each alone", () => {
  const plan = String.raw`-plan-[^/]*\.md$`;
  const planner = (run: string) => parseTicketSettings({ clones, tickets: { plan, planner: { run } } }, { home: "/home/me" }).planner;
  assert.equal(hasPlansInBatches(planner("unattended: plan {keys} into {dir}")), true);
  assert.equal(hasPlansInBatches(planner("unattended: plan {key} into {dir}")), false);
  assert.equal(hasPlansInBatches(null), false, "a machine with no planner plans nothing, together or alone");
});

test("a machine names the state a ticket moves to as a worker starts it, and an empty name is refused", () => {
  assert.equal(parseTicketSettings({ clones, tickets: { workingState: "In Progress" } }, { home: "/home/me" }).workingState, "In Progress");
  assert.equal(parseTicketSettings({ clones }, { home: "/home/me" }).workingState, null, "none by default, so no ticket is moved");
  assert.throws(() => parseTicketSettings({ clones, tickets: { workingState: " " } }, { home: "/home/me" }), /tickets\.workingState/);
  assert.equal(parseTicketSettings({ clones, tickets: { workingState: " In Progress " } }, { home: "/home/me" }).workingState, "In Progress", "spaces around the name are dropped");
});

test("HEY-8: a machine names the dependency epic and the tool's repository, neither by default, and another shape is refused by its name", () => {
  const named = parseTicketSettings({ clones, tickets: { dependencyEpic: "ENG-12", toolRepository: "acme/tool.kit" } }, { home: "/home/me" });
  assert.deepEqual([named.dependencyEpic, named.toolRepository], ["ENG-12", "acme/tool.kit"]);
  for (const bad of ["", "ENG 12", 12, null]) assert.throws(() => parseTicketSettings({ clones, tickets: { dependencyEpic: bad } }, { home: "/home/me" }), /tickets\.dependencyEpic/, String(bad));
  for (const bad of ["", "tool", "a/b/c", "acme/ tool", 3, null]) assert.throws(() => parseTicketSettings({ clones, tickets: { toolRepository: bad } }, { home: "/home/me" }), /tickets\.toolRepository/, String(bad));
});

test("a machine names how a person's chosen pull requests are published, on haiku at low effort unless it says otherwise, with connectors of its own", () => {
  const run = "Run the post-pr-to-slack skill on these pull requests, all in one go: {prs}. Then write {dir}/published.json";
  const connectors = ["^mcp__plugin_slack_slack__slack_send_message$"];
  assert.deepEqual(parseTicketSettings({ clones, tickets: { publish: { run, connectors } } }).publish, { run, model: "haiku", effort: "low", connectors });
  assert.deepEqual(parseTicketSettings({ clones, tickets: { publish: { run, model: "sonnet", effort: "medium" } } }).publish, { run, model: "sonnet", effort: "medium", connectors: [] });
  assert.equal(parseTicketSettings({ clones }).publish, null, "a machine that names none publishes nothing");
  for (const [publish, field] of [
    [{ run: "post {prs}" }, "tickets.publish.run"], [{ run: "write {dir}" }, "tickets.publish.run"], ["post", "tickets.publish"],
    [{ run, model: "two words" }, "tickets.publish.model"], [{ run, connectors: ["slack"] }, "tickets.publish.connectors[0]"],
  ] as const) {
    assert.throws(() => parseTicketSettings({ clones, tickets: { publish } }), (error: unknown) => error instanceof TicketSettingsRefusalError && error.field === field, JSON.stringify(publish));
  }
});

test("a machine gives its workers no design tool unless it says so", () => {
  assert.equal(parseTicketSettings({ clones }).designTools, false);
  assert.equal(parseTicketSettings({ clones, tickets: { designTools: true } }).designTools, true);
  assert.equal(parseTicketSettings({ clones, tickets: { designTools: false } }).designTools, false);
});

test("A11-428: a machine files fix tickets for checks red on main unless tickets.fixRedMain is false, and refuses any other value by name", () => {
  assert.equal(parseTicketSettings({ clones }).fixRedMain, true);
  assert.equal(parseTicketSettings({ clones, tickets: { fixRedMain: false } }).fixRedMain, false);
  assert.throws(() => parseTicketSettings({ clones, tickets: { fixRedMain: "no" } }), (error: unknown) => error instanceof TicketSettingsRefusalError && error.field === "tickets.fixRedMain");
});

test("A11-443: the readiness score is off unless tickets.readiness is true, and any other value is refused by name", () => {
  assert.equal(parseTicketSettings({ clones }).readiness, false);
  assert.equal(parseTicketSettings({ clones, tickets: { readiness: true } }).readiness, true);
  assert.throws(() => parseTicketSettings({ clones, tickets: { readiness: "yes" } }), (error: unknown) => error instanceof TicketSettingsRefusalError && error.field === "tickets.readiness");
});

test("A11-432: the daily retro and its lessons are on unless tickets.lessons is false (on by default since step 3's eval), and any other value is refused by name", () => {
  assert.equal(parseTicketSettings({ clones }).lessons, true);
  assert.equal(parseTicketSettings({ clones, tickets: { lessons: false } }).lessons, false);
  assert.equal(parseTicketSettings({ clones, tickets: { lessons: true } }).lessons, true);
  assert.throws(() => parseTicketSettings({ clones, tickets: { lessons: "yes" } }), (error: unknown) => error instanceof TicketSettingsRefusalError && error.field === "tickets.lessons");
});

test("a machine can capture the board for its workers only where both Chromium builds start, which onboard says by writing tickets.capture", () => {
  assert.equal(parseTicketSettings({ clones }).capture, false, "absent is false, so a worker is not told to capture");
  assert.equal(parseTicketSettings({ clones, tickets: { capture: true } }).capture, true);
  assert.equal(parseTicketSettings({ clones, tickets: { capture: false } }).capture, false);
});

test("a machine opens its pull requests as drafts unless it says otherwise, and starts no reviewer unless it names one", () => {
  assert.equal(parseTicketSettings({ clones, tickets: { drafts: false } }).drafts, false);
  assert.equal(parseTicketSettings({ clones, tickets: { drafts: true } }).drafts, true);
  assert.equal(parseTicketSettings({ clones }).drafts, true);
  assert.equal(parseTicketSettings({ clones, tickets: { reviewer: "atomic" } }).reviewer, "atomic");
  assert.equal(parseTicketSettings({ clones }).reviewer, null);
});

test("A11-86: the pre-PR review skill is named by its name or plugin:name, is null when absent, and any other shape is refused by name", () => {
  assert.equal(parseTicketSettings({ clones }).prReview, null, "absent is no pre-PR review");
  assert.equal(parseTicketSettings({ clones, tickets: { prReview: "a11ign:clean-code-review" } }).prReview, "a11ign:clean-code-review");
  assert.equal(parseTicketSettings({ clones, tickets: { prReview: "clean-code-review" } }).prReview, "clean-code-review");
  const field = (prReview: unknown) => {
    try {
      parseTicketSettings({ clones, tickets: { prReview } }, { home: "/home/me" });
      return "accepted";
    } catch (error) {
      assert.ok(error instanceof TicketSettingsRefusalError);
      return error.field;
    }
  };
  for (const refused of ["", 3, "a b", "a:b:c", ":review", "a11ign:"]) assert.equal(field(refused), "tickets.prReview", JSON.stringify(refused));
});

test("A11-69: the Pick view lists the key's own tickets unless tickets.pick names a team, by its key, or a project, by its name", () => {
  assert.equal(parseTicketSettings({ clones }).pick, "assigned", "absent is the key's own tickets, as before the setting");
  assert.equal(parseTicketSettings({ clones, tickets: { pick: "assigned" } }).pick, "assigned");
  assert.deepEqual(parseTicketSettings({ clones, tickets: { pick: { team: "a11" } } }).pick, { team: "A11" }, "a team key is upper-cased, as Linear stores it");
  assert.deepEqual(parseTicketSettings({ clones, tickets: { pick: { project: " Witness GA " } } }).pick, { project: "Witness GA" });
});

test("A11-556: a machine names how long a queued run waits on overlap before it holds a reservation, 30 minutes by default", () => {
  assert.equal(parseTicketSettings({ clones }, { home: "/home/me" }).overlapReserveMinutes, 30);
  assert.equal(parseTicketSettings({ clones, tickets: { overlapReserveMinutes: 5 } }, { home: "/home/me" }).overlapReserveMinutes, 5);
  assert.throws(() => parseTicketSettings({ clones, tickets: { overlapReserveMinutes: 0 } }), /`tickets\.overlapReserveMinutes` in the host file must be a whole number of 1 or more, not 0/);
});

test("A11-80: a machine names how long a working run may sit idle before the board marks it stalled, 30 minutes by default", () => {
  assert.equal(parseTicketSettings({ clones }, { home: "/home/me" }).stallMinutes, 30);
  assert.equal(parseTicketSettings({ clones, tickets: { stallMinutes: 90 } }, { home: "/home/me" }).stallMinutes, 90);
  assert.throws(() => parseTicketSettings({ clones, tickets: { stallMinutes: 0 } }), /`tickets\.stallMinutes` in the host file must be a whole number of 1 or more, not 0/);
});

test("HEY-187: tickets.fleetCommand is the job service's client as a list: the bare fleet by default, a non-empty list of non-empty strings otherwise, refused by name", () => {
  assert.deepEqual(parseTicketSettings({ clones }, { home: "/home/me" }).fleetCommand, ["fleet"]);
  const command = ["pnpm", "--silent", "--dir", "/root/control", "run", "fleet", "--"];
  assert.deepEqual(parseTicketSettings({ clones, tickets: { fleetCommand: command } }, { home: "/home/me" }).fleetCommand, command);
  for (const fleetCommand of [[], "fleet", [""], ["pnpm", " "], ["pnpm", 3], null, {}]) {
    assert.throws(() => parseTicketSettings({ clones, tickets: { fleetCommand } }, { home: "/home/me" }), /`tickets\.fleetCommand` in the host file must be a non-empty list of non-empty strings/, JSON.stringify(fleetCommand));
  }
});

test("A11-552: tickets.stallTimeoutHours defaults to 3 hours for a run and for a pull request, and each kind is set on its own", () => {
  assert.deepEqual(parseTicketSettings({ clones }, { home: "/home/me" }).stallTimeoutHours, { run: 3, pull: 3 });
  assert.deepEqual(parseTicketSettings({ clones, tickets: { stallTimeoutHours: { run: 6 } } }, { home: "/home/me" }).stallTimeoutHours, { run: 6, pull: 3 });
  assert.deepEqual(parseTicketSettings({ clones, tickets: { stallTimeoutHours: { run: 1.5, pull: 12 } } }, { home: "/home/me" }).stallTimeoutHours, { run: 1.5, pull: 12 }, "a fraction of an hour is a number of hours");
});

test("A11-554: tickets.filing defaults to 6 hours and 10 tickets a day, and each is set on its own", () => {
  assert.deepEqual(parseTicketSettings({ clones }, { home: "/home/me" }).filing, { afterHours: 6, dailyCap: 10 });
  assert.deepEqual(parseTicketSettings({ clones, tickets: { filing: { afterHours: 1.5 } } }, { home: "/home/me" }).filing, { afterHours: 1.5, dailyCap: 10 }, "a fraction of an hour is a number of hours");
  assert.deepEqual(parseTicketSettings({ clones, tickets: { filing: { dailyCap: 0 } } }, { home: "/home/me" }).filing, { afterHours: 6, dailyCap: 0 }, "0 is the cap that files nothing");
});

test("A11-559: tickets.idleFill defaults to on and 10 runs a day, and each is set on its own", () => {
  assert.deepEqual(parseTicketSettings({ clones }, { home: "/home/me" }).idleFill, { enabled: true, perDay: 10 });
  assert.deepEqual(parseTicketSettings({ clones, tickets: { idleFill: { enabled: false } } }, { home: "/home/me" }).idleFill, { enabled: false, perDay: 10 }, "one setting turns it off");
  assert.deepEqual(parseTicketSettings({ clones, tickets: { idleFill: { perDay: 3 } } }, { home: "/home/me" }).idleFill, { enabled: true, perDay: 3 });
});

test("A11-555: tickets.operator defaults to on, 24 runs a day, 8 actions a run, haiku and 50 cents, and each is set on its own", () => {
  assert.deepEqual(parseTicketSettings({ clones }, { home: "/home/me" }).operator, { enabled: true, runsPerDay: 24, actionsPerRun: 8, model: "haiku", maxBudgetUsd: 0.5 });
  assert.deepEqual(parseTicketSettings({ clones, tickets: { operator: { enabled: false } } }, { home: "/home/me" }).operator, { enabled: false, runsPerDay: 24, actionsPerRun: 8, model: "haiku", maxBudgetUsd: 0.5 });
  assert.deepEqual(parseTicketSettings({ clones, tickets: { operator: { runsPerDay: 0, actionsPerRun: 3, model: "sonnet", maxBudgetUsd: 1.25 } } }, { home: "/home/me" }).operator,
    { enabled: true, runsPerDay: 0, actionsPerRun: 3, model: "sonnet", maxBudgetUsd: 1.25 }, "0 runs a day is the cap that runs none");
});

test("A11-90: a machine names how many hours auto-update may wait on a live run, 2 by default, and a whole number of 1 or more is accepted", () => {
  assert.equal(parseTicketSettings({ clones }).updateMaxDeferHours, 2);
  assert.equal(parseTicketSettings({ clones, tickets: { updateMaxDeferHours: 1 } }).updateMaxDeferHours, 1);
  assert.equal(parseTicketSettings({ clones, tickets: { updateMaxDeferHours: 24 } }).updateMaxDeferHours, 24);
  for (const updateMaxDeferHours of [0, 1.5, "2", null]) {
    assert.throws(() => parseTicketSettings({ clones, tickets: { updateMaxDeferHours } }), /`tickets\.updateMaxDeferHours` in the host file must be a whole number of 1 or more/, JSON.stringify(updateMaxDeferHours));
  }
});

test("tickets.reviewComments names the comments that say a review was done: none by default, each a login and a text, trimmed, and any other shape refused by name and place", () => {
  assert.deepEqual(parseTicketSettings({ clones }).reviewComments, []);
  assert.deepEqual(parseTicketSettings({ clones, tickets: { reviewComments: [] } }).reviewComments, []);
  assert.deepEqual(parseTicketSettings({ clones, tickets: { reviewComments: [{ author: " ci-bot ", startsWith: " Review finished" }] } }).reviewComments, [{ author: "ci-bot", startsWith: "Review finished" }]);
  const refused: readonly [unknown, RegExp][] = [
    [{ author: "ci-bot", startsWith: "Review finished" }, /`tickets\.reviewComments` in the host file must be a list of/],
    ["ci-bot", /`tickets\.reviewComments` in the host file must be a list of/],
    [["ci-bot"], /`tickets\.reviewComments\[0\]` in the host file must be \{/],
    [[{ startsWith: "Review finished" }], /`tickets\.reviewComments\[0\]\.author` in the host file must be the login/],
    [[{ author: "ci-bot", startsWith: "Review finished" }, { author: "ci-bot", startsWith: "  " }], /`tickets\.reviewComments\[1\]\.startsWith` in the host file must be the text/],
    [[{ author: "", startsWith: "Review finished" }], /`tickets\.reviewComments\[0\]\.author`/],
  ];
  for (const [reviewComments, message] of refused) assert.throws(() => parseTicketSettings({ clones, tickets: { reviewComments } }), message, JSON.stringify(reviewComments));
});

test("tickets.serve is absent by default, and \"tailscale\" names the exposure that serves the page and the terminal on the tailnet, with the ports it was given", () => {
  const exposure = (tickets?: Record<string, unknown>) => parseTicketSettings({ clones, ...(tickets !== undefined && { tickets }) }).providers.blocks.exposure;
  assert.deepEqual([exposure().provider, exposure().enabled], ["local", true]);
  assert.deepEqual([exposure({ serve: "tailscale" }).provider, exposure({ serve: "tailscale" }).settings.tailnetPorts.value], ["tailscale", undefined], "the plugin applies its own default ports");
  assert.deepEqual(exposure({ serve: "tailscale", servePorts: { terminal: 8444 } }).settings.tailnetPorts, { value: { terminal: 8444 }, at: "tickets.servePorts" });
});

test("a machine names how a new ticket is written from a person's request: the writer's instruction, on opus at high effort unless it says otherwise", () => {
  const run = "Run the a11ign:create-ticket skill for this request: {request}. Write each draft under {dir}/drafts.";
  assert.deepEqual(parseTicketSettings({ clones, tickets: { writer: { run } } }).writer, { run, model: "opus", effort: "high" });
  assert.deepEqual(parseTicketSettings({ clones, tickets: { writer: { run, model: "sonnet", effort: "low" } } }).writer, { run, model: "sonnet", effort: "low" });
  assert.equal(parseTicketSettings({ clones }).writer, null, "absent, the board offers no New ticket");
  for (const [writer, field] of [
    [{ run: "write {dir}" }, "tickets.writer"], [{ run: "write {request}" }, "tickets.writer"], [{ run: "write nothing" }, "tickets.writer"],
    ["write {request} into {dir}", "tickets.writer"], [{ run: 7 }, "tickets.writer"],
    [{ run, model: "two words" }, "tickets.writer.model"], [{ run, effort: "" }, "tickets.writer.effort"],
  ] as const) {
    assert.throws(() => parseTicketSettings({ clones, tickets: { writer } }), (error: unknown) => error instanceof TicketSettingsRefusalError && error.field === field, JSON.stringify(writer));
  }
});

test("A11-124: the writer's instruction may name the board's mode with {mode}, which is optional, and the shipped example and its fixtures name no mode", () => {
  const withMode = "Run the a11ign:create-ticket skill, {mode}, for this request: {request}. Write each draft under {dir}/drafts.";
  assert.deepEqual(parseTicketSettings({ clones, tickets: { writer: { run: withMode } } }).writer?.run, withMode, "{mode} is accepted, and not required");
  const writerRun = SCHEMA.find((entry) => entry.key === "tickets.writer.run")?.explanation ?? "";
  const example = /Run the a11ign:create-ticket skill[^"`]*\{dir\}\./.exec(writerRun)?.[0];
  assert.ok(example, "POSITIVE CONTROL: the schema's example is found");
  assert.doesNotMatch(example, /\b(quick|grill)\b/i, "the example names no mode: the board passes it");
  for (const file of ["../../install/doctor/rows/ticket-writer-row.test.ts", "../../install/doctor/repairs.test.ts", "../worker-files/worker-files.test.ts", "../server.test.ts", "../pool/pool.test.ts", "../board-server/serve-ticket-only-host.test.support.ts"]) {
    const text = readFileSync(new URL(file, import.meta.url), "utf8");
    for (const [, run] of text.matchAll(/run: "(Run the a11ign:create-ticket[^"]*)"/g)) assert.doesNotMatch(run, /\b(quick|grill)\b/i, `${file} names no mode`);
  }
});

test("A11-84: the host's bin directory is read from `binDir`, and a host that names none gets the directory the installer uses", () => {
  assert.equal(parseTicketSettings({ clones: { a: "/r/a" }, binDir: "/opt/bin" }).binDir, "/opt/bin");
  assert.equal(parseTicketSettings({ clones: { a: "/r/a" } }, { home: "/home/me" }).binDir, join("/home/me", ".local", "bin"));
  assert.throws(() => parseTicketSettings({ clones: { a: "/r/a" }, binDir: "relative/bin" }), /binDir/);
});

test("tickets.preflight: absent is none, and each command carries its name, its shell command and a time limit that defaults to two minutes", () => {
  const clones = { "nbl-ui-netbox": "/r/netbox" };
  assert.deepEqual(parseTicketSettings({ clones }, { home: "/home/me" }).preflight, []);
  const parsed = parseTicketSettings({ clones, tickets: { preflight: [{ name: "login", run: "check-login" }, { name: "disk", run: "df -h /", timeoutSeconds: 15 }] } }, { home: "/home/me" }).preflight;
  assert.deepEqual(parsed, [{ name: "login", run: "check-login", timeoutSeconds: 120 }, { name: "disk", run: "df -h /", timeoutSeconds: 15 }]);
});

test("HEY-637: a machine that says nothing of tickets.evalLive starts no live eval run", () => {
  assert.equal(parseTicketSettings({ clones }, { home: "/home/me" }).evalLive, false);
  assert.equal(parseTicketSettings({ clones, tickets: { evalLive: true } }, { home: "/home/me" }).evalLive, true);
  assert.throws(() => parseTicketSettings({ clones, tickets: { evalLive: "yes" } }, { home: "/home/me" }), /`tickets\.evalLive` in the host file must be true or false/);
});

test("A11-431: a machine names the tokens one worker eval run may spend, 300 million by default, and a cap that is not a whole number of 1 or more is refused by name", () => {
  assert.equal(parseTicketSettings({ clones }, { home: "/home/me" }).evalTokenCap, 300_000_000);
  assert.equal(parseTicketSettings({ clones, tickets: { evalTokenCap: 5_000_000 } }, { home: "/home/me" }).evalTokenCap, 5_000_000);
  for (const evalTokenCap of [0, -1, 2.5, "300000000", null]) {
    assert.throws(() => parseTicketSettings({ clones, tickets: { evalTokenCap } }), /`tickets\.evalTokenCap` in the host file must be a whole number of 1 or more/, String(evalTokenCap));
  }
});

test("A11-435: a machine names how many past runs of a kind the queue footer needs before it suggests a model and effort, 20 by default", () => {
  assert.equal(parseTicketSettings({ clones }, { home: "/home/me" }).suggestMinSample, 20);
  assert.equal(parseTicketSettings({ clones, tickets: { suggestMinSample: 31 } }, { home: "/home/me" }).suggestMinSample, 31);
  for (const suggestMinSample of [0, 2.5, "20"]) {
    assert.throws(() => parseTicketSettings({ clones, tickets: { suggestMinSample } }), /`tickets\.suggestMinSample` in the host file must be a whole number of 1 or more/);
  }
});

test("HEY-122: tickets.ciHoldPublic is true or false, off by default", () => {
  assert.equal(parseTicketSettings({ clones }).ciHoldPublic, false);
  assert.equal(parseTicketSettings({ clones, tickets: { ciHoldPublic: true } }).ciHoldPublic, true);
  for (const refused of [1, "true", null]) assert.throws(() => parseTicketSettings({ clones, tickets: { ciHoldPublic: refused } }), /tickets\.ciHoldPublic.*must be true or false/, String(refused));
});

test("tickets.cloneOrganisation is true or false, off by default", () => {
  assert.equal(parseTicketSettings({ clones }).cloneOrganisation ?? false, false);
  assert.equal(parseTicketSettings({ clones, tickets: { cloneOrganisation: true } }).cloneOrganisation, true);
  for (const refused of [1, "true", null]) assert.throws(() => parseTicketSettings({ clones, tickets: { cloneOrganisation: refused } }), /tickets\.cloneOrganisation.*must be true or false/, String(refused));
});

test("HEY-609: tickets.filing reads the gather rules and staleDays, and neither is set when the host names none", () => {
  const gather = [{ name: "saved page", repository: "acme/shop", title: "page" }, { name: "other", repository: "r", description: "d" }];
  assert.deepEqual(parseTicketSettings({ clones, tickets: { filing: { gather, staleDays: 0.5 } } }, { home: "/home/me" }).filing, { afterHours: 6, dailyCap: 10, gather, staleDays: 0.5 });
  assert.deepEqual(Object.keys(parseTicketSettings({ clones }, { home: "/home/me" }).filing), ["afterHours", "dailyCap"]);
});

const competitive = (tickets: Record<string, unknown>) => parseTicketSettings({ clones, tickets }, { home: "/home/me" }).competitive;

test("HEY-641: tickets.competitive is off when absent, and its keys default", () => {
  assert.equal(competitive({}), undefined);
  assert.deepEqual(competitive({ competitive: {} }), { enabled: false, builders: 2, reviewers: 2, maxReviewRounds: 2, maxUsd: null, maxMinutes: 120, models: null });
  assert.deepEqual(competitive({ competitive: { enabled: true, builders: 2, reviewers: 3, maxReviewRounds: 1, maxUsd: 12.5, maxMinutes: 45, models: ["opus", "claude-sonnet-5-6"] } }),
    { enabled: true, builders: 2, reviewers: 3, maxReviewRounds: 1, maxUsd: 12.5, maxMinutes: 45, models: ["opus", "claude-sonnet-5-6"] });
});

test("HEY-641: tickets.competitive refuses enabled without maxUsd, another number of builders and any key or value it does not know", () => {
  const refused = (competitive: unknown) => {
    try {
      parseTicketSettings({ clones, tickets: { competitive } }, { home: "/home/me" });
      return "accepted";
    } catch (error) {
      assert.ok(error instanceof TicketSettingsRefusalError, String(error));
      return error.field;
    }
  };
  const cases: readonly (readonly [unknown, string])[] = [
    [true, ""], [{ enabled: true }, ".maxUsd"], [{ enabled: "yes" }, ".enabled"], [{ builders: 3 }, ".builders"], [{ builders: 1 }, ".builders"],
    [{ reviewers: 0 }, ".reviewers"], [{ reviewers: 4 }, ".reviewers"], [{ reviewers: 1.5 }, ".reviewers"], [{ maxReviewRounds: 4 }, ".maxReviewRounds"],
    [{ maxUsd: 0 }, ".maxUsd"], [{ maxUsd: "5" }, ".maxUsd"], [{ maxMinutes: 0 }, ".maxMinutes"], [{ models: ["opus"] }, ".models"],
    [{ models: ["opus", "gpt-5"] }, ".models"], [{ models: "opus" }, ".models"], [{ blindReview: true }, ".blindReview"],
  ];
  for (const [value, key] of cases) assert.equal(refused(value), `tickets.competitive${key}`, JSON.stringify(value));
  assert.equal(refused({ _why: "a note", reviewers: 1 }), "accepted");
  assert.throws(() => competitive({ competitive: { builders: 3 } }), /not 3/, "the refusal says the value it was given");
});

const lineLimits = (tickets: Record<string, unknown>) => {
  const { githubLineMinutes, openPullLimits } = parseTicketSettings({ clones, tickets }, { home: "/home/me" });
  return { githubLineMinutes, openPullLimits };
};

test("HEY-690: the line's threshold is 15 by default and no repository is limited; a limit's repository is kept lower-cased", () => {
  assert.deepEqual(lineLimits({}), { githubLineMinutes: 15, openPullLimits: undefined });
  assert.deepEqual(lineLimits({ githubLineMinutes: 0, openPullLimits: { "A11ign/Announcement-Emulator": 6 } }), { githubLineMinutes: 0, openPullLimits: { "a11ign/announcement-emulator": 6 } });
});

test("HEY-690: a wrong threshold or limit is refused by name", () => {
  const cases: readonly (readonly [string, unknown])[] = [["githubLineMinutes", -1], ["githubLineMinutes", 1.5], ["githubLineMinutes", "15"],
    ["openPullLimits", 6], ["openPullLimits", { one: 6 }], ["openPullLimits", { "a/b": 0 }], ["openPullLimits", { "a/b": 1.5 }], ["openPullLimits", { "a/b": "6" }]];
  for (const [key, value] of cases) {
    assert.throws(() => lineLimits({ [key]: value }), (error: unknown) => error instanceof TicketSettingsRefusalError && error.field === `tickets.${key}`, JSON.stringify(value));
  }
});

const improvements = (tickets: Record<string, unknown>) => parseTicketSettings({ clones, tickets }, { home: "/home/me" }).improvements;

test("HEY-642: tickets.improvements is off when absent, and its keys default to off", () => {
  assert.equal(improvements({}), undefined);
  assert.deepEqual(improvements({ improvements: {} }), { enabled: false, draftPulls: false, perWeek: 1, maxUsd: null });
  assert.deepEqual(improvements({ improvements: { enabled: true, draftPulls: true, perWeek: 3, maxUsd: 7.5, _why: "a note" } }), { enabled: true, draftPulls: true, perWeek: 3, maxUsd: 7.5 });
});

test("HEY-642: the defaults the schema states for tickets.improvements are the ones it is read with", () => {
  const stated = IMPROVEMENT_ROWS.filter(({ absent }) => absent === "default").map(({ key, default: value }) => [key.split(".").at(-1), JSON.parse(value as string) as unknown]);
  const { maxUsd, ...defaults } = improvements({ improvements: {} }) as ImprovementSettings;
  assert.equal(maxUsd, null);
  assert.deepEqual(Object.fromEntries(stated), defaults);
});

test("HEY-642: tickets.improvements refuses by name enabled without maxUsd, draftPulls without enabled, and a wrong key or type", () => {
  const cases: readonly (readonly [unknown, string])[] = [
    [true, ""], [[], ""], [{ enabled: true }, ".maxUsd"], [{ draftPulls: true, maxUsd: 5 }, ".draftPulls"], [{ enabled: "yes" }, ".enabled"], [{ draftPulls: 1 }, ".draftPulls"],
    [{ perWeek: 0 }, ".perWeek"], [{ perWeek: 1.5 }, ".perWeek"], [{ maxUsd: 0 }, ".maxUsd"], [{ maxUsd: "5" }, ".maxUsd"], [{ perweek: 2 }, ".perweek"],
  ];
  for (const [value, key] of cases) {
    assert.throws(() => improvements({ improvements: value }), (error: unknown) => error instanceof TicketSettingsRefusalError && error.field === `tickets.improvements${key}`, JSON.stringify(value));
  }
});
