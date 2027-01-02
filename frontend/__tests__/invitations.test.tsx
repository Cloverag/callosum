import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import JoinPage from "../src/app/join/page";
import PeoplePage from "../src/app/people/page";
import { serve, stubBrowser } from "../test-support/server";

jest.mock("next/navigation", () => ({ usePathname: () => "/people" }));
jest.mock("../src/components/session-gate", () => ({
  useSession: () => ({ context: { role: "founder", workspace_id: "w" } }),
  useCanEdit: () => true,
  useRefreshSession: () => jest.fn(),
}));

beforeEach(() => stubBrowser());
afterEach(() => window.history.replaceState(null, "", "/"));

const sent = (server: jest.Mock) =>
  server.mock.calls.filter(([, i]) => i?.method === "POST").map(([url, i]) => [url, i.body && JSON.parse(i.body)]);
const ada = { id: "i9", name: "Ada", email: "ada@example.com", role: "director", expires_at: "2027-01-08T10:00:00Z", problem: null };
const OFFER = { company: "Aster Ltd", invited_by: "Pat Lee", name: "Ada", email_hint: "a…@example.com", role: "director", expires_at: "2027-01-08T10:00:00Z" };

describe("inviting", () => {
  it("shows the link once, to copy, and puts the secret after the #", async () => {
    const copied = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText: copied } });
    const server = serve({ writes: { "POST /api/invitations": { invitation: ada, secret: "s3cret" } } });
    render(<PeoplePage />);
    fireEvent.click(await screen.findByRole("button", { name: "Invite someone" }));
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Ada" } });
    fireEvent.change(screen.getByLabelText("Email they sign in with"), { target: { value: "ada@example.com" } });
    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "director" } });
    fireEvent.click(screen.getByRole("button", { name: "Make the link" }));

    const dialog = await screen.findByRole("dialog", { name: "Send this link to Ada" });
    expect(within(dialog).getByLabelText("Invitation link")).toHaveValue(`${window.location.origin}/join#s3cret`);
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy" }));
    await within(dialog).findByText(/Paste it in a message/);
    expect(copied).toHaveBeenCalledWith(`${window.location.origin}/join#s3cret`);
    expect(sent(server)).toEqual([["/api/invitations", { name: "Ada", email: "ada@example.com", role: "director" }]]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.body.innerHTML).not.toContain("s3cret");
  });

  it("lists who was invited, says which link stopped working, and renews or withdraws it", async () => {
    const server = serve({ writes: { "POST /api/invitations": { invitation: ada, secret: "new" } } });
    render(<PeoplePage />);
    expect(await screen.findByText(/The link is more than 7 days old/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "New link for Old Link" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Withdraw: Ada Park" }));
    await screen.findByText("Invitation withdrawn.");
    expect(sent(server)).toEqual([
      ["/api/invitations", { name: "Old Link", email: "old@example.com", role: "observer" }],
      ["/api/invitations/i1/withdraw", undefined],
    ]);
  });
});

describe("the page a link opens", () => {
  it("says who invites them to what, and joins nobody by being opened", async () => {
    window.history.replaceState(null, "", "/join#s3cret");
    const server = serve({ writes: { "POST /auth/invitation": OFFER } });
    render(<JoinPage />);
    expect(await screen.findByRole("heading", { name: "Join Aster Ltd" })).toBeInTheDocument();
    expect(screen.getByText(/Pat Lee invites you/)).toBeInTheDocument();
    expect(screen.getByText("a…@example.com")).toBeInTheDocument();
    expect(sent(server)).toEqual([["/auth/invitation", { secret: "s3cret" }]]);
  });

  it("does not go on to sign in when the link died while they were reading", async () => {
    window.history.replaceState(null, "", "/join#s3cret");
    serve({ writes: { "POST /auth/invitation": OFFER }, fail: ["POST /auth/invitation/accept"] });
    render(<JoinPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign in and join" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign in and join" })).toBeNull();
  });

  it.each([
    ["?problem=email", /different email address/],
    ["?problem=known", /another login/],
    ["?problem=unverified", /no confirmed email/],
    ["?problem=closed", /used, withdrawn or replaced/],
    ["?problem=constructor", /not complete/],
    ["", /not complete/],
  ])("explains %s", async (query, words) => {
    window.history.replaceState(null, "", `/join${query}`);
    serve();
    render(<JoinPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent(words);
  });
});
