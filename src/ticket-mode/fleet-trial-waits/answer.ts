// @ts-check
/**
 * The reading of what `fleet trial wait ... --json` prints (HEY-558). PURE. The answer is checked before any of it is typed into a pane or handed back to the client.
 */
import { isTicketKey } from "../ticket-source/ticket-references/reference-lines.ts";
import { parsedStatus } from "../wait-on/wait-read/read-values.ts";
import type { Ask, WaitAnswer } from "./index.types.ts";

/**
 * The answer in `text`, or undefined when it holds none. An ask that is not usable is left out and counted in `skipped`.
 * @param text what the client printed, which may begin with a `pnpm run` banner
 */
export function waitAnswerOf(text: string): WaitAnswer | undefined {
  const parsed = parsedStatus(text);
  if (!isObject(parsed) || !Array.isArray(parsed.asks)) return undefined;
  const asks = parsed.asks.filter(isAsk).map(({ id, holder, text: said }) => ({ id, holder, text: said }));
  return { asks, skipped: parsed.asks.length - asks.length, unread: typeof parsed.unread === "string" ? parsed.unread : null };
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** Whether `value` is an ask the board can act on: an id that cannot be read as an option, a ticket as its holder, and one line to type. */
function isAsk(value: unknown): value is Ask {
  if (!isObject(value)) return false;
  const { id, holder, text } = value;
  return isId(id) && typeof holder === "string" && isTicketKey(holder) && typeof text === "string" && text.trim() !== "" && !/[\r\n]/.test(text);
}

const isId = (id: unknown): boolean => typeof id === "string" && id !== "" && !id.startsWith("-");
