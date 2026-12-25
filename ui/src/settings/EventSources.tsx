import type { SourceName, EventSourceRow } from "../../../src/ticket-mode/change-hints/event-source.ts";
import { usePoll } from "../api/use-poll.ts";
import type { PollView } from "../api/use-poll.types.ts";
import { useShell } from "../shell/ShellProvider.tsx";

const SOURCE_WORDS: Readonly<Record<SourceName, string>> = { webhook: "Webhook", "gh-listen": "gh listen", poll: "Polling" };

type Read = Readonly<{ eventSources?: readonly EventSourceRow[] | null }>;

/** "GitHub changes" on the Machine page (HEY-287): how the board learns of changes in each repository of `clones`, and why. It has no controls: the source is set in the host file. */
export function EventSources() {
  const { client, connection } = useShell();
  const read = usePoll<Read>(client.health, { connection, isEmpty: () => false });
  return (
    <section aria-labelledby="h-event-sources" className="settings-section">
      <h3 id="h-event-sources" className="settings-section-title">GitHub changes</h3>
      <div className="settings-card">
        <Rows read={read} />
      </div>
    </section>
  );
}

/** The rows `read` gave, or the one sentence that stands for them: still reading, not readable (an instance from before them sends none), or no repository. */
function Rows({ read }: Readonly<{ read: PollView<Read> }>) {
  const rows = read.data?.eventSources;
  if (read.state === "loading") return <Sentence>Reading the event sources…</Sentence>;
  if (rows === undefined || rows === null) return <Sentence>The event sources could not be read.</Sentence>;
  if (rows.length === 0) return <Sentence>No repositories are set up on this machine.</Sentence>;
  return rows.map((row) => <Row key={row.repository} row={row} />);
}

/** One repository's `row`: its name, then its source in words and why. */
function Row({ row }: Readonly<{ row: EventSourceRow }>) {
  return (
    <div className="settings-card-row">
      <div>
        <span className="settings-label settings-label-block">{row.repository}</span>
        <span className="settings-section-words">{SOURCE_WORDS[row.source]}: {row.reason}</span>
      </div>
    </div>
  );
}

function Sentence({ children }: Readonly<{ children: string }>) {
  return (
    <div className="settings-card-row">
      <span className="settings-section-words">{children}</span>
    </div>
  );
}
