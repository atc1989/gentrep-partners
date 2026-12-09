"use client";
import { GoogleLogo } from "../google-logo";
import { cleanText, isEmail, type MemberHome } from "@gs/api/shared";
import { CircleAlert, LogOut } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ApiError, api, call, messageOf } from "@/lib/api";
import { GOOGLE_SIGN_IN } from "@/lib/config";
import { getSupabase, googleProblem, signInWithGoogle } from "@/lib/supabase";
import { logoUrl, type SiteData } from "@/lib/site";
import { SkAlert, SkText } from "./fields";
import { initials } from "./member-data";

// The signed-in side of a tenant's public site: a registrant's own dashboard (playbook: Sky 04 - Dashboard).
// This gate is a convenience: it shows the sign-in form or the right message. The data is protected by the API and the
// database, which decide who the caller is from the token on every request (docs/THREAT_MODEL.md T31).

type Phase =
  | { name: "checking" }
  | { name: "signedout" }
  | { name: "loading" }
  | { name: "ready"; home: MemberHome }
  | { name: "denied" }
  | { name: "deleted" }
  | { name: "error"; message: string };

type Ctx = { home: MemberHome; site: SiteData; reload: () => Promise<void>; signOut: () => Promise<void>; markDeleted: () => Promise<void> };
const MemberContext = createContext<Ctx | null>(null);
export const useMember = () => {
  const ctx = useContext(MemberContext);
  if (!ctx) throw new Error("useMember outside MemberApp");
  return ctx;
};

const TABS = [
  { href: "/my", label: "Dashboard", exact: true },
  { href: "/my/invites", label: "Invites" },
  { href: "/my/details", label: "My details" },
];

export function Brand({ site }: { site: SiteData }) {
  const logo = logoUrl(site.settings);
  return (
    <Link href="/my" className="sk-brand sd-mark-link">
      {logo ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={logo} alt={site.name} /> : site.name}
    </Link>
  );
}

export function MemberApp({ site, children }: { site: SiteData; children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>({ name: "checking" });
  const slug = site.slug;

  const fetchHome = useCallback(async (): Promise<Phase> => {
    try {
      return { name: "ready", home: (await call(api.member({ slug }).get())) as MemberHome };
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) return { name: "denied" };
      if (e instanceof ApiError && e.status === 401) {
        await getSupabase().auth.signOut(); // a session the server no longer accepts
        return { name: "signedout" };
      }
      return { name: "error", message: messageOf(e) };
    }
  }, [slug]);

  const start = useCallback(async () => {
    const { data } = await getSupabase().auth.getSession();
    if (!data.session) return setPhase({ name: "signedout" });
    setPhase({ name: "loading" });
    setPhase(await fetchHome());
  }, [fetchHome]);

  useEffect(() => {
    void start();
  }, [start]);

  // The numbers change when people join: look again when the person comes back to the tab, without a loading flash.
  const reload = useCallback(async () => {
    const next = await fetchHome();
    if (next.name === "ready" || next.name === "signedout" || next.name === "denied") setPhase(next);
  }, [fetchHome]);
  const ready = phase.name === "ready";
  useEffect(() => {
    if (!ready) return;
    const again = () => document.visibilityState === "visible" && void reload();
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, [ready, reload]);

  const signOut = useCallback(async () => {
    await getSupabase().auth.signOut();
    setPhase({ name: "signedout" });
  }, []);
  const markDeleted = useCallback(async () => {
    await getSupabase().auth.signOut(); // the sign-in account is removed too when nothing else uses it
    setPhase({ name: "deleted" });
  }, []);

  if (phase.name === "ready") {
    return (
      <MemberContext.Provider value={{ home: phase.home, site, reload, signOut, markDeleted }}>
        <Shell site={site} home={phase.home} signOut={signOut}>{children}</Shell>
      </MemberContext.Provider>
    );
  }

  if (phase.name === "checking" || phase.name === "loading") {
    return (
      <Plain site={site}>
        <div className="sd-grid" role="status" aria-busy="true" aria-label="Opening your page">
          {[0, 1, 2].map((i) => <div key={i} className="sd-skel sd-s3 sd-wide" aria-hidden />)}
        </div>
      </Plain>
    );
  }

  if (phase.name === "signedout") return <Plain site={site}><SignIn site={site} /></Plain>;

  if (phase.name === "deleted") {
    return (
      <Plain site={site}>
        <div className="sk-card sk-status sk-narrow" role="status">
          <h1 className="sk-h3">Your registration was deleted</h1>
          <p className="sk-muted">{site.name} no longer has your details. You have been signed out.</p>
          <Link href="/" className="sk-btn sk-btn--quiet sk-btn--block-phone" style={{ alignSelf: "flex-start" }}>Back to {site.name}</Link>
        </div>
      </Plain>
    );
  }

  if (phase.name === "denied") {
    return (
      <Plain site={site}>
        <div className="sk-card sk-status sk-narrow">
          <h1 className="sk-h3" style={{ display: "flex", gap: 8, alignItems: "center" }}><CircleAlert size={24} aria-hidden /> This account is not registered here</h1>
          <p className="sk-muted">You are signed in, but not with the email you registered with {site.name}. Sign out and ask for a link at that address, or register.</p>
          <div className="sk-actions">
            <button type="button" className="sk-btn sk-btn--primary" onClick={() => void signOut()}><LogOut size={20} aria-hidden /> Sign out</button>
            <Link href="/registration" className="sk-btn sk-btn--line">Register</Link>
          </div>
        </div>
      </Plain>
    );
  }

  return (
    <Plain site={site}>
      <div className="sk-card sk-status sk-narrow">
        <h1 className="sk-h3" style={{ display: "flex", gap: 8, alignItems: "center" }}><CircleAlert size={24} aria-hidden /> We could not open your page</h1>
        <p className="sk-muted">{phase.message}</p>
        <button type="button" className="sk-btn sk-btn--primary" style={{ alignSelf: "flex-start" }} onClick={() => void start()}>Try again</button>
      </div>
    </Plain>
  );
}

/** A bare page for the states with no dashboard behind them: the name, then one card. */
function Plain({ site, children }: { site: SiteData; children: ReactNode }) {
  return (
    <>
      <header className="sk-wrap"><div className="sk-nav"><Brand site={site} /></div></header>
      <main className="sk-wrap sk-main" id="main" style={{ paddingTop: 16 }}>{children}</main>
    </>
  );
}

function SignIn({ site }: { site: SiteData }) {
  const [email, setEmail] = useState("");
  // Back from Google with nobody signed in: Google sign-in never makes an account, the emailed link does.
  const [error, setError] = useState<string | null>(() => {
    const problem = googleProblem();
    return problem === "no_account" ? "There is no sign-in for that Google address yet. Enter the email you registered with and we will send a link. After that first time, Google works too."
      : problem ? "Google sign-in did not finish. Try again, or use your email." : null;
  });
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  // This page stays put, so drop Google's error from the address: a reload should not show the message again.
  useEffect(() => { if (googleProblem()) history.replaceState(null, "", location.pathname); }, []);

  useEffect(() => {
    if (sent) heading.current?.focus();
  }, [sent]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const address = cleanText(email).toLowerCase();
    if (!isEmail(address)) return setError("Enter the email you registered with, like name@example.com.");
    setBusy(true);
    setError(null);
    try {
      await call(api.public.sites({ slug: site.slug })["member-login"].post({ email: address }));
      setSent(address);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <div className="sk-card sk-status sk-narrow" role="status">
        <h1 className="sk-h3" ref={heading} tabIndex={-1}>Check your email</h1>
        <p className="sk-body">If {sent} is registered with {site.name}, we sent a link to sign in. It works once and expires in 1 hour. Look in your spam folder too.</p>
        <button type="button" className="sk-btn sk-btn--quiet sk-btn--block-phone" style={{ alignSelf: "flex-start" }} onClick={() => setSent(null)}>Use a different email</button>
      </div>
    );
  }

  return (
    <form className="sk-card sk-form sk-narrow" onSubmit={submit} noValidate>
      <div className="sk-status">
        <h1 className="sk-h3">Sign in to your page</h1>
        <p className="sk-muted">Enter the email you registered with. We send a link that works once: no password to remember.</p>
      </div>
      {error && <SkAlert tone="error">{error}</SkAlert>}
      <SkText label="Email" type="email" autoComplete="email" inputMode="email" value={email} onChange={setEmail} />
      {/* Two ways in, so both buttons span the card like the field above and line up; "or" says they are alternatives. */}
      <button type="submit" className="sk-btn sk-btn--primary sk-btn--block" disabled={busy} aria-busy={busy}>{busy ? "Sending…" : "Send me a link"}</button>
      {GOOGLE_SIGN_IN && <div className="sk-or sk-small sk-muted">or</div>}
      {GOOGLE_SIGN_IN && (
        <button type="button" className="sk-btn sk-btn--line sk-btn--block" onClick={() => signInWithGoogle("/my").catch(() => setError("Google sign-in is not available right now. Use your email."))}><GoogleLogo />Continue with Google</button>
      )}
      <p className="sk-small sk-muted">Not registered yet? <Link href="/registration">Register with {site.name}</Link>.</p>
    </form>
  );
}

function Shell({ site, home, signOut, children }: { site: SiteData; home: MemberHome; signOut: () => Promise<void>; children: ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !menu.current?.contains(e.target as Node) && !trigger.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus(); // closing returns focus to what opened it
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  return (
    <div className="sd">
      <header className="sd-top">
        <Brand site={site} />
        <nav className="sd-tabs" aria-label="Your page">
          {TABS.map((t) => (
            <Link key={t.href} href={t.href} className="sd-tab" aria-current={(t.exact ? pathname === t.href : pathname.startsWith(t.href)) ? "page" : undefined}>{t.label}</Link>
          ))}
        </nav>
        <div className="sd-actions">
          <button ref={trigger} type="button" className="sd-avatar" aria-label={`Account menu for ${home.me.full_name}`} aria-expanded={open} aria-haspopup="true" onClick={() => setOpen((o) => !o)}>
            {initials(home.me.full_name)}
          </button>
        </div>
        {open && (
          <div className="sd-menu" ref={menu}>
            <p><b style={{ fontWeight: 500 }}>{home.me.full_name}</b><br /><span className="sd-sub">{home.me.email}</span></p>
            <button type="button" onClick={() => void signOut()}><LogOut size={20} aria-hidden /> Sign out</button>
          </div>
        )}
      </header>
      <main id="main" className="sd" style={{ padding: 0, gap: 24 }}>{children}</main>
      <footer className="sd-foot">
        <Link href="/privacy">Privacy notice</Link>
        <span style={{ display: "inline-flex", alignItems: "center", minHeight: 44 }}>Site by Gentrep</span>
      </footer>
    </div>
  );
}
