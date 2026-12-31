/** The catalogue of user journeys, `journeys/catalogue.json`. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Journey } from "./journeys.types.ts";

/** The journeys of the checkout at `root`. */
export const catalogueOf = (root: string): readonly Journey[] => (JSON.parse(readFileSync(join(root, "journeys", "catalogue.json"), "utf8")) as { journeys: Journey[] }).journeys;
