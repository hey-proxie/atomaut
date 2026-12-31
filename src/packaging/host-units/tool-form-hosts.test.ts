/**
 * Nothing here spawns `gh` or reaches the network: every reader is injected, and the real reads are of the tool's own `host/` directory, a fixture project and a two-commit repository built in a temp directory. A checkout that changes under the test, or whose history depth someone else chose, is never read.
 */

import { PROJECT_ROOT, TOOL_ROOT } from "../host-units-project.ts";

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { HostConfigRefusalError, readUnitsDeclaration, templateValues } from "../../host/host-config.ts";
import { renderedName, renderTemplate } from "../../host-config/unit-templates.ts";
import { execCommands, SHIPPED_DIR, shippedUnitText } from "../../host-units/shipped-unit-texts-and-declarations.ts";
import { hasLine, hostWith, plainHost3443 } from "./host-units-fixture.ts";
import type { ThrownError } from "./tool-form-hosts.types.ts";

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
  assert.ok(thrown.error instanceof HostConfigRefusalError, `a refusal, not a crash: ${String(thrown.error)}`);
  return thrown.error.field;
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
 * The `timeout` wrapper the prune's tool pass runs under. `timeout` runs the program after it and nothing of its own, so the walk checks that program.
 *
 * @param command the command as the unit runs it
 */
const UNDER_TIMEOUT = (command: string) => command.replace(/^\/usr\/bin\/timeout --kill-after=\d+ \d+ /, "");

/** The services that run a program of the system and no code of ours, so there is no tool checkout for them to run from. */
const SYSTEM_PROGRAM_SERVICES: Readonly<Record<string, RegExp>> = { "tmp-ageout.service.in": /^\/usr\/bin\/systemd-tmpfiles --user --clean %h\// };

test("#3443 + #3464: THE PROPERTY -- every shipped service that runs atomaut code runs it, in tool form, from the one tool checkout", () => {
  const units = readUnitsDeclaration();
  const templates = readdirSync(SHIPPED_DIR).filter((name: string) => name.endsWith(".service.in"));
  assert.ok(templates.includes("chairman-listen.service.in") && templates.includes("worktree-prune.service.in") && templates.includes("event-receiver.service.in"), `POSITIVE CONTROL: the walk sees the services (${templates.join(", ")})`);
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
    const commands = execCommands(installed).map((c) => UNDER_TIMEOUT(c));
    for (const command of commands) assertCommandRunsTool(unit, command);
  };
  const assertRunsSystemProgram = (template: string) => {
    const installed = shippedUnitText(renderedName(template, units.prefix), { host: webhookToolHost3443() }) ?? "";
    assert.doesNotMatch(installed, /^WorkingDirectory=/m, `${template} runs from no checkout`);
    for (const command of execCommands(installed)) assert.match(command, SYSTEM_PROGRAM_SERVICES[template]);
  };
  for (const template of templates) (Object.hasOwn(SYSTEM_PROGRAM_SERVICES, template) ? assertRunsSystemProgram : assertUnitRunsTool)(template);
});

/**
 * Renders a shipped unit template with the project values the tool test uses.
 *
 * @param template the shipped template file name
 */
const renderShipped = (template: string) => renderTemplate(readFileSync(join(SHIPPED_DIR, template), "utf8"), templateValues(plainHost3443(), readUnitsDeclaration()), template.replace(/\.service\.in$/, ""));

test("#920: the two maintenance units keep their Nice= and declare no CPUWeight=", () => {
  for (const [template, nice] of [["tmp-prune.service.in", "19"], ["worktree-prune.service.in", "19"]]) {
    assert.match(renderShipped(template), new RegExp(`^Nice=${nice}$`, "m"), `${template} keeps Nice=${nice}`);
    assert.doesNotMatch(renderShipped(template), /^CPUWeight=/m, `${template} is slowed by Nice, not made heavier`);
  }
});
