import { useContext } from "react";

import type { ShellProviderProps, ShellValue } from "./ShellProvider.types.ts";
import { ConnectionReads } from "./ShellProvider/ConnectionReads.tsx";
import { LOADING_SHELL, ShellContext } from "./ShellProvider/shell-context.ts";
import { connectionSwitcher, useChosenConnection, useRememberLinked } from "./ShellProvider/use-chosen-connection.ts";
import { useListing } from "./ShellProvider/use-listing.ts";

/** The shell's reads, for the sidebar and the page inside it. */
export const useShell = (): ShellValue => useContext(ShellContext);

/**
 * The shell's data. It reads the connections once; the instance shown is `?connection=`, else the one remembered, else this machine's (`chosenConnection`), and a switch
 * remembers the choice and gives every read a new client for that instance, which starts them again from what the tab kept of that instance, else from `loading`. `fetchWith` and `reload` are for a test; the page uses the browser's.
 * The connection is one object per instance, since a new object would give every read a new client and start them again. A `?connection=` link is remembered too, so the next page opens on that instance.
 * @param props the shell's inputs.
 * @param props.fetchWith a test's stand-in for the browser's `fetch`, or undefined to use the browser's.
 * @param props.reload a test's stand-in for the page reload that follows an update, or undefined to reload the page.
 * @param props.children the page or pages inside the shell.
 */
export function ShellProvider({ fetchWith, reload, children }: ShellProviderProps) {
  const { listing, retry } = useListing(fetchWith);
  const { connection, setName, storage } = useChosenConnection(listing);
  useRememberLinked(listing, storage);
  if (listing === null) return <ShellContext.Provider value={LOADING_SHELL}>{children}</ShellContext.Provider>;
  const switchConnection = connectionSwitcher(listing, setName, storage);
  return (
    <ConnectionReads key={connection?.name ?? ""} listing={listing} connection={connection} switchConnection={switchConnection} retryConnections={retry} fetchWith={fetchWith} {...(reload === undefined ? {} : { reload })}>
      {children}
    </ConnectionReads>
  );
}
