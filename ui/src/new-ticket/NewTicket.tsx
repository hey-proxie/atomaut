import type { ConfigView, WritersView } from "../api/types.ts";
import { ErrorState } from "../lifecycle/ErrorState.tsx";
import { useShell } from "../shell/ShellProvider.tsx";
import { NewTicketDialog } from "./NewTicketDialog.tsx";
import { manualOptionsOf } from "./new-ticket-model.ts";
import { RunCard } from "./RunCard.tsx";
import { useNewTicketRequest } from "./use-new-ticket-request.ts";

/**
 * The New ticket request strip and its dialog, for an instance that writes tickets. The page mounts it for as long as it is shown, so the request goes on if the dialog is closed, and
 * the dialog shows where it is when it is opened again. `open` is the page's choice to show the dialog, and `onClose` asks the page to hide it. `paused` names the SSH connection that cannot be
 * reached: nothing is sent to it, and a request kept in the dialog waits until it answers.
 * @param props the strip's inputs.
 * @param props.config the instance's config.
 * @param props.paused the SSH connection that cannot be reached, or null.
 * @param props.open whether the dialog is shown.
 * @param props.onClose asks the page to hide the dialog.
 */
export function NewTicket({ config, paused, open, onClose }: Readonly<{ config: ConfigView; paused: string | null; open: boolean; onClose: () => void }>) {
  const { allTickets, writers } = useShell();
  const request = useNewTicketRequest((view) => learnFiledRun(writers, onClose, view));
  return (
    <>
      {writers.failure === null ? null : <ErrorState refusal={writers.failure} onRetry={writers.retry} onDismiss={writers.dismissFailure} />}
      {writers.runs.filter((run) => run.phase !== "finished").map((run) => <RunCard key={run.id} run={run} readAt={writers.readAt} busy={paused !== null || writers.cached || writers.acting.has(run.id)} onStop={writers.stop} />)}
      {open ? <NewTicketDialog request={request} config={config} paused={paused} options={manualOptionsOf(config, allTickets)} onClose={onClose} /> : null}
    </>
  );
}

function learnFiledRun(writers: ReturnType<typeof useShell>["writers"], onClose: () => void, view: WritersView): void {
  const run = view.runs.at(-1);
  if (run !== undefined) writers.learn(run);
  onClose();
}
