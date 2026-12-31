/** The shipped unit templates: which of them run with no clock, what a template's rendered name is, and how its placeholders are filled. */
import type { HostConfig } from "../host/host-config.types.ts";
import { HostConfigRefusalError } from "./declaration-fields.ts";

/**
 * SERVICES NO CLOCK STARTS (#3025): templates whose unit is a LONG-RUNNING `Type=simple` process, so `enable --now` on the SERVICE is the only thing
 * that runs it. Everything else `host-units/` asks "enabled? active?" of is a timer; these get the same two questions, and the same remedy.
 * Named here rather than read off an `[Install]` section because `work-tick.service` carries one too and is a oneshot its timer starts.
 */
export const LONG_RUNNING_TEMPLATES = Object.freeze(["chairman-listen.service.in", "otel-receiver.service.in", "event-receiver.service.in", "event-tunnel.service.in", "trace-publish-serve.service.in"]);

/** A template is this suffix on the shipped name; the rendered name is `<prefix><name>` without it. */
export const TEMPLATE_SUFFIX = ".in";

const PLACEHOLDER = /@@([A-Za-z0-9]+)@@/g;

/**
 * Fill a template. A placeholder the values do not carry is REFUSED, so a template that grew a new one before the reader did
 * fails here and never installs a unit that still says `@@checkout@@`.
 * The rendered text is what gets installed and compared, so what runs stays a file on disk and `host:check` compares bytes.
 * @param text the template's text
 * @param values the value each placeholder name is filled with
 * @param source what to call the template in a refusal
 */
export function renderTemplate(text: string, values: Record<string, string>, source: string = "template") {
  return text.replaceAll(PLACEHOLDER, (_whole, name) => {
    if (!Object.hasOwn(values, name)) throw new HostConfigRefusalError(`@@${name}@@`, "is a placeholder no value fills", { source });
    return values[name];
  });
}

/**
 * The rendered name of a shipped unit template: `work-tick.service.in` under prefix `a11ign-` is `a11ign-work-tick.service`.
 * @param shipped the shipped template's file name
 * @param prefix the project's unit-name prefix
 */
export function renderedName(shipped: string, prefix: string) {
  return `${prefix}${shipped.slice(0, -TEMPLATE_SUFFIX.length)}`;
}

/**
 * The text `~/leads/workspaces.txt` holds, from `gh.leadsWorkspaces` -- BYTE-IDENTICAL to the file the tool used to ship, since
 * `host:check` compares bytes and a different rendering would report the live host DIVERGED the day this landed. Each header
 * line is a comment, and each workspace is a comment naming its role above its id on a line BY ITSELF.
 * @param host the host whose workspaces are rendered
 */
export function leadsWorkspacesText(host: HostConfig) {
  const header = host.gh.leadsHeader.map((line) => `# ${line}\n`).join("");
  const rows = host.gh.leadsWorkspaces.map(({ id, role }) => `# ${id} ${role}\n${id}\n`).join("");
  return header + rows;
}
