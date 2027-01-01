/**
 * The scorings of the cases as one table, in JSON and in Markdown. It is made to be published, so a row holds only keys, numbers, reasons and the names of public tests. PURE.
 */
import type { SetAside, SetAsideKind } from "../run/scoring/scoring.types.ts";
import type { Need, Published, Row, Table } from "./calibrate.types.ts";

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

const NAMED: readonly (readonly [Need, RegExp])[] = [["cgroup", /cgroup|systemd/i], ["suite-slots", /suite[ -]?slot/i], ["herdr", /herdr/i]];

/** The heading of each group of the list. Each says what the error line holds and no more. */
const HEADINGS: Readonly<Record<Need | "no-line", string>> = {
  cgroup: "The error line names a cgroup or systemd",
  "suite-slots": "The error line names the suite slots",
  herdr: "The error line names herdr",
  "not-named": "The error line names none of these",
  "no-line": "No error line (a skipped test has none)",
};

/** The set-aside `test` as it is published. Its error line stays with the case. */
export function published(test: SetAside): Published {
  const { file, title, kind, error } = test;
  const need = error === undefined ? undefined : NAMED.find(([, words]) => words.test(error))?.[0] ?? "not-named";
  return { file, title, kind, ...(need !== undefined && { need }) };
}

const testLine = ({ file, title, kind }: Published): string => `- \`${file}\`${title === "" ? " (the whole file)" : `: ${title}`} (${KINDS[kind]})`;

/** Each set-aside test of the `rows` once, with its cases: in groups by what its error line names, when any line was kept, else as one list. */
export function setAsideList({ rows }: Table): string {
  const isKept = rows.some(({ setAside }) => setAside.some(({ need }) => need !== undefined));
  return isKept ? groupsOf(rows) : listOf(rows);
}

function groupsOf(rows: readonly Row[]): string {
  const groups = Object.entries(HEADINGS).map(([group, heading]) => {
    const list = listOf(rows.map((row) => ({ ...row, setAside: row.setAside.filter(({ need }) => (need ?? "no-line") === group) })));
    return list === "" ? "" : `### ${heading}\n\n${list}`;
  });
  return groups.filter((group) => group !== "").join("\n\n");
}

/** Each set-aside test of the `rows` once, by its path and title, with the cases it was set aside in. */
function listOf(rows: readonly Row[]): string {
  const tickets = new Map<string, string[]>();
  for (const { ticket, setAside } of rows) {
    const listed = setAside.map(testLine);
    for (const line of listed) tickets.set(line, [...(tickets.get(line) ?? []), ticket]);
  }
  const lines = [...tickets].toSorted(([a], [b]) => a.localeCompare(b));
  return lines.map(([line, each]) => `${line}: ${each.join(", ")}`).join("\n");
}
