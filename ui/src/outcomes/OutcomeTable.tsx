import { COLUMN_HEADINGS, COLUMNS, figureOf, isSameChoice } from "./outcomes-model.ts";
import type { FigureProps, OutcomeBodyProps, OutcomeGridProps, OutcomeHeadProps, OutcomeRowProps, TableProps } from "./OutcomeTable.types.ts";

/**
 * One table of groups: a row per group, a column per figure. A table whose groups overlap says its rows are not to be added up.
 * @param props what the table draws
 * @param props.view the outcomes the table is read from
 * @param props.table the table to draw
 * @param props.table.field the field of the outcomes the table reads
 * @param props.table.heading the table's heading
 * @param props.table.groupHeading the heading of the group column
 * @param props.table.overlaps whether the groups overlap
 * @param props.choice the figure chosen, or null
 * @param props.onChoose called with the figure a person presses
 */
export function OutcomeTable({ view, table: { field, heading, groupHeading, overlaps }, choice, onChoose }: TableProps) {
  const id = `outcomes-${field}`;
  return (
    <section className="outcomes-section" aria-labelledby={id}>
      <h2 className="outcomes-section-title" id={id}>{heading}</h2>
      {overlaps ? <p className="outcomes-section-words">A run with more than one is counted in each, so the rows do not add up to the window.</p> : null}
      <OutcomeGrid view={view} field={field} groupHeading={groupHeading} choice={choice} onChoose={onChoose} />
    </section>
  );
}

function OutcomeGrid({ view, field, groupHeading, choice, onChoose }: OutcomeGridProps) {
  return (
    <div className="outcomes-scroll">
      <table className="outcomes-table">
        <OutcomeHead groupHeading={groupHeading} />
        <OutcomeBody view={view} field={field} choice={choice} onChoose={onChoose} />
      </table>
    </div>
  );
}

function OutcomeHead({ groupHeading }: OutcomeHeadProps) {
  return (
    <thead>
      <tr>
        <th scope="col">{groupHeading}</th>
        {COLUMNS.map((column) => <th key={column} scope="col" className="outcomes-number">{COLUMN_HEADINGS[column]}</th>)}
      </tr>
    </thead>
  );
}

function OutcomeBody({ view, field, choice, onChoose }: OutcomeBodyProps) {
  return (
    <tbody>
      {view[field].map((group) => <OutcomeRow key={group.key} view={view} field={field} group={group} choice={choice} onChoose={onChoose} />)}
    </tbody>
  );
}

function OutcomeRow({ view, field, group, choice, onChoose }: OutcomeRowProps) {
  return (
    <tr>
      <th scope="row">{group.key}</th>
      {COLUMNS.map((column) => <FigureCell key={column} group={group} column={column} pricedAt={view.pricedAt} chosen={isSameChoice(choice, { table: field, key: group.key, column })} onChoose={() => onChoose({ table: field, key: group.key, column })} />)}
    </tr>
  );
}

/**
 * One figure: a button that lists the runs behind it below the tables, or a dash with nothing behind it. Its accessible name is the figure in full, with its group.
 * @param props what the figure is
 * @param props.group the group the figure belongs to
 * @param props.column the column the figure is in
 * @param props.pricedAt when the figures were priced
 * @param props.chosen whether this figure is the one chosen
 * @param props.onChoose called when the figure is pressed
 */
function FigureCell({ group, column, pricedAt, chosen, onChoose }: FigureProps) {
  const figure = figureOf(group, column, pricedAt);
  return (
    <td className={`outcomes-figure outcomes-figure-${column}`}>
      {figure.runs.length === 0 ? (
        <span title={figure.full}>{figure.text}</span>
      ) : (
        <button type="button" className="outcomes-link" aria-pressed={chosen} aria-label={`${group.key}, ${COLUMN_HEADINGS[column]}: ${figure.full}`} title={figure.full} onClick={onChoose}>{figure.text}</button>
      )}
    </td>
  );
}
