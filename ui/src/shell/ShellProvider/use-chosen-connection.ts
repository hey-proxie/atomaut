import { useEffect, useMemo, useState } from "react";

import { chosenConnection } from "../../../../src/ticket-mode/queue-view/board-view.ts";
import type { Listing } from "../ShellProvider.types.ts";
import { browserStorage, CONNECTION_MEMORY, recalled, remembered } from "../storage.ts";
import type { ConnectionSwitcher, SetConnectionName } from "./use-chosen-connection.types.ts";

/**
 * The instance the page opens on: a link's `?connection=` (A11-129), else the one this browser remembers. `chosenConnection` then falls back to this machine's.
 * @param storage the browser's storage the remembered instance is read from, or null when there is none.
 */
const nameToOpenOn = (storage: Storage | null): string | null => new URLSearchParams(globalThis.location?.search ?? "").get("connection") ?? recalled(storage, CONNECTION_MEMORY);

export function useChosenConnection(listing: Listing | null) {
  const storage = browserStorage();
  const [name, setName] = useState<string | null>(() => nameToOpenOn(storage));
  const chosen = listing === null ? null : chosenConnection(listing.connections, name);
  const connection = useMemo(() => chosen, [chosen?.kind, chosen?.name]);
  return { connection, setName, storage };
}

export function useRememberLinked(listing: Listing | null, storage: Storage | null): void {
  useEffect(() => {
    const linked = new URLSearchParams(globalThis.location?.search ?? "").get("connection");
    if (listing !== null && linked !== null && listing.connections.some((candidate) => candidate.name === linked)) remembered(storage, CONNECTION_MEMORY, linked);
  }, [listing, storage]);
}

export function connectionSwitcher(listing: Listing, setName: SetConnectionName, storage: Storage | null): ConnectionSwitcher {
  return (next) => {
    if (listing.connections.every((candidate) => candidate.name !== next)) return;
    setName(next);
    remembered(storage, CONNECTION_MEMORY, next);
  };
}
