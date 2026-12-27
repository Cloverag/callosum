import { headers } from "next/headers";
import type { AuthContext } from "@/lib/auth";

const API_ORIGIN = process.env.MERIDIAN_API_ORIGIN ?? "http://localhost:8000";

/**
 * Who is signed in, asked by the server while it renders, so the first HTML is the page and
 * not a wait. The API still decides, from the caller's own cookie.
 *
 * Any trouble answers `null` and `SessionGate` asks again from the browser: this only saves time.
 */
export async function readSession(): Promise<AuthContext | null> {
  const incoming = await headers();
  // Nobody is signed in, and the browser asks once more anyway.
  if (!incoming.get("cookie")) return null;
  const forward = new Headers({ Accept: "application/json" });
  for (const name of ["cookie", "x-forwarded-for"]) {
    const value = incoming.get(name);
    if (value) forward.set(name, value);
  }
  try {
    const response = await fetch(`${API_ORIGIN}/auth/context`, {
      headers: forward,
      cache: "no-store",
      signal: AbortSignal.timeout(1500),
    });
    return response.ok ? ((await response.json()) as AuthContext) : null;
  } catch {
    return null;
  }
}
