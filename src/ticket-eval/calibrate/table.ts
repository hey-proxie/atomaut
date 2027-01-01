/**
 * The scorings of the cases as one table, in JSON and in Markdown. It is made to be published, so a row holds only keys, numbers, reasons and the names of public tests. PURE.
 */
import type { SetAsideKind } from "../run/scoring.types.ts";
import type { SetAside } from "../run/scoring.types.ts";
import type { Row, Table } from "./calibrate.types.ts";

const KINDS: Readonly<Record<SetAsideKind, string>> = { failed: "failed on the merged solution", skipped: "skipped", unsteady: "unsteady" };

export function tableOf(rows: readonly Row[], { measuredAt, node }: Pick<Table, "measuredAt" | "node">): Table {
  const setAside = rows.reduce((sum, row) => sum + row.setAside.length, 0);
  return { version: 1, measuredAt, node, cases: rows.length, scorable: rows.filter(({ scorable }) => scorable).length, setAside, rows };
}

export const renderTable = (table: Table): string => `${totalsLine(table)}\n\n${caseTable(table)}\n\n## Tests set aside\n\n${setAsideList(table)}\n`;

/** The sentence that says of the `table` how many cases are scorable and how many tests were set aside, and why. */
export function totalsLine(table: Table): string {
  const all = table.rows.flatMap((row) => row.setAside);
  const kinds = Object.entries(KINDS).map(([kind, words]) => `${all.filter((test) => test.kind === kind).length} ${words}`);
  return `${table.scorable} of ${table.cases} cases are scorable. ${table.setAside} tests were set aside: ${kinds.join(", ")}.`;
}

const cellOf = (text: string): string => text.replaceAll("|", String.raw`\|`);

const rowLine = ({ ticket, pullRequest, set, scorable, reason, merged, base, targets, guards, setAside }: Row): string => [
  "", ticket, pullRequest === null ? "?" : `#${pullRequest}`, set, scorable ? "yes" : `no: ${cellOf(reason ?? "")}`, merged ?? "-", base ?? "-", targets, guards, setAside.length, "",
].join(" | ").trim();

/** One row for each of the `rows`. */
export const caseTable = ({ rows }: Table): string => [
  "| Ticket | Pull request | Set | Scorable | Merged solution | Untouched base | Targets | Guards | Set aside |",
  "|---|---|---|---|---|---|---|---|---|",
  ...rows.map(rowLine),
].join("\n");

const testLine = ({ file, title, kind }: SetAside): string => `- \`${file}\`${title === "" ? " (the whole file)" : `: ${title}`} (${KINDS[kind]})`;

/** Each set-aside test of the `rows` once, by its path and title, with the cases it was set aside in. */
export function setAsideList({ rows }: Table): string {
  const tickets = new Map<string, string[]>();
  for (const { ticket, setAside } of rows) {
    for (const line of setAside.map(testLine)) tickets.set(line, [...(tickets.get(line) ?? []), ticket]);
  }
  const lines = [...tickets].toSorted(([a], [b]) => a.localeCompare(b));
  return lines.map(([line, each]) => `${line}: ${each.join(", ")}`).join("\n");
}
