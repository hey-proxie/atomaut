import type { TicketView } from "../api/types.ts";
import { Sections, type SectionsContext } from "./Sections.tsx";
import { sectionsOf } from "./tickets-model.ts";
import type { WorkspaceSearch } from "./use-workspace-search.ts";

/**
 * "3 open tickets elsewhere in the tracker": how many matches the list does not hold.
 * @param count how many matches the list does not hold
 */
export const elsewhereText = (count: number): string => `${count} open ${count === 1 ? "ticket" : "tickets"} elsewhere in the tracker`;

/**
 * The search's matches the list does not hold: open tickets of the whole workspace, whoever holds them and whatever their project, each a row that names its owner and project and
 * can be opened and queued as a listed one can. Its sections are always open, and nothing is drawn when every match is listed already.
 * @param props the results' content
 * @param props.search the workspace search and what it found
 * @param props.listed the tickets the list holds, which are not repeated here
 * @param props.context the sections' settings the list draws its rows with
 */
export function SearchResults({ search, listed, context }: Readonly<{ search: WorkspaceSearch; listed: readonly TicketView[]; context: SectionsContext }>) {
  if (search.searching) return <div role="status" className="filter-note">Searching the tracker…</div>;
  if (search.refusal !== null) return <div role="alert" className="section-empty">The tracker could not be searched: {search.refusal}</div>;
  const outside = unlistedOf(search.results, listed);
  if (outside.length === 0) return null;
  return <ElsewhereSection outside={outside} context={context} />;
}

function unlistedOf(results: readonly TicketView[], listed: readonly TicketView[]): TicketView[] {
  const keys = new Set(listed.map(({ key }) => key));
  return results.filter(({ key }) => !keys.has(key));
}

function ElsewhereSection({ outside, context }: Readonly<{ outside: readonly TicketView[]; context: SectionsContext }>) {
  const sections = sectionsOf(outside, outside, []);
  const always = { ...context, open: new Set(sections.map(({ status }) => status)), toggleSection: () => undefined, row: { ...context.row, showsOwner: true } };
  return (
    <section aria-label="Elsewhere in the tracker" className="search-results">
      <div className="section-label">{elsewhereText(outside.length)}</div>
      <Sections sections={sections} context={always} />
    </section>
  );
}
