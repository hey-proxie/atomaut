/** Download the pinned `hc`, check its sum before anything is unpacked, and unpack it into the folder given. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import type { FetchSteps } from "./index.types.ts";
import { HC_SHA256, hcArchiveUrl, hcTarget } from "./pin.ts";

const DOWNLOAD_LIMIT = 60_000;
export const OWN_STEPS: FetchSteps = { download, unpack };

/** The path of the pinned binary, now in `folder`; `steps` are how it is downloaded and unpacked. */
export async function fetchPinnedHc(folder: string, steps: FetchSteps = OWN_STEPS): Promise<string> {
  const target = hcTarget(process.platform, process.arch);
  const bytes = await steps.download(hcArchiveUrl(target));
  assertPinned(bytes, target);
  const archive = path.join(folder, "hc.tar.gz");
  writeFileSync(archive, bytes);
  steps.unpack(archive, folder);
  rmSync(archive);
  return path.join(folder, "herdr-core");
}

async function download(url: string): Promise<Uint8Array> {
  const response = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_LIMIT) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

function unpack(archive: string, folder: string): void {
  execFileSync("tar", ["-xzf", archive, "-C", folder]);
}

export function assertPinned(bytes: Uint8Array, target: string): void {
  const sum = createHash("sha256").update(bytes).digest("hex");
  if (sum !== HC_SHA256[target]) throw new Error(`hc's sha256 is ${sum}, not the pinned ${HC_SHA256[target]}: nothing was unpacked`);
}
