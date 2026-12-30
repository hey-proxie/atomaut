/** The window of a log read, which starts no earlier than the floor. */
import { refusal } from "../answers.ts";
import { iso, windowOf } from "../asked.ts";
import type { CutWindow, ReadAnswer, ReadInput } from "../door.types.ts";
import { floorOf } from "./floor.ts";

const NO_FLOOR = "the door does not know since when it may read the logs (read-door.since is missing or unreadable): run `atomaut update` on the store's host";

/** The window the `parameters` name at `now`, held to the floor in `directory`; or the answer when they name none or the floor cannot be read. */
export function flooredWindow({ parameters, now, directory }: ReadInput): CutWindow | ReadAnswer {
  const named = windowOf(parameters, now);
  if ("error" in named) return refusal(400, named.error);
  const floor = floorOf(directory);
  if (floor === null) return refusal(503, NO_FLOOR);
  if (named.window.sinceMs >= floor) return named;
  const cut = [...named.cut, `the window starts at ${iso(floor)}: log reads reach no further back than the door's first install`];
  return { window: { sinceMs: floor, untilMs: named.window.untilMs }, cut };
}
