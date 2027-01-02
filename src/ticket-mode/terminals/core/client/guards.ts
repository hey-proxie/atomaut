/** The answers of `hc`, checked for the fields the board reads (HEY-698). An answer of another shape is treated as none: what was done is unknown. */
import { TerminalUnansweredError } from "../../unanswered.ts";
import type { Fields, HcHello, HcMethod, HcTerminal, IsShaped } from "./index.types.ts";

export const helloOf = (value: unknown): HcHello => checked("hello", value, isHello) as HcHello;

/** The record in the `value` `method` answered with: `terminal.run`, `terminal.get` and `terminal.kill` all give one. */
export const terminalOf = (method: HcMethod, value: unknown): HcTerminal => checked(method, value, isTerminal) as HcTerminal;

export function terminalsIn(value: unknown): readonly HcTerminal[] {
  const listing = checked("terminal.list", value, ({ terminals }) => Array.isArray(terminals) && terminals.every((one) => isFields(one) && isTerminal(one)));
  return listing.terminals as readonly HcTerminal[];
}

export const textOf = (value: unknown): string => checked("terminal.read", value, ({ text }) => typeof text === "string").text as string;

/** The `value` `method` answered with, when `isShaped` says it is what the board reads. */
function checked(method: HcMethod, value: unknown, isShaped: IsShaped): Fields {
  if (isFields(value) && isShaped(value)) return value;
  throw new TerminalUnansweredError(`hc's answer to ${method} is not the shape the board reads`);
}

const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);

const isStrings = (values: readonly unknown[]): boolean => values.every((value) => typeof value === "string");

const isPid = (value: unknown): boolean => value === undefined || value === null || (Number.isSafeInteger(value) && Number(value) > 0);

const isHello = (value: Fields): boolean =>
  typeof value.generation === "number" && typeof value.version === "string" && Array.isArray(value.methods) && isStrings(value.methods);

function isTerminal(value: Fields): boolean {
  if (!isFields(value.labels)) return false;
  return typeof value.address === "string" && typeof value.state === "string" && isPid(value.pid) && isStrings(Object.values(value.labels));
}
