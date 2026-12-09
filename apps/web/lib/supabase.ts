"use client";
import { createBrowserClient } from "@supabase/ssr";
import { SUPABASE_KEY, SUPABASE_URL } from "./config";

// Used for sign-in, the second factor and image upload only. All data goes through the API.
// The session cookie is host-only (no Domain), so a sign-in on one tenant's address never reaches another's.
let client: ReturnType<typeof createBrowserClient> | null = null;

export function getSupabase() {
  client ??= createBrowserClient(SUPABASE_URL, SUPABASE_KEY, {
    cookieOptions: { sameSite: "lax", secure: typeof location !== "undefined" && location.protocol === "https:" },
  });
  return client;
}

/**
 * Sends the person to Google and back to `path` on THIS host: the session is host-only, and only the browser that
 * started the sign-in can finish it (PKCE). On return the client above swaps the code for a session by itself.
 * Google proves who the person is, nothing more: what they may see is decided by the database from their account.
 */
export async function signInWithGoogle(path: "/my" | "/admin") {
  const { error } = await getSupabase().auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${location.origin}${path}` } });
  if (error) throw error;
}

let googleReturn: "no_account" | "failed" | null | undefined;
/**
 * Why a return from Google left nobody signed in, read once per page load (the address is cleaned after).
 * Google sign-in never makes a new account (sign-ups are off), so "no account yet" is the usual reason.
 */
export function googleProblem() {
  if (googleReturn !== undefined || typeof location === "undefined") return googleReturn ?? null;
  const p = new URLSearchParams(location.search.slice(1) || location.hash.slice(1));
  googleReturn = !p.get("error") && !p.get("error_code") ? null : p.get("error_code") === "signup_disabled" ? "no_account" : "failed";
  // After this render: Next's router listens to history changes, and it must not be updated while a component renders.
  if (googleReturn) setTimeout(() => history.replaceState(null, "", location.pathname), 0);
  return googleReturn;
}
