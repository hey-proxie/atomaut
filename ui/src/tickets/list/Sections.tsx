import { FoldChevron, StatusIcon } from "../icons.tsx";
import { pickableIn } from "../tickets-model.ts";
import type { Section } from "../tickets-model.types.ts";
import type { FoldButtonProps, SectionHeadProps, SectionProps, SectionsProps } from "./Sections.types.ts";
import { TicketTree } from "./TicketRow.tsx";

/**
 * "Showing 12 of 25 backlog tickets": how many the filters keep of what the project holds in the status.
 * @param section the status's section
 */
export const footerText = (section: Section): string => `Showing ${section.shown} of ${section.total} ${section.status.toLowerCase()} tickets`;

/**
 * The list: one section per status.
 * @param props the list's props
 * @param props.sections the sections, one per status
 * @param props.context what the page gives each section
 */
export function Sections({ sections, context }: SectionsProps) {
  return (
    <>
      {sections.map((section) => <SectionView key={section.status} section={section} context={context} />)}
    </>
  );
}

/**
 * One status of the list: its header, then, while it is open, its tickets as a tree (or "No tickets match this filter.") and the count of what is shown.
 * @param props the section's props
 * @param props.section the status's section
 * @param props.context what the page gives the section
 */
export function SectionView({ section, context }: SectionProps) {
  const open = context.open.has(section.status);
  return (
    <section aria-label={section.status} className={context.row.paused ? "ticket-section ticket-section-paused" : "ticket-section"}>
      <SectionHead section={section} open={open} context={context} />
      {open ? <SectionContents section={section} context={context} /> : null}
    </section>
  );
}

function SectionContents({ section, context }: SectionProps) {
  return (
    <>
      {section.nodes.map((node) => <TicketTree key={node.ticket.key} node={node} depth={0} context={context.row} />)}
      {section.nodes.length === 0 ? <div className="section-empty">No tickets match this filter.</div> : null}
      <div className="section-foot">{footerText(section)}</div>
    </>
  );
}

/**
 * The header of a section: its collapse button, Select all shown, the status icon, the status and how many tickets the project holds in it.
 * @param props the header's props
 * @param props.section the status's section
 * @param props.open whether the section is open
 * @param props.context what the page gives the section
 */
function SectionHead({ section, open, context }: SectionHeadProps) {
  const { status, total } = section;
  return (
    <div className="section-head">
      <FoldButton status={status} open={open} context={context} />
      <SelectAllShown section={section} context={context} />
      <StatusIcon status={status} />
      <span className="section-name">{status}</span>
      <span className="section-count">{total}</span>
    </div>
  );
}

function FoldButton({ status, open, context }: FoldButtonProps) {
  return (
    <button type="button" className="fold-button" aria-label={`${open ? "Collapse" : "Expand"} ${status}`} aria-expanded={open} onClick={() => context.toggleSection(status)}>
      <FoldChevron open={open} />
    </button>
  );
}

function SelectAllShown({ section, context }: SectionProps) {
  const pickable = pickableIn(section, context.queue).map(({ key }) => key);
  const all = pickable.length > 0 && pickable.every((key) => context.row.selected.has(key));
  return (
    <label className="row-check">
      <input type="checkbox" aria-label={`Select all shown in ${section.status}`} checked={all} disabled={pickable.length === 0 || context.row.paused} onChange={(event) => (event.target.checked ? context.row.pick(pickable) : context.row.unpick(pickable))} />
    </label>
  );
}
