/**
 * The program the real hc runs in Claude's place (HEY-698): `node <this> <folder> <turn file> <name> [argument...]`. It notes what it was started with,
 * logs every byte typed at it, draws what `<folder>/screen` holds and says it is idle in the run's turn file, as the run's hooks will.
 */
import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

const [folder = "", turnFile = "", name = "", ...programArguments] = process.argv.slice(2);
const LOOK_MS = 25;
const CSI = `${String.fromCodePoint(27)}[`;
const at = (file: string): string => path.join(folder, file);
const shown = { screen: "" };

function write(file: string, text: string): void {
  writeFileSync(`${file}.new`, text);
  renameSync(`${file}.new`, file);
}

function draw(): void {
  const next = drawn();
  if (next === shown.screen) return;
  shown.screen = next;
  process.stdout.write(`${CSI}2J${CSI}3J${CSI}H${next.replaceAll("\n", "\r\n")}`);
}

function drawn(): string {
  try {
    return readFileSync(at("screen"), "utf8");
  } catch {
    return "";
  }
}

writeFileSync(at("input"), "");
process.stdin.setRawMode(true);
process.stdin.on("data", (bytes) => appendFileSync(at("input"), bytes));
write(at("report.json"), JSON.stringify({ env: process.env, argv: programArguments, cwd: process.cwd(), columns: process.stdout.columns, rows: process.stdout.rows }));
process.stdout.write(`${CSI}?2004h`);
setInterval(draw, LOOK_MS);
mkdirSync(path.dirname(turnFile), { recursive: true });
write(turnFile, JSON.stringify({ state: "idle", session: `session-${name}`, at: Date.now(), promptedAt: null }));
