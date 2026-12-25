import type { Fetch } from "../api/request.types.ts";
import { TicketsPage } from "../tickets/TicketsPage.tsx";
import { ShellFrame } from "./ShellFrame.tsx";
import { ShellProvider } from "./ShellProvider.tsx";

/**
 * The island of the Tickets route: the shell and, inside it, the Tickets page. Every other route has an island of its own (`RunsApp` for the list and one run, `SettingsApp`, `PluginsApp`), which draws
 * its page in the same shell. The shell's placeholder pages, which stood in for those until their tickets landed, are gone with A11-202. `fetchWith` is for a test; the page uses the browser's.
 * @param props an optional fetch
 * @param props.fetchWith the fetch the page reads through, instead of the browser's
 */
export function App({ fetchWith }: Readonly<{ fetchWith?: Fetch }>) {
  return (
    <ShellProvider {...(fetchWith === undefined ? {} : { fetchWith })}>
      <ShellFrame page="tickets">
        <TicketsPage />
      </ShellFrame>
    </ShellProvider>
  );
}
