/** `board-fixture.ts` leaves no save of the queue due after a test: one would make the test's folder again once it was removed. */
import { board } from "../board-fixture.ts";
import { testNoSaveIsLate } from "./no-late-save.test.support.ts";

testNoSaveIsLate("board-fixture", () => board());
