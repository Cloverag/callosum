"use client";

import { useEffect } from "react";
import "./globals.css";
import { isStale, reloadIfStale } from "@/lib/stale-page";
import { THEME_SCRIPT } from "@/components/theme";

/**
 * The root layout itself failed, so this replaces the whole document. It brings its own tokens and
 * its own theme script, or a reader who chose dark gets a white flash. It uses no component of
 * ours: any of them could be what broke.
 */
export default function GlobalError({
  error,
}: {
  error: Error & { digest?: string };
}) {
  const stale = isStale(error);
  useEffect(() => {
    console.error("Root layout render failed:", error);
    reloadIfStale(error);
  }, [error]);

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <title>{stale ? "Meridian was updated" : "Meridian could not start"}</title>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body
        style={{
          background: "var(--surface)",
          color: "var(--foreground)",
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          padding: "1rem",
          fontFamily: "ui-sans-serif, system-ui, sans-serif",
        }}
      >
        <main
          style={{
            maxWidth: "28rem",
            background: "var(--surface-raised)",
            border: "1px solid var(--border)",
            borderRadius: "10px",
            padding: "2rem",
          }}
        >
          <h1 style={{ fontSize: "1.5rem", fontWeight: 600, margin: 0, letterSpacing: "-0.02em" }}>
            {stale ? "Meridian was updated" : "Meridian could not start"}
          </h1>
          <p style={{ margin: "0.5rem 0 0", fontSize: "0.875rem", color: "var(--muted-foreground)" }}>
            {stale ? "This page is from before the update. Reload it to go on." : "Something broke before any page could open. Your board’s record has not been changed."}
          </p>
          <button
            type="button"
            // The whole document failed, so only a whole new one helps.
            onClick={() => window.location.reload()}
            style={{
              marginTop: "1.5rem",
              height: "2.5rem",
              padding: "0 1rem",
              fontSize: "0.875rem",
              fontWeight: 500,
              borderRadius: "8px",
              border: 0,
              background: "var(--accent)",
              color: "var(--accent-foreground)",
              cursor: "pointer",
            }}
          >
            {stale ? "Reload" : "Try again"}
          </button>
          {error.digest && (
            <p style={{ margin: "1.5rem 0 0", fontSize: "0.75rem", color: "var(--muted-foreground)" }}>
              If you report it, give this reference: {error.digest}
            </p>
          )}
        </main>
      </body>
    </html>
  );
}
