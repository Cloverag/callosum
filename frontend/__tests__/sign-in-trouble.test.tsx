import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SessionGate } from "../src/components/session-gate";
import { apiGet, apiPost, drawnFor } from "../src/lib/http";

/** What a person sees when signing in did not work, and what a tab says about the company it was drawn for. */

jest.mock("next/navigation", () => ({ usePathname: () => "/dashboard" }));

const context = { principal_id: "p", name: "Pat", role: "founder", clearance: 4, workspace_id: "w" };
let who: [number, unknown];
let server: jest.Mock;
beforeEach(() => {
  who = [401, { detail: { code: "not_authenticated", detail: "Not authenticated." } }];
  server = jest.fn(async (url: string) => {
    const [status, body] = url === "/auth/context" ? who : url === "/auth/demo/identities" ? [404, {}] : [200, {}];
    return { ok: status < 400, status, statusText: "", json: async () => body } as Response;
  });
  global.fetch = server as unknown as typeof fetch;
});
const open = (address: string) => {
  window.history.replaceState(null, "", address);
  render(<SessionGate><p>The record</p></SessionGate>);
};

it.each([
  ["unknown", /has no account in Meridian/, true],
  ["failed", /did not finish/, false],
  ["down", /does not answer/, false],
])("says why signing in did not work: %s", async (why, words, another) => {
  open(`/dashboard?signin=${why}`);
  expect(await screen.findByText(words)).toHaveAttribute("role", "alert");
  expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  expect(!!screen.queryByRole("button", { name: "Use another account" })).toBe(another);
  expect(window.location.search).toBe(""); // said once, not again after a reload
});

it("offers a way out to somebody who is signed in and has no company, and then to leave the login as well", async () => {
  who = [409, { detail: { code: "workspace_not_selected", detail: "No workspace selected." } }];
  open("/dashboard");
  fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
  expect(await screen.findByRole("link", { name: "sign out of that too" })).toHaveAttribute("href", "/auth/other-account");
  expect(server.mock.calls.map(([url]) => url)).toContain("/auth/logout");
});

it("says with every request which person and company the page was drawn for", async () => {
  who = [200, context];
  open("/dashboard");
  await screen.findByText("The record");
  await apiGet("/meetings");
  await apiPost("/meetings", {});
  const sent = (url: string) => server.mock.calls.filter(([u]) => u === url).map(([, init]) => init.headers["X-Meridian-Shown-For"]);
  await waitFor(() => expect(sent("/api/meetings")).toEqual(["p/w", "p/w"]));
  expect(sent("/auth/context")).toEqual([undefined]); // this one asks who it is
  drawnFor(null);
});

it("keeps the page of a link in an e-mail for after the sign-in, in this tab and once", async () => {
  sessionStorage.clear();
  open("/decisions/x1?tab=work");
  fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
  expect(sessionStorage.getItem("meridian.wanted")).toBe("/decisions/x1?tab=work");
});

it("does not take the next person to the page of the one who signed out", async () => {
  sessionStorage.setItem("meridian.wanted", "/decisions/x1");
  who = [409, { detail: { code: "workspace_not_selected", detail: "No workspace selected." } }];
  open("/decisions/x1");
  fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
  fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
  expect(sessionStorage.getItem("meridian.wanted")).toBeNull();
});
