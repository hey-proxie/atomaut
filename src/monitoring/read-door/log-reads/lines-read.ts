/** `GET /read/v1/lines`: the newest log lines of the window that the named fields hold, oldest first, no further back than the floor. */
import { refusal } from "../answers.ts";
import type { ReadAnswer, ReadInput } from "../door.types.ts";
import { flooredWindow } from "./floored-window.ts";
import { linesAsk } from "./lines-ask.ts";
import { storedLines } from "./stored-lines.ts";

export async function linesRead(input: ReadInput): Promise<ReadAnswer> {
  const ask = linesAsk(input.parameters);
  if ("error" in ask) return refusal(400, ask.error);
  const floored = flooredWindow(input);
  if ("status" in floored) return floored;
  return storedLines(input, ask, floored);
}
