import type { ComponentType } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import Header from "../src/components/Header";
import { SessionGate } from "../src/components/session-gate";

/** Switching person on /demo must change the name in the header, and keep the pack on screen. */

jest.mock("next/navigation", () => ({ usePathname: () => "/demo" }));

const PEOPLE: Record<string, { name: string; clearance: number; withheld: number }> = {
  founder: { name: "Raj Malhotra", clearance: 4, withheld: 0 },
  investor: { name: "Marcus Webb", clearance: 1, withheld: 1 },
};

let DemoPage: ComponentType;
let current: string | null;

beforeAll(async () => {
  // Read when the module loads, so it has to be set first.
  process.env.NEXT_PUBLIC_DEMO_PACK_ID = "p1";
  DemoPage = (await import("../src/app/demo/page")).default;
});

function open(signedInAs: string | null, packStatus = 200) {
  current = signedInAs;
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).split("?")[0];
    const reply = (status: number, body: unknown) =>
      ({ ok: status < 400, status, json: async () => body }) as Response;
    if (path === "/auth/demo/identities")
      return reply(200, { identities: [{ symbol: "founder", label: "Founder" }, { symbol: "investor", label: "Investor" }] });
    if (path === "/auth/demo/select") {
      current = JSON.parse(String(init?.body)).identity;
      return reply(200, { identity: current, provider: "demo-selector" });
    }
    if (current === null) return reply(401, { detail: { code: "unauthenticated" } });
    const who = PEOPLE[current];
    if (path === "/auth/context")
      return reply(200, { principal_id: current, name: who.name, role: current, clearance: who.clearance, workspace_id: "w" });
    if (path === "/api/packs/p1")
      return reply(packStatus, { id: "p1", title: "Meeting 14 pack", items: [], withheld_items: who.withheld });
    return reply(200, []);
  });
  render(<SessionGate><Header /><DemoPage /></SessionGate>);
}

const choose = async (label: string) => fireEvent.click(await screen.findByRole("button", { name: label }));

it.each([["signed out", null], ["already signed in", "founder"]])("%s: the header follows the person chosen", async (_n, start) => {
  open(start);
  await choose("Investor");
  expect(await screen.findByText("Marcus Webb")).toBeInTheDocument();
  expect(screen.queryByText("Raj Malhotra")).not.toBeInTheDocument();
  // Still here: signing in did not remount the page and drop what it had loaded.
  expect(await screen.findByText(/1 document exists in this pack that you may not read/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Investor" })).toHaveAttribute("aria-pressed", "true");

  await choose("Founder");
  expect(await screen.findByText("Raj Malhotra")).toBeInTheDocument();
  expect(screen.queryByText("Marcus Webb")).not.toBeInTheDocument();
});

it("the header still follows when the pack fails to load", async () => {
  open("founder", 500);
  await choose("Investor");
  expect(await screen.findByText("Marcus Webb")).toBeInTheDocument();
  expect(await screen.findByRole("alert")).toBeInTheDocument();
});
