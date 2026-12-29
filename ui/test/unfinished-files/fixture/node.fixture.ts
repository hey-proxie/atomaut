import { writeFileSync } from "node:fs";

it("never ends", async () => {
  writeFileSync(process.env.UNFINISHED_STARTED ?? "", "");
  await new Promise(() => undefined);
}, 0);
