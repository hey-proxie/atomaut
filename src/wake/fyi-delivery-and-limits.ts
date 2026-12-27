import type { SpareInstance } from "./exit-and-limits.types.ts";
import { readFileSync } from "node:fs";

export function readSpareRegistry(path: string, read: typeof readFileSync = readFileSync): Record<string, SpareInstance> {
  try {
    return JSON.parse(String(read(path, "utf8")));
  } catch (error) {
    if ((error as any)?.code === "ENOENT") return {};
    throw error;
  }
}
