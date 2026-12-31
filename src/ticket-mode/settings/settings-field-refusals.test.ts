/**
 * The host file's refusals, each named by the field it is refused at: a value of the wrong kind or shape, and a combination that cannot hold.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { clones, PUBLISH_RUN } from "../settings-view/settings-fixture.ts";
import { parseTicketSettings } from "./settings-parse.ts";
import { TicketSettingsRefusalError } from "./settings-refusal.ts";

/** The field a host file's `tickets` block refuses when `key` holds `value`, or null when it is accepted. */
const refusedAtKey = (key: string, value: unknown): string | null => {
  try {
    parseTicketSettings({ clones, tickets: { [key]: value } }, { home: "/home/me" });
    return null;
  } catch (error) {
    return error instanceof TicketSettingsRefusalError ? error.field : String(error);
  }
};

test("a planner is refused without the ticket and folder it is given, without a plan pattern, and with an empty state", () => {
  const plan = String.raw`-plan-[^/]*\.md$`;
  const refused = (tickets: Record<string, unknown>) => {
    try {
      parseTicketSettings({ clones, tickets }, { home: "/home/me" });
      return "accepted";
    } catch (error) {
      assert.ok(error instanceof TicketSettingsRefusalError);
      return `${error.field}: ${error.message}`;
    }
  };
  assert.match(refused({ plan, planner: { run: "plan {key}" } }), /^tickets\.planner: .*naming \{key\} or \{keys\}, and \{dir\}/);
  assert.match(refused({ plan, planner: { run: "plan {keys}" } }), /^tickets\.planner: /, "a batch planner needs the folder too");
  assert.match(refused({ plan, planner: { run: "plan into {dir}" } }), /^tickets\.planner: /, "and a planner names what it plans");
  assert.match(refused({ plan, planner: "plan {key} into {dir}" }), /^tickets\.planner: /);
  assert.match(refused({ planner: { run: "plan {key} into {dir}" } }), /^tickets\.planner: .*needs tickets\.plan/);
  assert.match(refused({ plan, planner: { run: "plan {key} into {dir}", state: "" } }), /^tickets\.planner\.state: /);
});

test("a capture value that is not true or false is refused by name", () => {
  for (const capture of ["true", 1]) {
    assert.throws(() => parseTicketSettings({ clones, tickets: { capture } }, { home: "/home/me" }), (error: unknown) => error instanceof TicketSettingsRefusalError && error.field === "tickets.capture", String(capture));
  }
});

test("a drafts or reviewer value of the wrong shape is refused by its name", () => {
  const field = (tickets: Record<string, unknown>) => {
    try {
      parseTicketSettings({ clones, tickets }, { home: "/home/me" });
      return "accepted";
    } catch (error) {
      assert.ok(error instanceof TicketSettingsRefusalError);
      return error.field;
    }
  };
  assert.equal(field({ designTools: "true" }), "tickets.designTools");
  assert.equal(field({ designTools: 1 }), "tickets.designTools");
  assert.equal(field({ drafts: "false" }), "tickets.drafts");
  assert.equal(field({ drafts: 0 }), "tickets.drafts");
  assert.equal(field({ reviewer: "codex" }), "tickets.reviewer");
  assert.equal(field({ reviewer: true }), "tickets.reviewer");
});

test("a bad field is refused by its name", () => {
  const field = (host: unknown) => {
    try {
      parseTicketSettings(host, { home: "/home/me" });
      return "accepted";
    } catch (error) {
      assert.ok(error instanceof TicketSettingsRefusalError);
      return error.field;
    }
  };
  assert.equal(field({}), "clones", "no repositories to offer");
  assert.equal(field({ clones: {} }), "clones");
  assert.equal(field({ clones: { netbox: "relative/path" } }), "clones.netbox");
  assert.equal(field({ clones, tickets: { max: 0 } }), "tickets.max");
  assert.equal(field({ clones, tickets: { max: 2.5 } }), "tickets.max");
  for (const stallMinutes of [0, -5, 1.5, "30", null]) assert.equal(field({ clones, tickets: { stallMinutes } }), "tickets.stallMinutes", JSON.stringify(stallMinutes));
  for (const overlapReserveMinutes of [0, -5, 1.5, "30", null]) assert.equal(field({ clones, tickets: { overlapReserveMinutes } }), "tickets.overlapReserveMinutes", JSON.stringify(overlapReserveMinutes));
  assert.equal(field({ clones, tickets: { herdrSession: "has space" } }), "tickets.herdrSession");
  assert.equal(field({ clones, tickets: { instance: "has space" } }), "tickets.instance");
  assert.equal(field({ clones, tickets: { instance: "x".repeat(41) } }), "tickets.instance", "a name longer than 40 characters");
  assert.equal(field({ clones, tickets: { instance: 7 } }), "tickets.instance");
  const refusals: [Record<string, unknown>, string, string?][] = [
    [{ brief: "notes.md" }, "tickets.brief", "a relative path"],
    [{ review: "review.md" }, "tickets.review", "a relative path"],
    [{ plugins: ["nbl-ui"] }, "tickets.plugins", "a plugin with no marketplace"],
    [{ plugins: "nbl-ui@applied-ai" }, "tickets.plugins", "one plugin, not a list"],
    [{ deny: { pattern: "x", reason: "y" } }, "tickets.deny", "one rule, not a list"],
    [{ deny: [{ pattern: "x" }] }, "tickets.deny[0]", "a rule with no reason"],
    [{ deny: [{ pattern: "x", reason: "y" }, { pattern: "(", reason: "y" }] }, "tickets.deny[1].pattern", "not a regular expression"],
    [{ linearKey: { path: "rel" } }, "tickets.linearKey.path", "a relative key file: refused at save, as before the key moved into its plugin"],
    [{ providers: { tracker: { provider: "linear", key: { path: "rel" } } } }, "tickets.providers.tracker.key.path", "the same, in the tracker's block"],
    [{ terminal: "127.0.0.1:7318/?pane={pane}" }, "tickets.terminal", "not a web address"],
    [{ terminal: "http://127.0.0.1:7318/" }, "tickets.terminal", "names no run, so every link is the same"],
    [{ terminal: ["http://x/{pane}"] }, "tickets.terminal", "not a string"],
    [{ connectors: "^mcp__x" }, "tickets.connectors", "one pattern, not a list"],
  ];
  for (const [tickets, expected, reason] of refusals) assert.equal(field({ clones, tickets }), expected, reason);
  assert.equal(field({ clones, tickets: { connectors: ["Linear"] } }), "tickets.connectors[0]", "not anchored at the tool's name");
  assert.equal(field({ clones, tickets: { connectors: ["^mcp__x", "^mcp__("] } }), "tickets.connectors[1]", "not a regular expression");
  assert.equal(field({ clones, tickets: { plan: "-plan-(" } }), "tickets.plan", "not a regular expression");
  assert.equal(field({ clones, tickets: { plan: "" } }), "tickets.plan", "empty, which every name matches");
  assert.equal(field({ clones, tickets: { plan: ["-plan-"] } }), "tickets.plan", "not a string");
  assert.equal(field({ clones, tickets: [] }), "tickets");
  assert.equal(field({ clones }), "accepted", "POSITIVE CONTROL: a valid file is not refused");
});

test("A11-69: a tickets.pick of any other shape is refused by its name", () => {
  for (const pick of ["all", "", 3, null, [], {}, { team: "" }, { team: "A-11" }, { project: "  " }, { team: "A11", project: "Witness" }, { team: "A11", extra: true }, { assigned: true }]) {
    assert.throws(() => parseTicketSettings({ clones, tickets: { pick } }),
      (error: unknown) => error instanceof TicketSettingsRefusalError && error.field === "tickets.pick" && /must be "assigned", \{ "team"/.test(error.message), JSON.stringify(pick));
  }
});

test("A11-552: tickets.stallTimeoutHours refuses 0, a negative number, a value that is not a number, and a shape that is no { run, pull }, each by its name", () => {
  for (const bad of [0, -1, "3", null, NaN, Infinity, true]) {
    assert.equal(refusedAtKey("stallTimeoutHours", { run: bad }), "tickets.stallTimeoutHours.run", `run: ${String(bad)}`);
    assert.equal(refusedAtKey("stallTimeoutHours", { pull: bad }), "tickets.stallTimeoutHours.pull", `pull: ${String(bad)}`);
  }
  for (const shape of [3, "3", null, [], { runs: 3 }, { run: 3, other: 1 }]) assert.equal(refusedAtKey("stallTimeoutHours", shape), "tickets.stallTimeoutHours", JSON.stringify(shape));
});

test("A11-554: tickets.filing refuses 0 hours, a cap that is no whole number of 0 or more, and a shape that is no { afterHours, dailyCap }, each by its name", () => {
  for (const bad of [0, -1, "6", null, NaN, Infinity, true]) assert.equal(refusedAtKey("filing", { afterHours: bad }), "tickets.filing.afterHours", `afterHours: ${String(bad)}`);
  for (const bad of [-1, 1.5, "10", null, NaN, true]) assert.equal(refusedAtKey("filing", { dailyCap: bad }), "tickets.filing.dailyCap", `dailyCap: ${String(bad)}`);
  for (const shape of [6, "6", null, [], { hours: 6 }, { afterHours: 6, other: 1 }]) assert.equal(refusedAtKey("filing", shape), "tickets.filing", JSON.stringify(shape));
});

test("A11-559: tickets.idleFill refuses a perDay of 0 or 1.5, an enabled of \"yes\", and a shape that is no { enabled, perDay }, each by its name", () => {
  for (const bad of [0, -1, 1.5, "10", null, NaN, true]) assert.equal(refusedAtKey("idleFill", { perDay: bad }), "tickets.idleFill.perDay", `perDay: ${String(bad)}`);
  for (const bad of ["yes", 1, null, "true"]) assert.equal(refusedAtKey("idleFill", { enabled: bad }), "tickets.idleFill.enabled", `enabled: ${String(bad)}`);
  for (const shape of [10, "on", null, [], { cap: 10 }, { perDay: 10, other: 1 }]) assert.equal(refusedAtKey("idleFill", shape), "tickets.idleFill", JSON.stringify(shape));
});

test("A11-555: tickets.operator refuses a value of the wrong kind, and a shape that is no operator object, each by its name", () => {
  for (const bad of ["yes", 1, null]) assert.equal(refusedAtKey("operator", { enabled: bad }), "tickets.operator.enabled", `enabled: ${JSON.stringify(bad)}`);
  for (const bad of [-1, 1.5, "24", null, NaN]) assert.equal(refusedAtKey("operator", { runsPerDay: bad }), "tickets.operator.runsPerDay", `runsPerDay: ${String(bad)}`);
  for (const bad of [0, -1, 2.5, "8", null]) assert.equal(refusedAtKey("operator", { actionsPerRun: bad }), "tickets.operator.actionsPerRun", `actionsPerRun: ${String(bad)}`);
  for (const bad of ["", "two words", "--help", 5, null]) assert.equal(refusedAtKey("operator", { model: bad }), "tickets.operator.model", `model: ${JSON.stringify(bad)}`);
  for (const bad of [0, -0.5, "0.5", null, NaN]) assert.equal(refusedAtKey("operator", { maxBudgetUsd: bad }), "tickets.operator.maxBudgetUsd", `maxBudgetUsd: ${String(bad)}`);
  for (const shape of [true, "on", null, [], { budget: 1 }, { enabled: true, other: 1 }, { constructor: 1 }, { toString: 1 }]) assert.equal(refusedAtKey("operator", shape), "tickets.operator", JSON.stringify(shape));
});

test("a serve setting that is not valid is refused by name: another value, ports without serve, a port that is not a port, and two equal ports", () => {
  const refuses = (tickets: Record<string, unknown>, field: string) => assert.throws(() => parseTicketSettings({ clones, tickets }), (error: unknown) => error instanceof TicketSettingsRefusalError && error.field === field);
  refuses({ serve: "funnel" }, "tickets.serve");
  refuses({ serve: true }, "tickets.serve");
  refuses({ servePorts: { ui: 9443 } }, "tickets.servePorts");
  refuses({ serve: "tailscale", servePorts: "9443" }, "tickets.servePorts");
  refuses({ serve: "tailscale", servePorts: { ui: 9443, other: 1 } }, "tickets.servePorts");
  refuses({ serve: "tailscale", servePorts: { ui: 0 } }, "tickets.servePorts.ui");
  refuses({ serve: "tailscale", servePorts: { terminal: 65_536 } }, "tickets.servePorts.terminal");
  refuses({ serve: "tailscale", servePorts: { ui: 9443.5 } }, "tickets.servePorts.ui");
  refuses({ serve: "tailscale", servePorts: { ui: 9443, terminal: 9443 } }, "tickets.servePorts");
  assert.throws(() => parseTicketSettings({ clones, tickets: { serve: "tailscale", servePorts: { ui: 0 } } }), /`tickets\.servePorts\.ui` in the host file must be a port from 1 to 65535, not 0/);
});

test("tickets.preflight: anything else is refused by name and place", () => {
  const clones = { "nbl-ui-netbox": "/r/netbox" };
  const refused = (preflight: unknown) => { try { parseTicketSettings({ clones, tickets: { preflight } }, { home: "/home/me" }); return null; } catch (error) { return (error as Error).message; } };
  assert.match(refused("check-login") ?? "", /tickets\.preflight/);
  assert.match(refused([{ run: "x" }]) ?? "", /tickets\.preflight\[0\]\.name/);
  assert.match(refused([{ name: "x" }]) ?? "", /tickets\.preflight\[0\]\.run/);
  assert.match(refused([{ name: "x", run: "  " }]) ?? "", /tickets\.preflight\[0\]\.run/);
  assert.match(refused([{ name: "x", run: "y", timeoutSeconds: 0 }]) ?? "", /timeoutSeconds/);
  assert.match(refused([{ name: "x", run: "y", timeoutSeconds: 601 }]) ?? "", /timeoutSeconds/);
  assert.match(refused([{ name: "x", run: "y", timeoutSeconds: 1.5 }]) ?? "", /timeoutSeconds/);
  assert.match(refused([{ name: "x", run: "a" }, { name: "x", run: "b" }]) ?? "", /tickets\.preflight\[1\]\.name.*twice/);
  assert.match(refused(["just a string"]) ?? "", /tickets\.preflight\[0\]/);
});

test("a publisher `when` that is not ready-to-merge or awaiting-review is refused by name, whichever provider the block names", () => {
  for (const publish of [{ provider: "slack", run: PUBLISH_RUN, when: "always" }, { provider: "none", when: true }]) {
    assert.throws(() => parseTicketSettings({ clones, tickets: { providers: { publish } } }), (error: unknown) => error instanceof TicketSettingsRefusalError
      && error.field === "tickets.providers.publish.when" && /must be one of "ready-to-merge", "awaiting-review", not /.test(error.message), publish.provider);
  }
});

test("A11-158: a disabled publisher whose run is not one is still refused by name, so `enable` never restores a refused file", () => {
  assert.throws(() => parseTicketSettings({ clones, tickets: { providers: { publish: { provider: "slack", run: "post", enabled: false } } } }),
    (error: unknown) => error instanceof TicketSettingsRefusalError && error.field === "tickets.providers.publish.run");
});

test("A11-162: tailnetPorts are refused where they were: after the fields before them, so two bad values still name the same one first", () => {
  const bad = { stallMinutes: 0, serve: "tailscale", servePorts: { ui: 9443, terminal: 9443 } };
  assert.throws(() => parseTicketSettings({ clones, tickets: bad }), (error: unknown) => error instanceof TicketSettingsRefusalError && error.field === "tickets.stallMinutes");
  assert.throws(() => parseTicketSettings({ clones, tickets: { ...bad, stallMinutes: 30 } }), (error: unknown) => error instanceof TicketSettingsRefusalError && error.field === "tickets.servePorts");
});

test("A11-161: a `required` that is not true or false is refused by name, whichever provider the block names", () => {
  for (const provider of ["atomic", "none"]) {
    assert.throws(() => parseTicketSettings({ clones, tickets: { providers: { reviewer: { provider, required: "yes" } } } }), (error: unknown) => error instanceof TicketSettingsRefusalError
      && error.field === "tickets.providers.reviewer.required" && /must be true or false, not "yes"/.test(error.message), provider);
  }
});

test("HEY-123: a port past 65535, which `listen` would throw on at every start, is refused by its field, so the start is not restarted", () => {
  const clones = { app: "/repo/app" };
  for (const [field, tickets] of [["port", { port: 65_536 }], ["uiPort", { uiPort: 70_000 }]] as const) {
    assert.throws(() => parseTicketSettings({ clones, tickets }), new RegExp(`tickets\\.${field}\` in the host file must be a port from 1 to 65535`));
  }
  assert.equal(parseTicketSettings({ clones, tickets: { uiPort: 65_535 } }).uiPort, 65_535);
});

const refused = (gather: unknown) => refusedAtKey("filing", { gather });

test("HEY-609: tickets.filing.gather and staleDays refuse what they cannot use, each by its key", () => {
  const rule = { name: "n", repository: "r", title: "t" };
  for (const bad of [rule, "n", null]) assert.equal(refused(bad), "tickets.filing.gather", JSON.stringify(bad));
  for (const bad of ["n", null, { ...rule, other: 1 }, { name: "n", repository: "r" }]) assert.equal(refused([bad]), "tickets.filing.gather[0]", JSON.stringify(bad));
  for (const key of ["name", "repository", "title", "description"]) {
    for (const bad of ["", " ", 1, null]) assert.equal(refused([{ ...rule, [key]: bad }]), `tickets.filing.gather[0].${key}`, `${key}: ${String(bad)}`);
  }
  for (const key of ["title", "description"]) assert.equal(refused([{ ...rule, [key]: "(" }]), `tickets.filing.gather[0].${key}`);
  for (const key of ["name", "repository"]) assert.equal(refused([{ ...rule, [key]: undefined }]), `tickets.filing.gather[0].${key}`);
  assert.equal(refused([rule, { ...rule, repository: "other" }]), "tickets.filing.gather[1].name");
  for (const bad of [0, -1, "2", null, NaN, Infinity]) assert.equal(refusedAtKey("filing", { staleDays: bad }), "tickets.filing.staleDays", `staleDays: ${String(bad)}`);
});
