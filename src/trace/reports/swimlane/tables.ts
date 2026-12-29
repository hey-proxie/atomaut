/**
 * The tables and the list under the picture, which say in words what it draws.
 */
import type { waterfall } from "../../waterfall/waterfall.ts";
import { duration } from "../../waterfall/waterfall.ts";
import { clock, COST_DECIMALS, esc } from "./figure-text.ts";
import { byTime } from "./row-model.ts";
import type { Bar, Repeat, SwimlaneModel, WaitSegment } from "./row-model.types.ts";

const barRow = (bar: Bar) => `<tr><td>${esc(bar.lane)}</td><td>${bar.kind}</td><td>${clock(bar.from)}</td><td>${bar.to > bar.from ? duration(bar.to - bar.from) : "tick"}</td>`
  + `<td class="num">${bar.kind === "turn" ? (typeof bar.costUsd === "number" ? `$${bar.costUsd.toFixed(COST_DECIMALS)}` : "$?") : ""}</td><td>${esc(bar.cause ?? "")}</td><td>${esc(bar.model ?? "")}</td>`
  + `<td>${esc(bar.text)}${bar.repeat ? ` <span class="red">REPEAT: ${esc(bar.repeat.kind)}</span>` : ""}</td></tr>`;

const waitRow = (wait: WaitSegment) => `<tr><td>${esc(wait.lane)}</td><td>${clock(wait.from)}-${clock(wait.to)}</td><td>${duration(wait.to - wait.from)}</td><td>${esc(wait.source)}</td>`
  + `<td>${wait.inferred ? '<span class="inferred-mark">INFERRED</span> ' : ""}${esc(wait.text)}${wait.evidence.length > 0 ? `<br><small>${wait.evidence.map(esc).join("; ")}</small>` : ""}</td></tr>`;

const repeatRow = (repeat: Repeat) => `<li><span class="red">${esc(repeat.kind)}</span> at ${clock(repeat.at)} (${esc(repeat.phase)}): ${esc(repeat.summary)}</li>`;

export function waitsSection(model: SwimlaneModel): string {
  return `<h2>Waits</h2><table><thead><tr><th>lane</th><th>from-to</th><th>for</th><th>source</th><th>what was waited on</th></tr></thead><tbody>${model.waits.toSorted(byTime).map(waitRow).join("") || '<tr><td colspan="5">none recorded</td></tr>'}</tbody></table>`;
}

export function repeatsSection(wf: ReturnType<typeof waterfall>): string {
  return `<h2>Repeats</h2>${wf.repeats.length > 0 ? `<ul>${wf.repeats.map(repeatRow).join("")}</ul>` : "<p>none</p>"}`;
}

export function barsSection(model: SwimlaneModel): string {
  return `<h2>Every bar</h2><table><thead><tr><th>lane</th><th>kind</th><th>at</th><th>for</th><th>cost</th><th>cause</th><th>model</th><th>what</th></tr></thead><tbody>${model.bars.toSorted(byTime).map(barRow).join("")}</tbody></table>`;
}
