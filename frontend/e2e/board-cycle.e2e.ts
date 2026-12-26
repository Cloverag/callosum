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

test("a founder adds a board member and sees who can sign in", async ({ page }) => {
  await page.goto("/people");
  await expect(page.getByRole("heading", { name: "Who can sign in" })).toBeVisible();
  await page.getByRole("button", { name: "Add member" }).click();
  await fill(page, { Name: "Bo Lind" }, { "Role on the board": "Observer", Voting: "Non-voting" });
  await page.getByRole("button", { name: "Mark as left: Bo Lind" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Mark as left" }).click();
  await expect(page.getByRole("button", { name: "Bring back: Bo Lind" })).toBeVisible();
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
