/** Test support: what the two `timer-and-rules` test files share. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SHIPPED } from "./janitor-fixture.ts";

export const shipped = (name: string): string => readFileSync(join(SHIPPED, name), "utf8");

export const directives = (text: string): string => text.split("\n").filter((line) => !line.startsWith("#")).join("\n");
