import { serverMessage } from "@/lib/error-text";
import type { ApiError } from "@/lib/http";

/** Why something was not saved, in one wording for every form, with the way on where there is one. */
export function SaveFailed({ error, what = "saved" }: { error: ApiError; /** "Recorded", for a decision somebody signs. */ what?: string }) {
  return (
    <>
      That was not {what}. {serverMessage(error)}
      {error.isUnauthenticated && (
        <>
          {" "}
          {/* In a new tab: what was typed is only in this one. */}
          <a href="/dashboard" target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">Sign in in a new tab</a>, then try again here.
        </>
      )}
    </>
  );
}
