import { PERSONAL, queueingConfig } from "../../../test/fixtures.ts";
import type { Stand } from "../../../test/fixtures.types.ts";
import { completed, queueWith } from "../../../test/runs/runs-stand.ts";
import type { RunFields } from "../../../test/runs/runs-stand.types.ts";
import type { AfterMergeCheck, QueueView } from "../../api/types.ts";
import { fireEvent, pageOn, posts, screen, textOf, waitFor, within } from "../runs-harness.tsx";
import type { MutableInstance, PostFunction } from "./after-merge-list.types.ts";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const LINE = "The chairman chooses the licence.";
const run: RunFields = { ...completed({ key: "A11-235", title: "A merged run", startedAgo: DAY }), afterMerge: [{ line: LINE, owner: null }] };

const check = (fields: Partial<AfterMergeCheck>): AfterMergeCheck => ({
  id: "A11-235#1", key: "A11-235", url: "https://linear.app/a11ign/issue/A11-235", line: LINE, runner: "person", listedAt: Date.now() - 3 * DAY - HOUR, state: "open", owner: "The chairman",
  followUpText: null, needsYou: "legal or licensing", overdue: false, parkable: true, ...fields,
});

const FAILED = check({ id: "A11-236#1", key: "A11-236", state: "failed", result: "no ticket arrived", listedAt: Date.now() - 5 * HOUR, needsYou: null, followUpText: "Follow-up to A11-236: its after-merge check failed." });

/** An instance whose queue lists `checks`, and whose posts `post` answers; `then` is the queue it lists once a post is taken. */
function standWith(checks: readonly AfterMergeCheck[], post: PostFunction, then: readonly AfterMergeCheck[] = checks): Stand {
  const instance: MutableInstance = { config: queueingConfig(), queue: { ...queueWith([run]), afterMergeChecks: checks } as QueueView };
  instance.post = (path, body) => {
    const answer = post(path, body);
    if (!(typeof answer === "object" && answer !== null && "error" in answer)) instance.queue = { ...queueWith([run]), afterMergeChecks: then } as QueueView;
    return answer;
  };
  return { connections: [PERSONAL], instances: { personal: instance } };
}

const list = () => within(screen.getByRole("region", { name: "After-merge checks" }));
/** The text of each of the list's rows and group headings, top to bottom. */
const rowTexts = () => [...screen.getByRole("region", { name: "After-merge checks" }).querySelectorAll(".runs-extra-row")].map(textOf);

describe("an After-merge check's row", () => {
  it("shows who the line names, that it is the person's to run, its age and the item of the escalation list it is on", async () => {
    const listed = check({ id: "A11-240#1", key: "A11-240", owner: "The release manager", needsYou: "outward-facing", listedAt: Date.now() - 5 * HOUR });
    await pageOn({ stand: standWith([check({}), listed], () => ({})) });
    expect(list().getByText("Runs it: The chairman · you · 3 d · legal or licensing")).toBeTruthy();
    expect(list().getByText("Runs it: The release manager · you · 5 h · outward-facing")).toBeTruthy();
  });

  it("closes as passed with one line of evidence, by a person, and leaves the list", async () => {
    const { fetchWith } = await pageOn({ stand: standWith([check({})], () => ({ check: {}, followUpText: null }), []) });
    fireEvent.click(list().getByRole("button", { name: "Passed" }));
    const field = list().getByRole("textbox", { name: "What did you see?" });
    const close = list().getByRole("button", { name: "Close" }) as HTMLButtonElement;
    expect(close.disabled).toBe(true);
    fireEvent.change(field, { target: { value: "A11-284 was filed by the dependency sweep" } });
    expect(close.disabled).toBe(false);
    fireEvent.click(close);
    await waitFor(() => expect(posts(fetchWith, "/api/after-merge/A11-235/1")).toHaveLength(1));
    expect(posts(fetchWith, "/api/after-merge/A11-235/1")[0].body).toEqual({ result: "passed", evidence: "A11-284 was filed by the dependency sweep", by: "person" });
    await waitFor(() => expect(screen.queryByRole("region", { name: "After-merge checks" })).toBeNull());
  });

  it("asks why for Superseded, and keeps Close off for evidence over 300 characters", async () => {
    await pageOn({ stand: standWith([check({})], () => ({})) });
    fireEvent.click(list().getByRole("button", { name: "Superseded" }));
    fireEvent.change(list().getByRole("textbox", { name: "Why is it superseded?" }), { target: { value: "x".repeat(301) } });
    expect((list().getByRole("button", { name: "Close" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(list().getByRole("button", { name: "Cancel" }));
    expect(list().getByRole("button", { name: "Superseded" })).toBeTruthy();
  });

  it("keeps the row and its field when the board refuses the close, with the board's words", async () => {
    await pageOn({ stand: standWith([check({})], () => ({ status: 409, error: "A11-235#1 is already passed, closed by the person's session: seen" })) });
    fireEvent.click(list().getByRole("button", { name: "Failed" }));
    fireEvent.change(list().getByRole("textbox", { name: "What did you see?" }), { target: { value: "no ticket" } });
    fireEvent.click(list().getByRole("button", { name: "Close" }));
    expect(textOf(await list().findByRole("alert"))).toBe("A11-235#1 is already passed, closed by the person's session: seen");
    expect(list().getByRole("textbox", { name: "What did you see?" })).toBeTruthy();
  });
});

describe("a check waiting on the person or overdue", () => {
  it("is listed under Needs you, above the failed checks, and an overdue row says so", async () => {
    const overdue = check({ id: "A11-233#1", key: "A11-233", line: "The chairman chooses the name and sends the message.", needsYou: "outward-facing", listedAt: Date.now() - 8 * DAY, overdue: true });
    await pageOn({ stand: standWith([overdue, check({}), FAILED], () => ({})) });
    expect(rowTexts().map((text) => /^(?:Needs you|Failed: follow-up\?|A11-\d+)/.exec(text)?.[0])).toEqual(["Needs you", "A11-233", "A11-235", "Failed: follow-up?", "A11-236"]);
    expect(list().getByText("Runs it: The chairman · you · 8 d · outward-facing · overdue")).toBeTruthy();
  });

  it("reads a row from an instance that sends no needsYou or overdue as waiting on no one, and not overdue", async () => {
    const older = Object.fromEntries(Object.entries(check({})).filter(([key]) => key !== "needsYou" && key !== "overdue"));
    await pageOn({ stand: standWith([older as AfterMergeCheck], () => ({})) });
    expect(list().queryByText("Needs you")).toBeNull();
    expect(list().getByText("Runs it: The chairman · you · 3 d")).toBeTruthy();
  });

  it("draws no Needs you group when no check waits on the person", async () => {
    await pageOn({ stand: standWith([FAILED], () => ({})) });
    expect(list().queryByText("Needs you")).toBeNull();
  });
});

describe("a failed check", () => {
  it("is listed under Failed: follow-up?, below the checks that wait on the person, with what was seen", async () => {
    await pageOn({ stand: standWith([check({}), FAILED], () => ({})) });
    const rows = rowTexts();
    expect(rows[0]).toBe("Needs you");
    expect(rows[1]).toContain("A11-235");
    expect(rows[2]).toBe("Failed: follow-up?");
    expect(rows[3]).toContain("A11-236");
    expect(list().getByText("Failed: no ticket arrived · 5 h")).toBeTruthy();
  });

  it("records No follow-up as none, and leaves the list", async () => {
    const { fetchWith } = await pageOn({ stand: standWith([FAILED], () => ({ check: {}, followUpText: null }), []) });
    fireEvent.click(list().getByRole("button", { name: "No follow-up" }));
    await waitFor(() => expect(posts(fetchWith, "/api/after-merge/A11-236/1/follow-up")).toHaveLength(1));
    expect(posts(fetchWith, "/api/after-merge/A11-236/1/follow-up")[0].body).toEqual({ writer: null });
    await waitFor(() => expect(screen.queryByRole("region", { name: "After-merge checks" })).toBeNull());
  });

  it("files a follow-up from the New ticket dialog, pre-filled, and records the writer request once it is queued", async () => {
    const writers = { runs: [{ id: "w-9", mode: "quick", request: "r", status: "queued", tickets: [] }] };
    const { fetchWith } = await pageOn({ stand: standWith([FAILED], (path) => (path === "/api/writer" ? writers : { check: {}, followUpText: null }), []) });
    fireEvent.click(list().getByRole("button", { name: "File a follow-up" }));
    const dialog = within(screen.getByRole("dialog", { name: "New ticket" }));
    expect((dialog.getByRole("textbox", { name: "What is the ticket for?" }) as HTMLTextAreaElement).value).toBe("Follow-up to A11-236: its after-merge check failed.");
    fireEvent.click(dialog.getByRole("button", { name: "Write ticket" }));
    await waitFor(() => expect(posts(fetchWith, "/api/after-merge/A11-236/1/follow-up")).toHaveLength(1));
    expect(posts(fetchWith, "/api/writer")[0].body).toMatchObject({ request: "Follow-up to A11-236: its after-merge check failed.", mode: "quick" });
    expect(posts(fetchWith, "/api/after-merge/A11-236/1/follow-up")[0].body).toEqual({ writer: "w-9" });
  });
});

/** The UTC day `days` after today. */
const dayFromNow = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);

describe("parking a check", () => {
  it("sends Later with the reason and the day, and draws the row under Watching", async () => {
    const until = dayFromNow(10);
    const parked = check({ needsYou: null, parked: { until, why: "the release is held" } });
    const { fetchWith } = await pageOn({ stand: standWith([check({})], () => ({ check: {}, followUpText: null }), [parked]) });
    fireEvent.click(list().getByRole("button", { name: "Later" }));
    const park = () => list().getByRole("button", { name: "Park" }) as HTMLButtonElement;
    fireEvent.change(list().getByRole("textbox", { name: "Why does it wait?" }), { target: { value: "the release is held" } });
    expect(park().disabled).toBe(true);
    const day = list().getByLabelText("Until") as HTMLInputElement;
    expect([day.min, day.max, day.value]).toEqual([dayFromNow(1), dayFromNow(90), ""]);
    fireEvent.change(day, { target: { value: dayFromNow(91) } });
    expect(park().disabled).toBe(true);
    fireEvent.change(day, { target: { value: until } });
    fireEvent.click(park());
    await waitFor(() => expect(list().getByText(`Runs it: The chairman · you · 3 d · waits until ${until}: the release is held`)).toBeTruthy());
    expect(posts(fetchWith, "/api/after-merge/A11-235/1")[0].body).toEqual({ result: "later", evidence: "the release is held", until, by: "person" });
    expect(rowTexts()[0]).toBe("Watching");
    expect(list().queryByText("Needs you")).toBeNull();
    expect(list().getByRole("button", { name: "Later" })).toBeTruthy();
  });

  it("closes the field once a parked row is parked again", async () => {
    const parked = check({ needsYou: null, parked: { until: dayFromNow(10), why: "held" } });
    await pageOn({ stand: standWith([parked], () => ({ check: {}, followUpText: null })) });
    fireEvent.click(list().getByRole("button", { name: "Later" }));
    fireEvent.change(list().getByRole("textbox", { name: "Why does it wait?" }), { target: { value: "still held" } });
    fireEvent.change(list().getByLabelText("Until"), { target: { value: dayFromNow(20) } });
    fireEvent.click(list().getByRole("button", { name: "Park" }));
    await waitFor(() => expect(list().queryByRole("button", { name: "Park" })).toBeNull());
  });

  it("keeps the park's field, its text and its day when the board refuses, with the board's words", async () => {
    await pageOn({ stand: standWith([check({})], () => ({ status: 400, error: "until must be a day after today (2027-01-01, UTC)" })) });
    fireEvent.click(list().getByRole("button", { name: "Later" }));
    fireEvent.change(list().getByRole("textbox", { name: "Why does it wait?" }), { target: { value: "held" } });
    fireEvent.change(list().getByLabelText("Until"), { target: { value: dayFromNow(10) } });
    fireEvent.click(list().getByRole("button", { name: "Park" }));
    expect(textOf(await list().findByRole("alert"))).toBe("until must be a day after today (2027-01-01, UTC)");
    expect((list().getByRole("textbox", { name: "Why does it wait?" }) as HTMLInputElement).value).toBe("held");
    expect((list().getByLabelText("Until") as HTMLInputElement).value).toBe(dayFromNow(10));
  });

  it("offers no Later on a waiting row from a board that cannot park it", async () => {
    await pageOn({ stand: standWith([check({ parkable: undefined })], () => ({})) });
    expect(list().getByText("Needs you")).toBeTruthy();
    expect(list().queryByRole("button", { name: "Later" })).toBeNull();
  });

  it("offers no Later on a row that neither waits on the person nor is parked", async () => {
    await pageOn({ stand: standWith([check({ needsYou: null, parkable: undefined })], () => ({})) });
    expect(list().queryByRole("button", { name: "Later" })).toBeNull();
    expect(list().queryByText("Watching")).toBeNull();
  });
});
