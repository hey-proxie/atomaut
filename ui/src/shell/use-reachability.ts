import { useEffect, useRef, useState } from "react";

import type { OnRecover, Reachability } from "./use-reachability.types.ts";

/**
 * What the shell knows of whether the connection it shows can be reached, beyond the sentence: `reconnected` is true once it has been unreachable and is not now (the Tickets board's
 * "reached over SSH again" banner), and stays true until the connection is switched, which gives the shell new reads. `onRecover` is called on the change from unreachable to reached,
 * so the reads made once per connection (the tickets, the config) are read again and the page returns to live data.
 * @param unreachable the sentence saying why the connection cannot be reached, or null while it can
 * @param onRecover reads the page's data again
 */
export function useReachability(unreachable: string | null, onRecover: OnRecover): Reachability {
  const [wasDown, setWasDown] = useState(false);
  const before = useRef<string | null>(null);
  const recover = useLatestRef(onRecover);
  useEffect(() => {
    if (unreachable !== null) setWasDown(true);
    else if (before.current !== null) recover.current();
    before.current = unreachable;
  }, [unreachable]);
  return { reconnected: wasDown && unreachable === null };
}

function useLatestRef<T>(value: T) {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  });
  return ref;
}
