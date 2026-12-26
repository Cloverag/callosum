import { PageHeader } from "@/components/ui/page-header";

/** Read by signed-out visitors too: `session-gate.tsx` lets it through. The full notice is `docs/privacy.md`. */
export default function PrivacyPage() {
  return (
    <div className="page text-sm text-foreground">
      <PageHeader title="Privacy" description="This is a public demo with a made-up company, not a product that handles a real board’s papers." />
      <div className="max-w-prose">
        <p className="mt-6">
          Raj Malhotra, Priya Nair and Marcus Webb do not exist. There is no real board, and no real file about
          anybody’s pay. That is the only reason the demo may let you choose who to be without a password.
        </p>

        <h2 className="mt-8 text-lg font-semibold">What this demo stores</h2>
        <ul className="mt-2 list-disc space-y-2 pl-5">
          <li>
            One cookie, to keep you signed in as the person you chose, for about 24 hours. Scripts on the page
            cannot read it. It does not hold what that person may see.
          </li>
          <li>
            The questions you ask, with their answers, in a log. We mean to keep it until the demo is reset, or for
            90 days, whichever comes first. Nothing deletes it automatically yet.
          </li>
          <li>What you approve or change about who has access, in a history kept for the same time.</li>
          <li>No marketing cookies and no analytics. We do not sell data.</li>
        </ul>

        <h2 className="mt-8 text-lg font-semibold">Do not paste real people</h2>
        <p className="mt-2">
          If you added real names or files by accident, tell the owner of the project through a private security
          advisory on GitHub. Do not repeat the names or files in a public issue. We will delete what we can identify.
        </p>

        <h2 className="mt-8 text-lg font-semibold">Who else handles it</h2>
        <p className="mt-2">
          Vercel serves these pages. Cloudflare carries requests to our own server, which holds the database. Ollama
          Cloud runs the AI, so the text of a question may leave your country. The full list is in the project’s
          repository, in docs/compliance/PROCESSORS.md.
        </p>

        <p className="mt-8">
          <a className="text-accent-emphasis underline underline-offset-2" href="/demo">Back to the demo</a>
        </p>
      </div>
    </div>
  );
}
