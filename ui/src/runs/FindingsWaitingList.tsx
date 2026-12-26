import { ExtraGroup, GroupHeading } from "./ExtraGroup.tsx";
import { metaOf, sectionsOf } from "./filings-model.ts";
import type { HeldFilingGroupProps, HeldFilingRowProps, HeldFilingSectionProps } from "./FindingsWaitingList.types.ts";
import { useFilings } from "./use-filings.ts";

/**
 * One held filing: its title, and why it is held, who found it and the others like it.
 * @param props what the row is given
 * @param props.row the held filings that say one thing
 */
const Row = ({ row }: HeldFilingRowProps) => (
  <div className="runs-extra-row">
    <div className="run-title">{row.title}</div>
    <div className="run-meta">{metaOf(row)}</div>
  </div>
);

/**
 * A heading over the rows of one section, or nothing for a section with none.
 * @param props what the section is given
 * @param props.label the section's heading
 * @param props.rows the section's rows
 */
const Section = ({ label, rows }: HeldFilingSectionProps) =>
  rows.length === 0 ? null : (
    <>
      <GroupHeading label={label} />
      {rows.map((row) => <Row key={row.id} row={row} />)}
    </>
  );

/**
 * The filings the board holds back (HEY-160), under the After-merge checks, one row for each group of the same defect: "Needs you" over those held for an escalation item, "Findings waiting" over the rest, which the board files
 * on a later day or a person releases. A group with no rows is not drawn, and nothing is drawn when none is held. The list only shows them: the MCP tools it names act on them. A read that failed is one line saying so.
 */
export function FindingsWaitingList() {
  const { groups, unreadable } = useFilings();
  const { needsYou, waiting } = sectionsOf(groups);
  return (
    <>
      {unreadable === null ? null : <div role="alert" className="run-meta after-merge-refused">The held filings could not be read: {unreadable}</div>}
      {needsYou.length + waiting.length === 0 ? null : <Held needsYou={needsYou} waiting={waiting} />}
    </>
  );
}

/**
 * The group of held filings: its two sections, and the line that says which tools act on them.
 * @param props what the group is given
 * @param props.needsYou the rows held for an escalation item
 * @param props.waiting the rows that wait
 */
const Held = ({ needsYou, waiting }: HeldFilingGroupProps) => (
  <ExtraGroup label="Held filings" count={needsYou.length + waiting.length}>
    <Section label="Needs you" rows={needsYou} />
    <Section label="Findings waiting" rows={waiting} />
    <div className="runs-extra-row run-meta">filing_release, filing_dismiss and filing_merge in atomaut mcp act on these</div>
  </ExtraGroup>
);
