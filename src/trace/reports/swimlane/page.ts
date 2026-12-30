/**
 * The swimlane as one self-contained HTML page: its heading, legend, picture, tables and footnote.
 */
import { duration } from "../../waterfall/waterfall.ts";
import { COST_DECIMALS, esc, stamp } from "./figure-text.ts";
import type { Page } from "./page.types.ts";
import type { SwimlaneModel } from "./row-model.types.ts";
import { COST_STEPS, svgOf } from "./svg.ts";
import { barsSection, repeatsSection, waitsSection } from "./tables.ts";

const STYLE = `
:root{color-scheme:light dark;--bg:#fff;--fg:#1b1f24;--muted:#57606a;--band:#f6f8fa;--band2:#eef1f4;--grid:#d0d7de;--bar:#9fb4cf;--cost1:#cfe3f5;--cost2:#9ec5ea;--cost3:#5f9fd6;--cost4:#2f6fb0;--cost5:#123e73;--costtext:#0b1a2b;--unpriced:#b9bfc7;--ci:#a8d5ba;--queue:#e9c98d;--tick:#59636e;--repeat:#d1242f;--hatch:#8a5a00;--hatchbg:#fff4d6;--infer:#6639ba}
@media (prefers-color-scheme:dark){:root{--bg:#0d1117;--fg:#e6edf3;--muted:#9aa5b1;--band:#151b23;--band2:#1b222c;--grid:#30363d;--bar:#4a6385;--cost1:#25415f;--cost2:#2f5d8e;--cost3:#3f7fbf;--cost4:#6aa5de;--cost5:#a9d0f5;--costtext:#fff;--unpriced:#4b525b;--ci:#2c5a40;--queue:#6b5420;--tick:#9aa5b1;--repeat:#ff6b72;--hatch:#d9a441;--hatchbg:#2a2210;--infer:#b392f0}}
body{margin:0;padding:16px 20px;background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,sans-serif}
h1{font-size:20px;margin:0 0 4px}h2{font-size:16px;margin:24px 0 6px}.sub{color:var(--muted);margin:0 0 12px}
.scroll{overflow-x:auto;border:1px solid var(--grid)}svg{display:block;font:11px system-ui,sans-serif}
.band{fill:var(--band)}.band.alt{fill:var(--band2)}.lanename{fill:var(--fg);font-weight:600;font-size:12px}.grid{stroke:var(--grid);stroke-width:1}.tick{fill:var(--muted)}
.bar rect{stroke:var(--bg);stroke-width:1}.bar text{fill:var(--costtext);pointer-events:none}
.bar.turn rect{fill:var(--unpriced)}.cost1 rect{fill:var(--cost1)}.cost2 rect{fill:var(--cost2)}.cost3 rect{fill:var(--cost3)}.cost4 rect{fill:var(--cost4)}.cost5 rect{fill:var(--cost5)}
.cost4 text,.cost5 text{fill:#fff}.bar.ci rect{fill:var(--ci)}.bar.queue rect{fill:var(--queue)}.bar.order rect,.bar.review rect,.bar.compaction rect{fill:var(--tick)}
.bar.repeat rect{stroke:var(--repeat);stroke-width:3}
.hatchbg{fill:var(--hatchbg)}.hatchline{stroke:var(--hatch);stroke-width:3}.wait rect{stroke:var(--hatch);stroke-width:1}.wait.inferred rect{stroke:var(--infer);stroke-dasharray:4 2;stroke-width:2}
.waittext{fill:var(--fg);font-style:italic}.arrow{stroke:var(--fg);stroke-width:1.2;opacity:.75}.headfill{fill:var(--fg)}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{border:1px solid var(--grid);padding:3px 6px;text-align:left;vertical-align:top}th{background:var(--band)}
td.num{text-align:right;font-variant-numeric:tabular-nums}.red{color:var(--repeat);font-weight:600}.inferred-mark{color:var(--infer);font-weight:600}
.legend span{display:inline-block;margin-right:14px}.sw{display:inline-block;width:14px;height:14px;vertical-align:-2px;margin-right:4px;border:1px solid var(--grid)}
`;

export function pageOf(page: Page): string {
  return `${headOf(page.title)}
${subtitleOf(page)}
${legendOf(page.dearest)}
<div class="scroll">${svgOf({ layout: page.layout, axis: page.axis, arrows: page.model.arrows, dearest: page.dearest })}</div>
${waitsSection(page.model)}
${repeatsSection(page.wf)}
${barsSection(page.model)}
${footnoteOf(page.model)}
</body></html>
`;
}

function headOf(title: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Swimlane ${esc(title)}</title><style>${STYLE}</style></head>
<body><h1>Swimlane: ${esc(title)}</h1>`;
}

function subtitleOf({ axis, wf, model, now }: Page): string {
  const turns = model.bars.filter((bar) => bar.kind === "turn");
  return `<p class="sub">${axis.empty ? "No record in the store names this row: nothing to draw (widen --since)." : `${stamp(axis.start)} to ${wf.open ? "OPEN" : stamp(axis.end)} UTC, ${duration(axis.end - axis.start)} wall-clock; ${turns.length} turns, ${model.waits.length} waits, ${model.arrows.length} orders joined to the turn they woke, ${wf.repeats.length} repeats. Read ${stamp(now)}Z.`}</p>`;
}

function footnoteOf(model: SwimlaneModel): string {
  const unlaned = [...model.unlaned].map(([session, count]) => `${session} (${count})`);
  return `<p class="sub">${unlaned.length > 0 ? `Turns by sessions that have no lane here, not drawn: ${esc(unlaned.join(", "))}. ` : ""}A turn's span is the store's INFERRED model time before its end; a long tool call is in no turn's span, and a wait with no record is not drawn. Cost is the store's own $ per turn; a turn with no price is "$?", never zero. Times are UTC.</p>`;
}

function legendOf(dearest: number) {
  const cost = (step: number) => `<span><i class="sw" style="background:var(--cost${step})"></i>${step === 1 ? "cheapest" : (step === COST_STEPS ? `dearest${dearest > 0 ? ` ($${dearest.toFixed(COST_DECIMALS)})` : ""}` : "")}</span>`;
  return `<p class="legend"><span>Turn colour = $ per turn, in ${COST_STEPS} steps up to the dearest turn in this row:</span>${[1, 2, 3, 4, 5].map(cost).join("")}<span><i class="sw" style="background:var(--unpriced)"></i>no price ($?)</span>`
    + `<span><i class="sw" style="background:var(--hatchbg);border-color:var(--hatch)"></i>hatched = WAITING (named in the segment)</span><span><i class="sw" style="border-color:var(--infer);border-style:dashed"></i>dashed = INFERRED wait</span>`
    + `<span><i class="sw" style="border:3px solid var(--repeat)"></i>red outline = a REPEAT</span><span>&rarr; arrow = an order and the turn it woke</span></p>`;
}
