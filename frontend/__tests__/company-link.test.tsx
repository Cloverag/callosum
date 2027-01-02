import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SessionGate } from "../src/components/session-gate";
import type { AuthContext } from "../src/lib/auth";

/** A link in an e-mail names its company. Whoever is signed in to another one is asked, and never shown the wrong board. */

jest.mock("next/navigation", () => ({ usePathname: () => "/decisions/x1" }));

const [A, B] = ["a", "b"].map((c) => c.repeat(8) + "-0000-4000-8000-" + c.repeat(12));
const context = (workspace_id: string) => ({ principal_id: "p", name: "Pat", role: "director", clearance: 3, workspace_id, company: { name: "Aster" } }) as AuthContext;
let chosen: string;
let server: jest.Mock;
beforeEach(() => {
  chosen = A;
  window.localStorage.clear();
  server = jest.fn(async (url: string, init?: RequestInit) => {
    if (url === "/auth/workspace") chosen = JSON.parse(String(init?.body)).workspace_id;
    return { ok: true, status: 200, statusText: "", json: async () => (url === "/auth/context" ? context(chosen) : {}) } as Response;
  });
  global.fetch = server as unknown as typeof fetch;
});
const open = (address: string, initial: AuthContext | null = null) => {
  window.history.replaceState(null, "", address);
  render(<SessionGate initial={initial}><p>The record</p></SessionGate>);
};

it.each([["asked from the browser", false], ["known to the server", true]])("asks before it opens another company (%s)", async (_how, known) => {
  open(`/decisions/x1?company=${B}`, known ? context(A) : null);
  // It may not be theirs at all, and only the server knows.
  expect(await screen.findByText(/You are in Aster, and this link is about another one\. If you belong to it/)).toBeInTheDocument();
  expect(screen.queryByText("The record")).not.toBeInTheDocument();
  await waitFor(() => expect(screen.getByLabelText("Workspace ID")).toHaveValue(B));
  expect(chosen).toBe(A); // nothing switched by itself
  expect(screen.getByRole("button", { name: "Stay where I am" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(await screen.findByText("The record")).toBeInTheDocument();
  expect(chosen).toBe(B);
  await waitFor(() => expect(window.localStorage.getItem("meridian.workspace_id")).toBe(B));
});

it("does not hang when they choose a third one", async () => {
  const C = B.replace(/b/g, "c");
  open(`/decisions/x1?company=${B}`);
  fireEvent.change(await screen.findByLabelText("Workspace ID"), { target: { value: C } });
  const silent = jest.spyOn(console, "error").mockImplementation(() => {}); // jsdom cannot go to another page
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await waitFor(() => expect(silent).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining("navigation") })));
  expect(chosen).toBe(C);
  silent.mockRestore();
});

it("asks nothing when the link is about the company that is open", async () => {
  open(`/decisions/x1?company=${A}`);
  expect(await screen.findByText("The record")).toBeInTheDocument();
});

it("draws the sign-in screen whatever the address says went wrong", async () => {
  server.mockImplementation(async () => ({ ok: false, status: 401, statusText: "", json: async () => ({ detail: { code: "not_authenticated", detail: "x" } }) }) as Response);
  open("/decisions/x1?signin=__proto__");
  expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
});
