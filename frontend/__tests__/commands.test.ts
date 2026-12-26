import { matching, readCommand } from "../src/lib/commands";

describe("what the panel does without the AI", () => {
  it.each([
    ["Add a commitment to send the forecast", { kind: "form", form: "commitment", title: "Send the forecast" }],
    ["please record a decision: raise the price", { kind: "form", form: "decision", title: "Raise the price" }],
    ["new task", { kind: "form", form: "commitment", title: "" }],
    ["Add meeting notes", { kind: "form", form: "notes", title: "" }],
    ["Schedule the next board meeting for 14 March", { kind: "form", form: "meeting", title: "", rest: "for 14 March" }],
    ["schedule a meeting called Q2 board", { kind: "form", form: "meeting", title: "Q2 board", rest: "called Q2 board" }],
    ["Upload a document", { kind: "form", form: "document", title: "" }],
    ["draft a resolution", { kind: "go", href: "/resolutions", label: "Resolutions" }],
    ["What needs me?", { kind: "view", view: "needs" }],
    ["What has the board decided, and who approved it?", { kind: "view", view: "decided" }],
    ["Who opposed a decision, and what was their reason?", { kind: "view", view: "opposed" }],
    ["Which earlier decisions were later reversed, and why?", { kind: "view", view: "reversed" }],
    ["show me overdue", { kind: "view", view: "late" }],
    ["get me ready for the next meeting", { kind: "go", href: "/prepare", label: "Prepare" }],
    ["who is on my board", { kind: "go", href: "/people", label: "People" }],
    ["What’s overdue?", { kind: "view", view: "late" }],
    ["show me our latest decisions", { kind: "view", view: "decisions" }],
    ["approve facts", { kind: "view", view: "facts" }],
    ["When is the next board meeting?", { kind: "view", view: "meeting" }],
    ["go to people", { kind: "go", href: "/people", label: "People" }],
    ["open Board packs", { kind: "go", href: "/packs", label: "Board packs" }],
  ])("%s", (said, command) => expect(readCommand(said)).toEqual(command));

  // A question taken for a command is an answer the reader never gets.
  it.each([
    "Who opposed the pricing decision?",
    "Which action items are recorded, and who owns them?",
    "Why did we make a decision on pricing?",
    "Plan for the German launch",
    "What did we commit to at the last meeting?",
    "Show me why we rejected Model B",
  ])("leaves a question to the AI: %s", (said) => expect(readCommand(said)).toBeNull());
});

it("finds records by the words that matter, best first", () => {
  const records = ["Reject Pricing Model B", "Hire a CFO", "Pricing"].map((words) => ({ words }));
  expect(matching("What did the board decide about pricing model B?", records).map((r) => r.words)).toEqual(["Reject Pricing Model B", "Pricing"]);
  expect(matching("What has the board decided?", records)).toEqual([]);
  // The very title outranks a longer text that says the words more often, and one shared word is a coincidence beside it.
  const titled = [{ title: "Adopt Usage-Based Pricing", words: "Adopt Usage-Based Pricing. The pricing model, not Model B" }, { title: "Reject Pricing Model B", words: "Reject Pricing Model B" }, { title: "Write about the price", words: "pricing" }];
  expect(matching("Pricing Model B", titled).map((r) => r.title)).toEqual(["Reject Pricing Model B"]);
});

it.each([
  ["prepare for the next board meeting", { kind: "go", href: "/prepare", label: "Prepare" }],
  ["mark the forecast commitment as done", { kind: "view", view: "commitments", about: "forecast commitment" }],
  ["mark the forecast as done", { kind: "view", view: "commitments", about: "forecast" }],
  ["Remind Priya about the forecast", { kind: "view", view: "late" }],
  ["What did we decide in Board Meeting 14?", { kind: "view", view: "met", about: "Board Meeting 14" }],
  ["what did we decide on pricing", null],
  ["who is overdue?", { kind: "view", view: "late" }],
  ["Show overdue commitments", { kind: "view", view: "late" }],
  ["what should I do before the board meeting", { kind: "view", view: "needs" }],
  ["add an agenda item about hiring to the Q1 board", { kind: "go", href: "/prepare", label: "Prepare" }],
  ["what is this app?", { kind: "view", view: "help" }],
  ["add runway to the agenda", { kind: "go", href: "/prepare", label: "Prepare" }],
  ["change the colours", { kind: "go", href: "/settings", label: "Settings" }],
  ["Ana should call Northwind next week", { kind: "form", form: "commitment", title: "For Ana to call Northwind next week" }],
  ["take me to my board packs", { kind: "go", href: "/packs", label: "Board packs" }],
])("%s", (said, command) => expect(readCommand(said)).toEqual(command));

it.each(["email the board the agenda", "Email the board pack to everyone", "delete the pricing decision"])("says it cannot: %s", (said) =>
  expect(readCommand(said)?.kind).toBe("cannot"));

it.each(["What to do about churn?", "Who should own pricing?", "Who sent the forecast?", "Did we mark the deal as won?", "What did Priya send?"])("leaves a question alone: %s", (said) =>
  expect(readCommand(said)).toBeNull());

/** Said in a person's own words, and still plainly one thing. */
it.each<[string, object]>([
  ["Is anything overdue?", { kind: "view", view: "late" }],
  ["Which promises are late?", { kind: "view", view: "late" }],
  ["Do we have any overdue commitments", { kind: "view", view: "late" }],
  ["What did Priya promise?", { kind: "view", view: "owes", about: "Priya" }],
  ["what does Marcus Webb owe us", { kind: "view", view: "owes", about: "Marcus Webb" }],
  ["Priya will send the hiring plan by Friday", { kind: "form", form: "commitment", title: "For Priya to send the hiring plan by Friday" }],
  ["Record that Priya promised to send the hiring plan by Friday", { kind: "form", form: "commitment", title: "For Priya to send the hiring plan by Friday" }],
])("reads %s", (said, command) => expect(readCommand(said)).toEqual(command));

it.each(["Why was the forecast overdue?", "What will Priya send?", "Pricing will change", "They will decide by Friday", "Are we late on pricing?"])("does not guess at %s", (said) =>
  expect(readCommand(said)).toBeNull());

it("matches from the start of a word, never inside one", () => {
  const records = [{ words: "Rajesh Kumar, Staff Engineer, Platform" }, { words: "The latest rejection of late fees" }, { words: "Pricing Model B" }];
  expect(matching("Which are late?", records)).toEqual([records[1]]);
  expect(matching("prices", records)).toEqual([records[2]]);
});
