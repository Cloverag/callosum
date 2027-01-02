import { expect, test, type Page } from "@playwright/test";

/**
 * The real app against real databases. The Jest suites answer every request themselves, so
 * only this notices when a page and the API stop agreeing. Starts from `seed.py`.
 */

const PAGES = [
  "/dashboard", "/prepare", "/calendar", "/meetings", "/packs", "/notes", "/minutes", "/decisions",
  "/resolutions", "/commitments", "/documents", "/memory", "/facts", "/entity-conflicts", "/people", "/settings",
];

let problems: string[];
test.beforeEach(({ page }) => {
  problems = [];
  page.on("pageerror", (e) => problems.push(`error: ${e.message}`));
  page.on("response", (r) => {
    if (r.status() >= 400) problems.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
  });
});
test.afterEach(() => expect(problems).toEqual([]));

/** Fill the open form, by label, and save it. */
async function fill(page: Page, fields: Record<string, string>, selects: Record<string, string> = {}) {
  const form = page.getByRole("dialog");
  for (const [label, value] of Object.entries(selects)) await form.getByLabel(label).selectOption({ label: value });
  for (const [label, value] of Object.entries(fields)) await form.getByLabel(label).fill(value);
  await form.getByRole("button", { name: /^(Save|(Add|Record) .+)$/ }).click();
  await expect(form).toBeHidden();
}

test("a board meeting, from the calendar to work in progress", async ({ page }) => {
  test.setTimeout(90_000); // five pages, one after the other
  await page.goto("/calendar");
  await page.getByRole("button", { name: "New meeting" }).click();
  const form = page.getByRole("dialog");
  const nextWeek = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  await form.getByLabel("Title").fill("Q1 board");
  await form.locator("#mtg-date").fill(nextWeek);
  await form.getByLabel("Status").selectOption("Scheduled");
  await form.getByRole("button", { name: "Create meeting" }).click();
  await expect(form).toBeHidden();

  await page.goto("/prepare");
  await page.getByLabel("New agenda item").fill("Pricing");
  await page.getByRole("button", { name: "Add item" }).click();
  await expect(page.getByText("\"Pricing\" added to the agenda.")).toBeAttached();

  await page.goto("/decisions");
  await page.getByRole("button", { name: "Add decision" }).first().click();
  await fill(page, { Decision: "Raise the price" }, { Meeting: "Q1 board" });
  await page.getByRole("button", { name: "Record outcome" }).click();
  await fill(page, {}, { "What did the board decide?": "Passed" });
  await expect(page.getByRole("button", { name: "Replace" })).toBeVisible();

  await page.goto("/commitments");
  await page.getByRole("button", { name: "Add commitment" }).first().click();
  await fill(page, { "What will be done": "Tell customers" }, { "Decision it belongs to": "Raise the price", Owner: "Ana Ito" });
  await page.getByRole("button", { name: "Record update" }).click();
  await fill(page, { "What happened": "Letter drafted" }, { "New status": "In progress" });
  await page.reload();
  await expect(page.getByText("Tell customers")).toBeVisible();
  await expect(page.getByText("In progress").first()).toBeVisible();

  await page.goto("/resolutions");
  await page.getByRole("button", { name: "Draft resolution" }).click();
  await fill(page, { Title: "Price resolution", Text: "The price is raised." }, { "Decision it carries out": "Raise the price" });
  await page.getByRole("button", { name: "Record vote" }).click();
  await fill(page, {}, { "Board member": "Ana Ito", Vote: "For" });
  await page.getByRole("button", { name: "Record outcome" }).click();
  await fill(page, {}, { "What did the board decide?": "Adopted" });
  await page.getByRole("button", { name: "Make it an action" }).click();
  await fill(page, {}, { Owner: "Ana Ito" });
  await expect(page.getByText("Added to Commitments.")).toBeAttached();
  await expect(page.getByRole("button", { name: "Make it an action" })).toBeHidden();
});

test("a meeting being held: who is there, its notes, and what becomes the record", async ({ page }) => {
  test.setTimeout(120_000); // the notes page asks every five seconds whether they have been read
  await page.goto("/meetings/00000000-0000-4000-8000-000000000001");
  await page.getByRole("group", { name: "Was Ana Ito there?" }).getByRole("button", { name: "In the room" }).click();
  await page.getByRole("button", { name: "Correct: Ana Ito" }).click();
  await fill(page, { "Why are you changing it?": "She dialled in" }, { "Were they there?": "Online" });
  await page.getByRole("button", { name: "History: Ana Ito" }).click();
  await expect(page.getByText("changed from “In the room” to “Online”")).toBeVisible();

  await page.getByRole("button", { name: "Add notes" }).click();
  const form = page.getByRole("dialog");
  await form.getByLabel("Title").fill("Harbor notes");
  await form.getByLabel("Who may read them").selectOption({ index: 1 });
  await form.getByLabel("Notes or transcript").fill(
    "The board agreed to launch in March, because the port is closed in winter.\n\nAna Ito will call the port on Monday.",
  );
  await form.getByRole("checkbox").check();
  await form.getByLabel("How did they agree?").fill("Asked at the start");
  await form.getByRole("button", { name: "Add notes" }).click();
  await expect(form).toBeHidden();

  // Suggested, and on no record until somebody approves it.
  const decision = page.getByRole("listitem").filter({ hasText: "Decision, suggested by AI" });
  await expect(decision).toContainText("Not recorded", { timeout: 20_000 });
  await decision.getByRole("button", { name: "Review" }).click();
  await decision.getByLabel("Text to record").fill("Launch in March");
  await decision.getByRole("button", { name: "Approve" }).click();
  await expect(decision).toContainText("Recorded as a proposed decision");
  await expect(page.getByRole("region", { name: "Decisions and minutes" }).getByRole("link", { name: "Launch in March" })).toBeVisible();

  // Put right, the notes ask again only about what nobody has decided on.
  await page.getByRole("button", { name: "Correct: Harbor notes" }).click();
  const text = page.getByRole("dialog").getByLabel("Notes or transcript");
  await expect(text).toHaveValue(/Monday/);
  await fill(page, { "Notes or transcript": (await text.inputValue()).replace("Monday", "Tuesday"), "Why are you changing it?": "It was Tuesday" });
  await expect(page.getByText(/Corrected by .+: It was Tuesday/)).toBeVisible();
  await expect(page.getByText(/call the port on Tuesday/).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("listitem").filter({ hasText: "Decision, suggested by AI" })).toHaveCount(1);
  await expect(page.getByText("Newer notes replaced these.")).toBeVisible();

  await page.getByRole("button", { name: "Ask Meridian" }).click();
  await page.getByLabel("Ask Meridian anything").fill("For which reason did the launch move?");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/the port is closed in winter \[1\]/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("log").or(page.locator("aside")).getByText("Harbor notes").first()).toBeVisible();
});

test("one decision, whole: what it rests on, who stood where, its outcome, and the minutes drafted from it", async ({ page }) => {
  await page.goto("/decisions");
  await page.getByLabel("Search decisions").fill("why launch in march");
  await page.getByRole("link", { name: "Launch in March" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Launch in March" })).toBeVisible();
  await expect(page.getByText("Not recorded").first()).toBeVisible();

  // Only words that are in the document are taken.
  await page.getByRole("button", { name: "Add evidence" }).click();
  const form = page.getByRole("dialog");
  // The notes were corrected, so there are two of them, told apart.
  const notes = form.getByLabel("Document").getByRole("option", { name: /^Harbor notes \(version 2, / });
  await form.getByLabel("Document").selectOption((await notes.getAttribute("value"))!);
  await fill(page, { "The words": "because the port is closed in winter" });
  await expect(page.locator(".mark-found", { hasText: "because the port is closed in winter" })).toBeVisible();

  await page.getByRole("button", { name: /^Record a position/ }).click();
  await fill(page, { Comment: "Before the summer" }, { Person: "Ana Ito", Position: "Backed it" });
  await expect(page.getByText("On record: 1 for")).toBeVisible();
  await page.getByRole("button", { name: /^Record outcome/ }).click();
  await fill(page, { "Effective date": "2027-03-01" }, { "What did the board decide?": "Passed" });
  await expect(page.getByText("Mar 1, 2027")).toBeVisible();
  await expect(page.getByText(/, recorded by /)).toBeVisible();

  await page.goto("/minutes");
  await page.getByRole("button", { name: "Write minutes" }).first().click();
  await form.getByLabel("Meeting").selectOption({ index: 1 });
  await form.getByRole("button", { name: "Draft from the meeting's records" }).click();
  await expect(form.getByRole("textbox", { name: "Minutes" })).toHaveValue(/Launch in March\nOutcome: Passed\./);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toBeHidden();
});

test("a passed decision gets its work, and the work goes to the other system only once its words are confirmed", async ({ page }) => {
  await page.goto("/dashboard");
  await page.getByRole("link", { name: "Launch in March" }).click();
  await page.getByRole("button", { name: "No work is needed" }).click();
  const form = page.getByRole("dialog");
  await form.getByLabel("Why").fill("The port does it");
  await form.getByRole("button", { name: "No work is needed" }).click();
  await expect(page.getByText("No work is needed: The port does it. Said by")).toBeVisible();
  await page.getByRole("button", { name: "Work is needed after all" }).click();
  await form.getByRole("button", { name: "Work is needed after all" }).click();
  await expect(form).toBeHidden();
  await page.getByRole("button", { name: "Add commitment" }).click();
  await fill(page, { "What will be done": "Book the berth" }, { Owner: "Ana Ito" });
  await page.getByRole("link", { name: "Book the berth" }).click();

  // `provider.py` plays the other system, and refuses a task that is not signed.
  await page.getByRole("button", { name: "Send to Tracker: Book the berth" }).click();
  await expect(form.getByText("Decision: Launch in March")).toBeVisible();
  await form.getByRole("button", { name: "Send this" }).click();
  await expect(page.getByRole("link", { name: "Open the task" })).toHaveAttribute("href", "https://tracker.example/Book%20the%20berth", { timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Send to Tracker: Book the berth" })).toBeHidden();
});

test("a founder adds a board member and sees who can sign in", async ({ page }) => {
  await page.goto("/people");
  await expect(page.getByRole("heading", { name: "Who can sign in" })).toBeVisible();
  await page.getByRole("button", { name: "Add member" }).click();
  await fill(page, { Name: "Bo Lind" }, { "Role on the board": "Observer", Voting: "Non-voting" });
  await page.getByRole("button", { name: "Mark as left: Bo Lind" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Mark as left" }).click();
  await expect(page.getByRole("button", { name: "Bring back: Bo Lind" })).toBeVisible();
});

test("somebody invited joins with the address they were invited at, and nobody else does", async ({ page, browser, baseURL }) => {
  await page.goto("/people");
  await page.getByRole("button", { name: "Invite someone" }).click();
  const form = page.getByRole("dialog", { name: "Invite someone" });
  await form.getByLabel("Name").fill("Cy Moss");
  await form.getByLabel("Email they sign in with").fill("cy@example.com");
  await form.getByLabel("Role").selectOption("director");
  await form.getByRole("button", { name: "Make the link" }).click();
  const link = await page.getByLabel("Invitation link").inputValue();
  expect(link.startsWith(`${baseURL}/join#`)).toBe(true);
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("button", { name: "Withdraw: Cy Moss" })).toBeVisible();

  const signInAs = async (email: string) => {
    const guest = await (await browser.newContext()).newPage();
    await guest.goto(link);
    await expect(guest.getByText("c…@example.com")).toBeVisible();
    await guest.getByRole("button", { name: "Sign in and join" }).click();
    await guest.getByLabel("Email").fill(email);
    await guest.getByRole("button", { name: "Sign in" }).click();
    return guest;
  };
  const stranger = await signInAs("eve@example.com");
  await expect(stranger.getByRole("alert").filter({ hasText: "different email address" })).toBeVisible();

  const cy = await signInAs("cy@example.com");
  await cy.waitForURL("**/dashboard");
  await cy.goto("/settings");
  await expect(cy.getByText("Cy Moss").first()).toBeVisible();

  await page.reload();
  await expect(page.getByRole("button", { name: "Change Cy Moss's role" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Withdraw: Cy Moss" })).toBeHidden();
});

test("a fact reaches the memory only once somebody approves it", async ({ page }) => {
  await page.goto("/memory");
  // A graph database that has just started takes seconds over its first question.
  await expect(page.getByText("No approved facts yet.")).toBeVisible({ timeout: 25_000 });
  await page.goto("/facts");
  // Both facts arrive in one moment, so either may stand first.
  const ana = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: "Approve: Ana Ito" }) });
  await expect(ana.locator("mark")).toHaveText("Ana Ito");
  await ana.getByRole("button", { name: "Read the lines round it" }).click();
  await expect(ana.getByText("That one sentence is the whole document.")).toBeVisible();
  await page.getByRole("button", { name: "Approve: Ana Ito" }).click();
  await page.getByRole("button", { name: "Yes, approve: Ana Ito" }).click();
  await expect(page.getByText("Approved: Ana Ito.")).toBeVisible();
  await page.getByRole("button", { name: "Reject: Project Harbor" }).click();
  await page.getByRole("button", { name: "Yes, reject: Project Harbor" }).click();
  await expect(page.getByText("Rejected: Project Harbor.")).toBeVisible();
  await page.goto("/memory");
  await expect(page.getByText(/^1 name, /)).toBeVisible();
});

for (const path of PAGES) {
  test(`${path} loads its data`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(page.getByText(/could not be loaded/)).toHaveCount(0);
  });
}

test("the assistant opens on a small screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Ask Meridian" }).click();
  const drawer = page.getByRole("dialog", { name: "Ask Meridian" });
  await expect(drawer.getByLabel("Ask Meridian anything")).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
});

test("the assistant does the work, once a person has saved the form", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/commitments");
  await page.getByRole("button", { name: "Ask Meridian" }).click();
  await page.getByLabel("Ask Meridian anything").fill("Add a commitment to print the badges");
  await page.keyboard.press("Enter");
  await fill(page, {}, { "Decision it belongs to": "Raise the price", Owner: "Ana Ito" });
  await expect(page.getByText("Commitment added.")).toBeVisible();
  // The page behind it has the new row without a reload.
  await expect(page.getByRole("main").getByText("Print the badges")).toBeVisible();
});

test("a founder describes the company, and brings in a real file", async ({ page }) => {
  await page.goto("/settings");
  await page.getByRole("button", { name: "Edit the company" }).click();
  await fill(page, { Name: "Aster Logistics" }, { Stage: "Seed", "The board meets": "Every quarter" });
  await page.getByRole("button", { name: "Edit the company" }).click();
  const start = page.getByRole("dialog").getByLabel(/start as/);
  await start.selectOption("2");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(/Start as Internal/)).toBeVisible();
  await page.getByRole("button", { name: "Edit your details" }).click();
  await fill(page, { "Job title": "Chief executive" });
  await page.reload();
  await expect(page.getByRole("main").getByText("Aster Logistics")).toBeVisible();
  await expect(page.getByText("Chief executive")).toBeVisible();

  await page.goto("/documents");
  await page.getByRole("button", { name: "Add a document" }).first().click();
  const form = page.getByRole("dialog");
  await form.getByLabel(/^File/).setInputFiles("../data/demo/messy_board_appendix.pdf");
  await expect(form.getByText(/Check it before you add it/)).toBeVisible();
  await expect(form.getByLabel("Title")).toHaveValue("messy board appendix");
  await expect(form.getByLabel("Source text")).not.toHaveValue("");
  await expect(form.getByLabel("Who may read it")).toHaveValue("2");
  await form.getByRole("button", { name: "Add document" }).click();
  await expect(form).toBeHidden();
  await expect(page.getByRole("main").getByText("messy board appendix").first()).toBeVisible();
});
