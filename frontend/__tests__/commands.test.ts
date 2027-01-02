import { matching, leansOnLast, ME, readCommand, topicOf } from "../src/lib/commands";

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

// Found by the audit of 2027-01-02: each of these opened the wrong thing.
it.each([
  ["Anything to do before the meeting?", null],
  ["Add Priya to the board", { kind: "go", href: "/people", label: "People" }],
  ["add Priya Nair to our board", { kind: "go", href: "/people", label: "People" }],
  ["Invite Priya to the board", { kind: "go", href: "/people", label: "People" }],
  ["Set up a meeting for Thursday", { kind: "form", form: "meeting", title: "", rest: "for Thursday" }],
  ["Approve all facts", { kind: "view", view: "facts" }],
  ["Approve the minutes", { kind: "go", href: "/minutes", label: "Minutes" }],
  ["What do I owe the board, and by when?", { kind: "view", view: "owes", about: ME }],
  ["What have I promised?", { kind: "view", view: "owes", about: ME }],
  ["My open commitments", { kind: "view", view: "owes", about: ME }],
  ["What do I owe Ana about the lease?", null],
  ["Nora to call Northwind next week", { kind: "form", form: "commitment", title: "For Nora to call Northwind next week" }],
])("reads %s", (said, command) => expect(readCommand(said)).toEqual(command));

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

it("knows whose promises are meant, and what a short question leans on", () => {
  for (const [text, who] of [["Is Priya behind on anything?", "Priya"], ["is priya late?", "priya"], ["Show Ana Ito's commitments", "Ana Ito"], ["What's on Marcus's plate?", "Marcus"]]) {
    expect([text, readCommand(text)]).toEqual([text, { kind: "view", view: "owes", about: who }]);
  }
  for (const text of ["Is anything late?", "Is the forecast late?", "Is anyone behind on anything?"]) expect([text, readCommand(text)]).not.toEqual([text, expect.objectContaining({ view: "owes" })]);
  expect(readCommand("get me ready for the Q1 board")).toMatchObject({ kind: "go", href: "/prepare" });
  expect(["Who was against it?", "why?", "And who?", "What did he say?"].map(leansOnLast)).toEqual([true, true, true, true]);
  expect(["Why did we reject Pricing Model B?", "What did Marcus say about pricing?", "Who opposed a decision?"].map(leansOnLast)).toEqual([false, false, false]);
});

it("takes an order as an order, and never as a question about its words", () => {
  for (const [text, about] of [["close board meeting 14", "board meeting 14"], ["Start the Q1 board meeting", "Q1 board meeting"], ["cancel the Q1 board", "Q1 board"]]) {
    expect([text, readCommand(text)]).toEqual([text, { kind: "view", view: "run", about }]);
  }
  expect(readCommand("prepare the Q1 board")).toMatchObject({ kind: "go", href: "/prepare" });
  for (const text of ["export the graph", "Change the owner of the forecast"]) expect([text, readCommand(text)?.kind]).toEqual([text, "cannot"]);
  for (const text of ["Change in churn since March?", "What closed the round?"]) expect([text, readCommand(text)]).toEqual([text, null]);
});

it("knows a person, a meeting and getting ready in the words people use", () => {
  expect(readCommand("What does Priya still owe us?")).toEqual({ kind: "view", view: "owes", about: "Priya" });
  for (const text of ["what came out of board meeting 14?", "What happened in board meeting 14?", "what was discussed at board meeting 14"]) {
    expect([text, readCommand(text)]).toEqual([text, { kind: "view", view: "met", about: "board meeting 14" }]);
  }
  expect(readCommand("What came of the pricing decision?")).toMatchObject({ view: "outcome" });
  for (const text of ["what should I get ready for next week's board meeting?", "How do we prepare for the Q1 board?"]) expect([text, readCommand(text)]).toEqual([text, expect.objectContaining({ kind: "go", href: "/prepare" })]);
});

it("does not take one shared word for an answer when more are asked for", () => {
  const records = [{ words: "Finance signed the contract last year" }, { words: "churn fell once onboarding moved" }];
  expect(matching("Did churn fall once onboarding was signed?", records, 3, 2)).toEqual([records[1]]);
});

it("finds names and subjects of three letters", () => {
  expect(topicOf("What did Raj say about the tax?")).toEqual(["raj", "tax"]);
  expect(matching("What about tax?", [{ words: "Move the tax base to Ireland" }, { words: "Order a taxi" }])).toHaveLength(1);
});

it("does not turn a refusal or a motion into a promise", () => {
  for (const said of ["Record that Raj will not sell", "Raj will never sell before Friday", "Raj should not sell", "Move to approve the budget"]) {
    expect([said, JSON.stringify(readCommand(said))]).toEqual([said, expect.not.stringContaining("commitment")]);
  }
  expect(readCommand("Record that Raj will sell")).toMatchObject({ kind: "form", form: "commitment", title: "For Raj to sell" });
});

it.each(["Add pricing to the board", "Bring the term sheet to the board", "Add a slide on churn to the board", "Invite rates dropped, why?"])("does not take a topic for a person: %s", (text) => {
  expect(readCommand(text)).not.toEqual({ kind: "go", href: "/people", label: "People" });
});
