/**
 * The verdicts on the `mcp__` tools a worker may call: a filing tool a new-ticket run alone may use, and the reads and connectors this machine allows.
 */
import { inputValues } from "../../plugins/renamed-tools.ts";
import type { TrackerWriting } from "../../plugins/contracts/tracker.ts";
import { CREATED_FILE, MAX_CREATED } from "../run-filing/writer.ts";
import { ALLOW, refuse, type HookResult } from "./refusal.ts";
import { trackerWritings } from "./created-tickets.ts";
import type { ToolVerdictOptions } from "./tool-verdicts.ts";

/**
 * The connector tools a new-ticket run may call: the reads only, by name (`get`, `list`, `search`, `extract`, `read`, `find`, `fetch`). A run that
 * writes the tracker would make a ticket the person has not approved, so the name is the check, whatever `tickets.connectors` allows. PURE.
 */
const READ_ONLY_CONNECTOR = /^mcp__[\w-]+__(get|list|search|extract|read|find|fetch)_/;
/**
 * The refusal of a filing tool a worker calls. The tracker tools that file a ticket or attach to one are a new-ticket run's alone: a build worker is refused each by name,
 * whatever `tickets.connectors` allows.
 * @param label the tracker's name, as the refusal shows it
 */
const filingRefusal = (label: string): string => `workers file no tickets (${label} is read and comment only for them); to file one, use New ticket on the board`;

export function mcpToolCallVerdict(call: Readonly<{ toolName: string; name: string; input: Record<string, unknown>; options: ToolVerdictOptions }>): HookResult {
  const { toolName, name, input, options } = call;
  const { connectors = [], writer = false } = options;
  const writings = options.trackers ?? trackerWritings();
  const filed = writings.find(({ filingTools }) => new RegExp(filingTools).test(name));
  if (filed !== undefined) return writer ? writerFiling({ called: toolName, name, input }, options, writings) : refuse(filingRefusal(filed.label));
  if (writer) return connectors.some((pattern) => pattern.test(name)) && READ_ONLY_CONNECTOR.test(name) ? ALLOW : refuse(`${toolName} may not be called by a new-ticket run: it reads the tracker, and creates nothing but the ticket it files and that ticket's plan`);
  const allowed = [...connectors, ...(options.publish ?? [])];
  return allowed.some((pattern) => pattern.test(name)) ? ALLOW : refuse(`${toolName} is a connector this machine's tickets.connectors does not allow`);
}

/**
 * A filing call from a new-ticket run (A11-135): only a tool the board granted, and only the creation the run needs. A creation is one with none of the
 * tracker's `refusedInputs`, which would update a ticket or write on another. An attachment names a ticket this run created, by key or by UUID. A run's
 * record it cannot read refuses the call, since the check could not be made. PURE.
 * @param call the filing call: the tool as it was named, its tool name, and its input
 * @param call.called the tool as the run called it
 * @param call.name the tool's name, once renamed tools are judged under the name they stand for
 * @param call.input the tool's input
 * @param run the run's grants, the record of the tickets it created, and its other options
 * @param writings the filing contracts of the trackers
 */
function writerFiling(call: Readonly<{ called: string; name: string; input: Record<string, unknown> }>, run: ToolVerdictOptions, writings: readonly TrackerWriting[]): HookResult {
  const { called, name, input } = call;
  const { grants = [], created = [], createdIds = [] } = run;
  const writing = writings.find(({ createTool, attachTools }) => createTool === name || attachTools.includes(name));
  if (!grants.includes(name) || writing === undefined) return refuse(`${called} is not a tool the board granted this new-ticket run: it creates and attaches only with the tools its brief names, and with none when the board files its tickets`);
  if (created === null) return refuse(`${CREATED_FILE} cannot be read, so ${called} cannot be checked against the tickets this run created`);
  return name === writing.createTool
    ? creationFiling({ called, input, created, writing })
    : attachmentFiling({ called, input, known: [...created, ...createdIds], writing });
}

function creationFiling(call: Readonly<{ called: string; input: Record<string, unknown>; created: readonly string[]; writing: TrackerWriting }>): HookResult {
  const { called, input, created, writing } = call;
  const refused = writing.refusedInputs.find(({ input: path }) => inputValues(input, path).length > 0);
  if (refused !== undefined) return refuse(`${called} ${refused.refusal}`);
  if (created.length >= MAX_CREATED) return refuse(`this run has already created ${MAX_CREATED} tickets, the most a new-ticket run may create`);
  return ALLOW;
}

function attachmentFiling(call: Readonly<{ called: string; input: Record<string, unknown>; known: readonly string[]; writing: TrackerWriting }>): HookResult {
  const issue = ticketNamed(call.input[call.writing.attachTicketInput]);
  return call.known.includes(issue) ? ALLOW : refuse(`${call.called} names ${issue || "no ticket"}, which this run did not create: a new-ticket run attaches only to a ticket it created`);
}

/** The ticket an attach call names by its input `value`: the key or UUID itself, or the `id` a renamed tool's object holds; empty when it names none. */
function ticketNamed(value: unknown): string {
  return String((typeof value === "object" && value !== null ? (value as { id?: unknown }).id : value) ?? "");
}
