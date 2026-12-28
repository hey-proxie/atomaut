import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { PNG } from "pngjs";

import { compareWithBaseline, DIFFERENCE_THRESHOLD, differingShare } from "./baselines.ts";

/** A PNG `width` by `height`, grey, with the first `marked` pixels white. */
function png(width: number, height: number, marked = 0): Buffer {
  const image = new PNG({ width, height });
  for (let index = 0; index < width * height; index += 1) {
    const value = index < marked ? 255 : 40;
    image.data.set([value, value, value, 255], index * 4);
  }
  return PNG.sync.write(image);
}

const LINUX = { platform: "linux", update: false } as const;

describe("the baseline comparison (ADR 0018)", () => {
  let directory: string;
  beforeEach(() => { directory = mkdtempSync(join(tmpdir(), "baselines-")); });
  afterEach(() => { rmSync(directory, { recursive: true, force: true }); });

  it("writes the baseline with UPDATE_CAPTURES on Linux, and then matches it", () => {
    expect(compareWithBaseline("a.png", png(10, 10), { mode: { platform: "linux", update: true }, directory })).toEqual({ kind: "written" });
    expect(readFileSync(join(directory, "a.png"))).toEqual(png(10, 10));
    expect(compareWithBaseline("a.png", png(10, 10), { mode: LINUX, directory })).toEqual({ kind: "matched", share: 0 });
  });

  it("fails a capture that differs beyond the threshold, naming the share", () => {
    compareWithBaseline("a.png", png(10, 10), { mode: { platform: "linux", update: true }, directory });
    expect(() => compareWithBaseline("a.png", png(10, 10, 5), { mode: LINUX, directory })).toThrow("a.png differs from its baseline in 5.00% of its pixels, over the 0.5% allowed");
  });

  it("passes a capture within the threshold", () => {
    compareWithBaseline("a.png", png(100, 100), { mode: { platform: "linux", update: true }, directory });
    const outcome = compareWithBaseline("a.png", png(100, 100, 20), { mode: LINUX, directory });
    expect(outcome).toEqual({ kind: "matched", share: 0.002 });
    expect(0.002).toBeLessThan(DIFFERENCE_THRESHOLD);
  });

  it("fails a capture of another size", () => {
    expect(differingShare(png(10, 10), png(10, 11))).toBe(1);
  });

  it("fails a capture with no baseline, naming the command that makes it", () => {
    expect(() => compareWithBaseline("none.png", png(4, 4), { mode: LINUX, directory })).toThrow("run the page checks with UPDATE_CAPTURES=1 on Linux");
  });

  it("is skipped on macOS with a printed note, and writes nothing there even when asked", () => {
    const outcome = compareWithBaseline("a.png", png(10, 10), { mode: { platform: "darwin", update: true }, directory });
    expect(outcome).toEqual({ kind: "skipped", note: "a.png: the pixel comparison is skipped on darwin; baselines are made and compared on Linux only (ADR 0018)" });
    expect(() => readFileSync(join(directory, "a.png"))).toThrow();
  });
});
