"use client";
import { GoogleLogo } from "../google-logo";
import { Eye, EyeOff } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { GOOGLE_SIGN_IN } from "@/lib/config";
import { getSupabase, signInWithGoogle } from "@/lib/supabase";
import { Alert, Button, Field, PageTitle } from "../crm";

const REASONS: Record<string, string> = {
  not_platform: "This sign-in is for the platform team. Use your own site's address to sign in.",
  wrong_site: "That account is not an admin of this site. Use the address of your own site, or ask the site owner to add you.",
  google_no_account: "There is no account for that Google address yet. If the site owner added you as an admin, use the email you registered with.",
  google_failed: "Google sign-in did not finish. Try again.",
};

/**
 * Email and password for both admin areas. A wrong email and a wrong password get the same sentence.
 * `google` adds the Google button (a tenant's admin screen only: the platform team signs in with a password and a code).
 */
export function LoginForm({ title, google }: { title: string; google?: boolean }) {
  const router = useRouter();
  const reason = REASONS[useSearchParams().get("reason") ?? ""];
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!email.trim() || !password) return setError("Enter your email and password.");
    setBusy(true);
    setError(null);
    const { error: err } = await getSupabase().auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
    if (err) {
      setBusy(false);
      if (err.code === "email_not_confirmed") return setError("Confirm your email first: open the link we sent you.");
      if (err.status === 429) return setError("Too many tries. Wait a minute and try again.");
      if (!err.status || err.status >= 500) return setError("We could not reach the server. Check your connection and try again.");
      return setError("That email and password do not match. Try again, or reset your password.");
    }
    router.replace("/admin");
  }

  return (
    <div className="cr-auth">
      <PageTitle>Sign in</PageTitle>
      <div className="cr-auth__card cr-card">
        <form className="cr-card__body cr-section" onSubmit={submit} noValidate>
          <h1>{title}</h1>
          {reason && <Alert tone="warn">{reason}</Alert>}
          {error && <Alert tone="error">{error}</Alert>}
          <Field label="Email">{(p) => <input className="cr-input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} {...p} />}</Field>
          <Field label="Password" aside={<Link href="/forgot">Forgot password?</Link>}>
            {(p) => (
              <div className="cr-pw">
                <input className="cr-input" type={show ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} {...p} />
                <button type="button" className="cr-btn cr-btn--ghost cr-pw__toggle" aria-label={show ? "Hide password" : "Show password"} aria-pressed={show} onClick={() => setShow((s) => !s)}>
                  {show ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
                </button>
              </div>
            )}
          </Field>
          <Button type="submit" variant="primary" block busy={busy}>Sign in</Button>
          {google && GOOGLE_SIGN_IN && (
            <>
              <hr className="cr-divider" />
              <Button block onClick={() => signInWithGoogle("/admin").catch(() => setError("Google sign-in is not available right now. Use your email and password."))}><GoogleLogo />Continue with Google</Button>
            </>
          )}
        </form>
      </div>
    </div>
  );
}
