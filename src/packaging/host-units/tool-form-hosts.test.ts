/**
 * Nothing here spawns `gh` or reaches the network: every reader is injected, and the real reads are of the tool's own `host/` directory, a fixture project and a two-commit repository built in a temp directory. A checkout that changes under the test, or whose history depth someone else chose, is never read.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT, TOOL_ROOT } from "../host-units-project.ts";
import { hostWith, plainHost3443, hasLine } from "./host-units-fixture.ts";
import { SHIPPED_DIR, execCommands, shippedUnitText, workTickToolForm } from "../../host-units/shipped-unit-texts-and-declarations.ts";
import { HostConfigRefusal, parseBeforeTick, readUnitsDeclaration, renderTemplate, renderedName, templateValues } from "../../host/host-config.ts";
import type { BeforeTickDeclaration, ThrownError } from "./tool-form-hosts.types.ts";

const TOOL_3443 = "/srv/tools/agent-org";
const thrownBy = (extra: Record<string, unknown>): ThrownError | null => {
  try {
    hostWith(extra);
    return null;
  } catch (error) {
    return { error };
  }
};
const refusedField = (extra: Record<string, unknown>): string | undefined => {
  const thrown = thrownBy(extra);
  if (thrown === null) return undefined;
  assert.ok(thrown.error instanceof HostConfigRefusal, `a refusal, not a crash: ${String(thrown.error)}`);
  return (thrown.error as any).field;
};

test("#3443 (5): `toolVersion` is `latest` or one release tag, every other value is refused BY NAME, and it rides with `tool`", () => {
  assert.equal(hostWith({ tool: TOOL_3443 }).toolVersion, "latest", "absent means latest");
  assert.equal(hostWith({ tool: TOOL_3443, toolVersion: "latest" }).toolVersion, "latest");
  assert.equal(hostWith({ tool: TOOL_3443, toolVersion: "v0.7.8" }).toolVersion, "v0.7.8", "a pin is read as written");
  assert.equal(hostWith({ tool: TOOL_3443, toolVersion: "v0.7.10" }).toolVersion, "v0.7.10");
  for (const bad of ["main", "0.7.8", "", "v0.7", "v0.7.8-rc1", "v01.2.3", "latest ", null, 7]) {
    assert.equal(refusedField({ tool: TOOL_3443, toolVersion: bad }), "toolVersion", `${JSON.stringify(bad)} must be refused naming the field`);
  }
  assert.equal(refusedField({ toolVersion: "v0.7.8" }), "toolVersion", "a pin on a host with no `tool` pins nothing, so it is refused rather than ignored");
  assert.equal(Object.hasOwn(hostWith({}), "toolVersion"), false, "and a host with no `tool` carries no `toolVersion` key, as it carries no `tool`");
});

/** The fixture host moved into tool form: the same machine, with the tool installed beside the project. */
const toolHost3443 = () => hostWith({ tool: TOOL_3443 });
/** A tool-form host that declares `webhook` and a funnel, so the event receiver's template and funnel render for the property below to walk them. */
const webhookToolHost3443 = () => hostWith({ tool: TOOL_3443, events: { source: "webhook", tunnel: "tailscale-funnel", publicUrl: "https://agents.example.ts.net/webhook", receiver: { port: 8787, secretPath: "/etc/a11ign/webhook-secret", tunnel: "tailscale" } } });

test("#3443 (6): the chairman listener and watcher render `node <tool>/src/...` with ATOMAUT_HOST in tool form, and today's bytes without a tool", () => {
  const units = readUnitsDeclaration();
  const checkout = PROJECT_ROOT;
  const messagingUnits = [
    ["chairman-listen.service.in", "src/messaging/listen.ts", "ExecStart=%h/.local/bin/pnpm run messaging:listen"],
    ["chairman-watch.service.in", "src/messaging/watch.ts", "ExecStart=%h/.local/bin/pnpm run messaging:watch"],
  ] as const;
  const assertMessagingUnit = (template: string, script: string, pnpmLine: string) => {
    const unit = renderedName(template, units.prefix);
    const plain = shippedUnitText(unit, { host: plainHost3443() }) ?? "";
    const todays = renderTemplate(readFileSync(join(SHIPPED_DIR, template), "utf8"), templateValues(plainHost3443(), units), unit);
    assert.equal(plain, todays, `${unit}: with no tool the unit is today's bytes, unchanged`);
    assert.ok(hasLine(plain, pnpmLine), `POSITIVE CONTROL: today's form runs ${pnpmLine}`);

    const installed = shippedUnitText(unit, { host: toolHost3443() }) ?? "";
    assert.ok(hasLine(installed, `ExecStart=%h/.local/bin/node ${script}`), `${unit} runs the tool's script: ${execCommands(installed).join(" | ")}`);
    assert.ok(hasLine(installed, `WorkingDirectory=${TOOL_3443}`), `${unit} runs from the tool checkout`);
    assert.ok(hasLine(installed, `Environment=ATOMAUT_HOST=${checkout}/.agent-org/host.json`), `${unit} says where the host's declaration is`);
    assert.doesNotMatch(installed, /^ExecStart=.*pnpm/m, `${unit} no longer runs the project's pinned copy through pnpm`);
    assert.ok(existsSync(join(TOOL_ROOT, script)), `and the script it names exists in the tool: ${script}`);
  };
  for (const [template, script, pnpmLine] of messagingUnits) assertMessagingUnit(template, script, pnpmLine);
});

/**
 * The wrapper a project's declared `beforeTick` is run in: its own checkout, since a unit cannot set a directory per line. The command after it is checked like any other.
 *
 * @param command the command as the unit runs it
 */
const IN_PROJECT_CHECKOUT = (command: string) => command.replace(/^\/usr\/bin\/env -C \S+ /, "");

/**
 * The `timeout` wrapper the prune's tool pass runs under. `timeout` runs the program after it and nothing of its own, so the walk checks that program.
 *
 * @param command the command as the unit runs it
 */
const UNDER_TIMEOUT = (command: string) => command.replace(/^\/usr\/bin\/timeout --kill-after=\d+ \d+ /, "");

/** The services that run a program of the system and no code of ours, so there is no tool checkout for them to run from. */
const SYSTEM_PROGRAM_SERVICES: Readonly<Record<string, RegExp>> = { "tmp-ageout.service.in": /^\/usr\/bin\/systemd-tmpfiles --user --clean %h\// };

test("#3443 + #3464: THE PROPERTY -- every shipped service that runs atomaut code runs it, in tool form, from the one tool checkout", () => {
  const units = readUnitsDeclaration();
  const { beforeTick } = JSON.parse(readFileSync(join(PROJECT_ROOT, ".agent-org/project.json"), "utf8")) as BeforeTickDeclaration;
  assert.equal(beforeTick, "atomaut primary:update", "POSITIVE CONTROL: the project declares a TOOL command, not `pnpm run`, so there is a beforeTick for the walk to reach");
  const templates = readdirSync(SHIPPED_DIR).filter((name: string) => name.endsWith(".service.in"));
  assert.ok(templates.includes("chairman-listen.service.in") && templates.includes("work-tick.service.in") && templates.includes("event-receiver.service.in"), `POSITIVE CONTROL: the walk sees the services (${templates.join(", ")})`);
  const assertCommandRunsTool = (unit: string, command: string) => {
    assert.doesNotMatch(command, /\bpnpm\b|\bnpm\b|packages\/agent-org/, `${unit} runs ${command}, which is not the tool checkout's code`);
    const [program, ...commandArguments] = command.split(/\s+/);
    const script = commandArguments.find((argument, at) => !argument.startsWith("-") && commandArguments[at - 1] !== "--import");
    assert.ok(program === "%h/.local/bin/node" || program === "/usr/bin/bash", `${unit}: ${command} is run by an interpreter this walk knows`);
    assert.ok(script !== undefined && existsSync(script.startsWith("/") ? script.replace(TOOL_3443, () => TOOL_ROOT) : join(TOOL_ROOT, script)),
      `${unit}: ${command} names a script of the tool that exists there`);
  };
  const assertUnitRunsTool = (template: string) => {
    const unit = renderedName(template, units.prefix);
    const installed = shippedUnitText(unit, { host: webhookToolHost3443() }) ?? "";
    assert.ok(hasLine(installed, `WorkingDirectory=${TOOL_3443}`), `${unit} runs from the tool checkout`);
    assert.ok(hasLine(installed, `Environment=ATOMAUT_HOST=${PROJECT_ROOT}/.agent-org/host.json`), `${unit} resolves its project from the host's declaration`);
    const commands = execCommands(installed).map((c) => IN_PROJECT_CHECKOUT(UNDER_TIMEOUT(c)));
    for (const command of commands) assertCommandRunsTool(unit, command);
  };
  const assertRunsSystemProgram = (template: string) => {
    const installed = shippedUnitText(renderedName(template, units.prefix), { host: webhookToolHost3443() }) ?? "";
    assert.doesNotMatch(installed, /^WorkingDirectory=/m, `${template} runs from no checkout`);
    for (const command of execCommands(installed)) assert.match(command, SYSTEM_PROGRAM_SERVICES[template]!);
  };
  for (const template of templates) (Object.hasOwn(SYSTEM_PROGRAM_SERVICES, template) ? assertRunsSystemProgram : assertUnitRunsTool)(template);
  const workTick = shippedUnitText(renderedName("work-tick.service.in", units.prefix), { host: toolHost3443() }) ?? "";
  assert.ok(hasLine(workTick, `ExecStartPre=-/usr/bin/env -C ${PROJECT_ROOT} %h/.local/bin/node ${TOOL_3443}/src/update-primary.ts`),
    "POSITIVE CONTROL: the project's beforeTick is rendered, and it is the tool's own update-primary");
});

test("#3464: a `beforeTick` naming a tool command runs it from the tool, one that does not is the project's own, and an unknown or foreign one REFUSES", () => {
  const rendered = renderTemplate(readFileSync(join(SHIPPED_DIR, "work-tick.service.in"), "utf8"), templateValues(plainHost3443(), readUnitsDeclaration()), "work-tick");
  const pre = (command: string) => workTickToolForm(rendered, TOOL_3443, [{ checkout: PROJECT_ROOT, command }]).split("\n").filter((line) => line.startsWith("ExecStartPre=")).slice(1);
  assert.deepEqual(pre("atomaut primary:update"), [`ExecStartPre=-/usr/bin/env -C ${PROJECT_ROOT} %h/.local/bin/node ${TOOL_3443}/src/update-primary.ts`]);
  assert.deepEqual(pre("atomaut primary:update --drift"), [`ExecStartPre=-/usr/bin/env -C ${PROJECT_ROOT} %h/.local/bin/node ${TOOL_3443}/src/update-primary.ts --drift`], "arguments follow");
  assert.deepEqual(pre("atomaut host:install"), [`ExecStartPre=-/usr/bin/env -C ${PROJECT_ROOT} %h/.local/bin/node ${TOOL_3443}/src/commands/host-units-cli.ts --install`], "the table's own fixed arguments come first, as in bin.ts");
  assert.deepEqual(pre("atomaut pr:open edit 7"), [`ExecStartPre=-/usr/bin/env -C ${PROJECT_ROOT} %h/.local/bin/node ${TOOL_3443}/src/commands/pulls/pr-open-cli.ts edit 7`], "a mode takes their place, as in bin.ts");
  assert.deepEqual(pre("npm run widgets:update"), [`ExecStartPre=-/usr/bin/env -C ${PROJECT_ROOT} npm run widgets:update`], "a command of the project's own is run as written");
  assert.throws(() => pre("atomaut no:such-command"), HostConfigRefusal, "an unknown tool command refuses");
  assert.throws(() => pre("atomaut"), HostConfigRefusal, "and so does a bare `atomaut`");
});

/**
 * Renders a shipped unit template with the project values the tool test uses.
 *
 * @param template the shipped template file name
 */
const renderShipped = (template: string) => renderTemplate(readFileSync(join(SHIPPED_DIR, template), "utf8"), templateValues(plainHost3443(), readUnitsDeclaration()), template.replace(/\.service\.in$/, ""));

test("#920: the work-tick unit weighs more than the default CPUWeight and the three maintenance units keep their Nice=", () => {
  const weight = /^CPUWeight=(\d+)$/m.exec(renderShipped("work-tick.service.in"));
  assert.ok(weight, "the work-tick unit declares a CPUWeight=");
  assert.ok(Number(weight[1]) > 100, `a weight above the default 100 (it is ${weight[1]})`);
  for (const [template, nice] of [["tmp-prune.service.in", "19"], ["worktree-prune.service.in", "19"], ["shadow-window.service.in", "10"]]) {
    assert.match(renderShipped(template), new RegExp(`^Nice=${nice}$`, "m"), `${template} keeps Nice=${nice}`);
    assert.doesNotMatch(renderShipped(template), /^CPUWeight=/m, `${template} is slowed by Nice, not made heavier`);
  }
});

test("#3464: a tool command is the same command however its words are separated -- a tab or a run of spaces is accepted by parseBeforeTick, so it must not fall back to the project's pinned copy", () => {
  const rendered = renderTemplate(readFileSync(join(SHIPPED_DIR, "work-tick.service.in"), "utf8"), templateValues(plainHost3443(), readUnitsDeclaration()), "work-tick");
  const pre = (command: string) => workTickToolForm(rendered, TOOL_3443, [{ checkout: PROJECT_ROOT, command }]).split("\n").filter((line) => line.startsWith("ExecStartPre=")).slice(1);
  const viaTool = [`ExecStartPre=-/usr/bin/env -C ${PROJECT_ROOT} %h/.local/bin/node ${TOOL_3443}/src/update-primary.ts`];
  const assertSpellingRunsFromTool = (spelling: string) => {
    const declared = JSON.stringify({ schema: 1, beforeTick: spelling });
    assert.equal(parseBeforeTick(declared), spelling, `POSITIVE CONTROL: parseBeforeTick ACCEPTS ${JSON.stringify(spelling)}, so the rendering below is what decides`);
    assert.deepEqual(pre(spelling), viaTool, `${JSON.stringify(spelling)} runs from the tool`);
  };
  for (const spelling of ["atomaut\tprimary:update", "atomaut  primary:update", "atomaut \t primary:update"]) assertSpellingRunsFromTool(spelling);
  assert.deepEqual(pre("atomaut  primary:update   --drift"), [`${viaTool[0]} --drift`], "arguments are split the same way, and joined by one space");
  assert.throws(() => pre("atomaut\tno:such-command"), HostConfigRefusal, "an unknown tool command refuses however it is spelt");
  assert.deepEqual(pre("npm\trun widgets:update"), [`ExecStartPre=-/usr/bin/env -C ${PROJECT_ROOT} npm\trun widgets:update`], "a project's own command is still run as written");
});
