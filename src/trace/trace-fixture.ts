import { parseLedger } from "../readings/wakes-per-row.ts";
import { type TraceEvent, eventsOfTranscript } from "./store.ts";

export const ROW_REPO = "a11ign/a11ign";

export const at = (iso: string) => Date.parse(iso);

export const wake = (timestamp: string, session: string, body = "an order.") => JSON.stringify({
  type: "user", timestamp, message: { role: "user", content: `\n\n<pasted_content id="1">\nYou are \`${session}\` -- ${body}\n</pasted_content>` },
});

export const toolResult = (timestamp: string) => JSON.stringify({ type: "user", timestamp, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "ok" }] } });

export const compactSummary = (timestamp: string) => JSON.stringify({ type: "user", timestamp, isCompactSummary: true, message: { role: "user", content: "This session is being continued" } });

/** The usage record of one API message, as the transcript writes it. */
export type Usage = { input_tokens: number; output_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number; cache_creation: { ephemeral_5m_input_tokens: number; ephemeral_1h_input_tokens: number; }; };

/**
 * The usage of one API message.
 * @param counts the token counts
 * @param counts.input the input tokens
 * @param counts.output the output tokens
 * @param counts.read the tokens read from the cache
 * @param counts.write1h the tokens written to the cache with a 1-hour lifetime
 * @returns the usage record
 */
export const usage = ({ input, output, read, write1h }: { input: number; output: number; read: number; write1h: number; }): Usage => ({
  input_tokens: input, output_tokens: output, cache_read_input_tokens: read, cache_creation_input_tokens: write1h,
  cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: write1h },
});

/**
 * One block of an API message: the harness writes the message once per block, each with the SAME id and the usage as it stood.
 * @param options the block, with its timestamp, the API message id, its model, its usage and the extra fields
 * @param options.timestamp when the block was written
 * @param options.id the API message id, the same for every block of one message
 * @param options.model the model that wrote the message
 * @param options.tokens the usage as it stood when the block was written
 * @param options.extra more fields spread onto the record
 * @returns the transcript line
 */
export const block = ({ timestamp, id, model, tokens, extra = {} }: { timestamp: string; id: string; model: string; tokens: Usage; extra?: object; }) => JSON.stringify({
  type: "assistant", timestamp, requestId: `req_${id}`, message: { id, model, role: "assistant", content: [{ type: "text", text: "x" }], usage: tokens }, ...extra,
});

export const LEDGER = parseLedger([
  `${at("2026-10-04T10:00:00Z") - 2000}\tengineers/ready-row-unclaimed/9001\tworker-9001`,
  `${at("2026-10-04T11:00:00Z") - 3000}\tworker-9001/blocker-cleared/row-9001/9002`,
  `${at("2026-10-04T10:30:00Z") - 1000}\torchestrator/draft-convinced-not-ready/pr-9100/abc12345`,
  `${at("2026-10-04T10:40:00Z") - 1000}\torchestrator/ready-row-unclaimed/9050`,
].join("\n"));

/** worker-9001: one order, a three-block message and a two-block one, a compaction, a second order, an unpriced model. */
export const WORKER = [
  wake("2026-10-04T10:00:00.000Z", "worker-9001", "row 9001 has been claimed for you."),
  block({ timestamp: "2026-10-04T10:00:04.000Z", id: "msg_1", model: "claude-sonnet-5-5", tokens: usage({ input: 2, output: 20, read: 6448, write1h: 20554 }) }),
  block({ timestamp: "2026-10-04T10:00:06.000Z", id: "msg_1", model: "claude-sonnet-5-5", tokens: usage({ input: 2, output: 120, read: 6448, write1h: 20554 }) }),
  block({ timestamp: "2026-10-04T10:00:08.000Z", id: "msg_1", model: "claude-sonnet-5-5", tokens: usage({ input: 2, output: 246, read: 6448, write1h: 20554 }) }),
  toolResult("2026-10-04T10:00:20.000Z"),
  block({ timestamp: "2026-10-04T10:00:30.000Z", id: "msg_2", model: "claude-sonnet-5-5", tokens: usage({ input: 3, output: 50, read: 27002, write1h: 100 }) }),
  compactSummary("2026-10-04T10:50:00.000Z"),
  wake("2026-10-04T11:00:00.000Z", "worker-9001", "IDLE FOR 46 MINUTES WITH NO WAIT"),
  block({ timestamp: "2026-10-04T11:00:09.000Z", id: "msg_3", model: "<synthetic>", tokens: usage({ input: 1, output: 5, read: 0, write1h: 0 }) }),
].join("\n");

/** The orchestrator, delivered one order about pull request 9100 (which closes row 9001) and one about an unrelated row. */
export const ORCHESTRATOR = [
  wake("2026-10-04T10:30:00.000Z", "orchestrator"),
  block({ timestamp: "2026-10-04T10:30:10.000Z", id: "msg_o1", model: "claude-opus-5-5", tokens: usage({ input: 5, output: 300, read: 40000, write1h: 0 }) }),
  wake("2026-10-04T10:40:00.000Z", "orchestrator"),
  block({ timestamp: "2026-10-04T10:40:12.000Z", id: "msg_o2", model: "claude-opus-5-5", tokens: usage({ input: 5, output: 100, read: 40000, write1h: 0 }) }),
].join("\n");

export const read = (text: string, file: string) => eventsOfTranscript({ text, file, ledger: LEDGER, rowRepo: ROW_REPO });

export const orchestrator = () => read(ORCHESTRATOR, "o.jsonl");

export const turns = (events: TraceEvent[]) => events.filter((event) => event.kind === "turn");

export function linesPrintedBy(stream: "log" | "error", act: () => void) {
  const lines: unknown[] = [];
  collectWhile({ stream, lines }, act);
  return lines;
}

export function collectWhile({ stream, lines }: { stream: "log" | "error"; lines: unknown[] }, act: () => void) {
  const original = console[stream];
  try {
    console[stream] = (line: unknown) => lines.push(line);
    act();
  } finally {
    console[stream] = original;
  }
}

/**
 * One block of an API message that calls a tool, whose command is `command`.
 * @param timestamp when the block was written
 * @param id the API message id the block belongs to
 * @param command the shell command the tool call runs
 */
export const toolBlock = (timestamp: string, id: string, command: string) => JSON.stringify({
  type: "assistant", timestamp, requestId: `req_${id}`,
  message: { id, model: "claude-opus-5-5", role: "assistant", content: [{ type: "tool_use", id: `tu_${id}`, name: "Bash", input: { command } }], usage: usage({ input: 5, output: 50, read: 1000, write1h: 0 }) },
});

export const PM_LEDGER = parseLedger(`${at("2026-10-04T12:28:00Z") - 1000}\tproduct-manager/row-call-count-signal/9001,9002`);

/**
 * A standing seat's transcript, whose wakes name several rows or none in their ledger keys. The second wake has no ledger line: an order typed by `prompt:session`.
 */
export const PRODUCT_MANAGER = [
  wake("2026-10-04T12:28:00.000Z", "product-manager"),
  toolBlock("2026-10-04T12:28:10.000Z", "pm_1", "gh issue view 9002 --json labels; gh issue comment 9002 --body-file /tmp/ruling.md"),
  block({ timestamp: "2026-10-04T12:28:20.000Z", id: "pm_2", model: "claude-opus-5-5", tokens: usage({ input: 5, output: 70, read: 1000, write1h: 0 }) }),
  wake("2026-10-04T13:00:00.000Z", "product-manager", "orchestrator, #9003 STOPPED at done-when 3."),
  toolBlock("2026-10-04T13:00:10.000Z", "pm_3", "gh issue edit 9004 --add-label lane:orchestrator && gh issue edit 9003 --add-blocked-by 9004"),
  toolBlock("2026-10-04T13:00:20.000Z", "pm_4", "gh issue view 9005 --json body"),
  toolBlock("2026-10-04T13:00:30.000Z", "pm_5", "cd /home/agent/repos/agent-org-wt-1 && gh pr comment 9100 --body x"),
  toolBlock("2026-10-04T13:00:35.000Z", "pm_7", "gh issue edit 9006 --repo a11ign/elsewhere --add-label x; gh issue edit 9007 -R a11ign/a11ign --add-label x; gh api -X POST repos/a11ign/a11ign/issues/9008/comments -f body=x"),
  toolBlock("2026-10-04T13:00:40.000Z", "pm_6", "gh pr review 9100 --approve"),
].join("\n");

export const readPm = () => eventsOfTranscript({ text: PRODUCT_MANAGER, file: "pm.jsonl", ledger: PM_LEDGER, rowRepo: ROW_REPO });
