import type { CiWeeksView } from "../../api/types.ts";
import { usePoll } from "../../api/use-poll.ts";
import { useShell } from "../../shell/ShellProvider.tsx";

/**
 * The weekly CI totals (HEY-26), read from `/api/ci-weeks` as the shell polls its other reads. It is null until a read made now has answered; a read that failed is answered as unreadable, with the failure's sentence, so
 * it never looks like a board that recorded nothing.
 */
export function useCiWeeks(): CiWeeksView | null {
  const { client, connection } = useShell();
  const weeks = usePoll(client.ciWeeks, { connection, isEmpty: () => false });
  if (weeks.refusal !== null) return { unreadable: weeks.refusal };
  return weeks.state === "ready" && !weeks.cached ? weeks.data : null;
}
