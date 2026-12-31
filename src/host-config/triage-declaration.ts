/**
 * Optional jev triage (#4384): who, if anybody, reads a wake order's cause and says wake, digest or drop. Absent is `{ provider: "none" }`, and so is `"none"`; both are today's behaviour exactly.
 * A leaf: it imports the field readers of `declaration-fields.ts`.
 */
import { HostConfigRefusalError, optionalPath, requiredObject, requiredString } from "./declaration-fields.ts";
import type { JevTriageParts, TriageDeclaration } from "./triage-declaration.types.ts";

const NONE: Readonly<TriageDeclaration> = Object.freeze({ provider: "none" });

/** The providers `triage.provider` may name. `haiku` is refused by name below, not folded into "unknown", so the refusal says where it went. */
const TRIAGE_PROVIDERS: readonly string[] = Object.freeze(["jev", "none"]);
/** The confidence a `jev` provider needs before its label routes an order: the bar #4187 declared, used when `minConfidence` is left out. */
export const DEFAULT_TRIAGE_MIN_CONFIDENCE = 0.9;

/**
 * OPTIONAL JEV TRIAGE (#4384): who, if anybody, reads a wake order's cause and says wake, digest or drop. Absent is `{ provider: "none" }` and so is `"none"`, and
 * both are today's behaviour exactly. A `jev` provider names the file its key is in (`keyPath`, a path and never the key) and the floor under which its answer
 * is ignored. Refused by key name, like `toolVersion`: `haiku` (not built; row B's), any other provider, a `minConfidence` outside 0..1, a `keyPath` that is not a path.
 * @param host the declaration's parsed object
 * @param source the file the value came from
 * @returns the triage declaration
 */
export function readTriage(host: Record<string, unknown>, source: string): Readonly<TriageDeclaration> {
  if (!Object.hasOwn(host, "triage")) return NONE;
  const triage = requiredObject(host.triage, "triage", source);
  const provider = readTriageProvider(triage, source);
  const keyPath = optionalPath({ from: triage, name: "keyPath", at: "triage.", source });
  const minConfidence = readMinConfidence(triage, source);
  return provider === "none" ? NONE : jevTriage({ keyPath, minConfidence, source });
}

function jevTriage({ keyPath, minConfidence, source }: JevTriageParts): Readonly<TriageDeclaration> {
  if (keyPath === undefined) throw new HostConfigRefusalError("triage.keyPath", "it is missing; a `jev` provider needs the file its key is in", { source });
  return Object.freeze({ provider: "jev", keyPath, minConfidence });
}

/**
 * @param triage the `triage` block
 * @param source the file the value came from
 * @returns the provider the block names, one this reader builds
 */
function readTriageProvider(triage: Record<string, unknown>, source: string): string {
  const provider = requiredString({ from: triage, name: "provider", at: "triage.", source });
  if (provider === "haiku") {
    throw new HostConfigRefusalError("triage.provider", "`haiku` is not built; the Haiku triage is row B's, if #4187 says it earns one", { source });
  }
  if (!TRIAGE_PROVIDERS.includes(provider)) {
    throw new HostConfigRefusalError("triage.provider", `it must be one of ${TRIAGE_PROVIDERS.join(", ")}, not ${JSON.stringify(provider)}`, { source });
  }
  return provider;
}

/**
 * @param triage the `triage` block
 * @param source the file the value came from
 * @returns the confidence, from 0 to 1
 */
function readMinConfidence(triage: Record<string, unknown>, source: string): number {
  if (!Object.hasOwn(triage, "minConfidence")) return DEFAULT_TRIAGE_MIN_CONFIDENCE;
  const value = triage.minConfidence;
  const isConfidenceRefused = typeof value !== "number" || !(value >= 0 && value <= 1);
  if (isConfidenceRefused) {
    throw new HostConfigRefusalError("triage.minConfidence", `it must be a number from 0 to 1, not ${JSON.stringify(value)}`, { source });
  }
  return value;
}
