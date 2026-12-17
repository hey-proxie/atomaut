import { ExtraGroup, GroupHeading } from "./ExtraGroup.tsx";
import { type FilingRow, metaOf, sectionsOf } from "./filings-model.ts";
import { useFilings } from "./use-filings.ts";

/** One held filing: its title, and why it is held, who found it and the others like it. */
const Row = ({ row }: Readonly<{ row: FilingRow }>) => (
  <div className="runs-extra-row">
    <div className="run-title">{row.title}</div>
    <div className="run-meta">{metaOf(row)}</div>
  </div>
);

/**
 * The filings the board holds back (HEY-160), under the After-merge checks, one row for each group of the same defect: "Needs you" over those held for an escalation item, "Findings waiting" over the rest, which the board files
 * on a later day or a person releases. A group with no rows is not drawn, and nothing is drawn when none is held. The list only shows them: the MCP tools it names act on them. A read that failed is one line saying so.
 */
export function FindingsWaitingList() {
  const { groups, unreadable } = useFilings();
  const { needsYou, waiting } = sectionsOf(groups);
  const count = needsYou.length + waiting.length;
  return (
    <>
      {unreadable === null ? null : <div role="alert" className="run-meta after-merge-refused">The held filings could not be read: {unreadable}</div>}
      {count === 0 ? null : (
        <ExtraGroup label="Held filings" count={count}>
          {needsYou.length === 0 ? null : <GroupHeading label="Needs you" />}
          {needsYou.map((row) => <Row key={row.id} row={row} />)}
          {waiting.length === 0 ? null : <GroupHeading label="Findings waiting" />}
          {waiting.map((row) => <Row key={row.id} row={row} />)}
          <div className="runs-extra-row run-meta">filing_release, filing_dismiss and filing_merge in agent-org mcp act on these</div>
        </ExtraGroup>
      )}
    </>
  );
}
