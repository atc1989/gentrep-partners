"use client";
import type { Me } from "@gs/api/shared";
import { Activity, Building2, ListChecks, LogOut, QrCode as QrIcon, Settings, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useId, useState, type ReactNode } from "react";
import { api, call, messageOf } from "@/lib/api";
import { getSupabase, googleProblem } from "@/lib/supabase";
import { Alert, Button, Skeleton, SkeletonRows, ToastProvider } from "../crm";

export type Area = { kind: "platform" } | { kind: "tenant"; slug: string };

const MeContext = createContext<{ me: Me; email: string; area: Area; signOut: () => Promise<void>; refreshMe: () => Promise<void> } | null>(null);
export const useAdmin = () => {
  const ctx = useContext(MeContext);
  if (!ctx) throw new Error("useAdmin outside AdminApp");
  return ctx;
};

type Phase = { name: "loading" } | { name: "ready"; me: Me; email: string } | { name: "blocked"; title: string; body: string } | { name: "error"; message: string };

const NAV: Record<Area["kind"] | "staff", { href: string; label: string; icon: LucideIcon; exact?: boolean }[]> = {
  platform: [
    { href: "/admin", label: "Tenants", icon: Building2, exact: true },
    { href: "/admin/reserved", label: "Reserved", icon: ListChecks },
    { href: "/admin/qr", label: "Main QR", icon: QrIcon },
    { href: "/admin/audit", label: "Audit log", icon: Activity },
    { href: "/admin/account", label: "Account", icon: Settings },
  ],
  tenant: [
    { href: "/admin", label: "Registrations", icon: Users, exact: true },
    { href: "/admin/site", label: "Site", icon: Building2 },
    { href: "/admin/account", label: "Account", icon: Settings },
  ],
  // A staff admin: the people they invited, and their own account. The API refuses the rest whatever the menu shows.
  staff: [
    { href: "/admin", label: "My invites", icon: Users, exact: true },
    { href: "/admin/account", label: "Account", icon: Settings },
  ],
};

/** The avatar at the end of the topbar. Shows who is signed in (which account!), then Account and, last, Sign out. */
function AccountMenu({ email, role, onSignOut }: { email: string; role: string; onSignOut: () => void }) {
  const id = useId();
  const close = (e: { currentTarget: HTMLElement }) => e.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
  return (
    <>
      <button type="button" className="cr-avatar" popoverTarget={id} aria-label={`Account menu, ${email}`} aria-haspopup="true">{(email[0] ?? "?").toUpperCase()}</button>
      <div id={id} popover="auto" className="cr-menu">
        <p className="cr-menu__who"><strong>{email}</strong><span>{role}</span></p>
        <hr />
        <Link href="/admin/account" className="cr-menu__item" onClick={close}><Settings size={16} strokeWidth={1.5} aria-hidden /> Account</Link>
        <button type="button" className="cr-menu__item" onClick={onSignOut}><LogOut size={16} strokeWidth={1.5} aria-hidden /> Sign out</button>
      </div>
    </>
  );
}

/**
 * The sign-in gate for the admin screens. A convenience only: it sends the wrong person to the right screen.
 * Data is protected by the API and the database, which check the caller on every request.
 */
export function AdminApp({ area, children }: { area: Area; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [phase, setPhase] = useState<Phase>({ name: "loading" });

  const signOut = async () => {
    await getSupabase().auth.signOut();
    router.replace("/admin/login");
  };

  /** Loads who is signed in again (after the business name changed) without the loading screen. */
  const refreshMe = async () => {
    const me = (await call(api.me.get())) as Me;
    setPhase((p) => (p.name === "ready" ? { ...p, me } : p));
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const sb = getSupabase();
      const { data } = await sb.auth.getSession();
      if (!data.session) {
        const problem = googleProblem(); // back from Google with nobody signed in: say why on the sign-in screen
        return router.replace(problem ? `/admin/login?reason=google_${problem}` : "/admin/login");
      }
      let me: Me;
      try {
        me = (await call(api.me.get())) as Me;
      } catch (e) {
        if (!cancelled) setPhase({ name: "error", message: messageOf(e) });
        return;
      }
      if (cancelled) return;
      if (area.kind === "platform") {
        if (!me.platform_admin) {
          await sb.auth.signOut();
          return router.replace("/admin/login?reason=not_platform");
        }
        if (me.aal !== "aal2") return router.replace("/admin/mfa");
      } else {
        if (!me.tenant && me.pending) return router.replace("/auth/confirm");
        if (!me.tenant || me.tenant.slug !== area.slug) {
          // A registrant who signed in to their own page is not an admin: send them to the admin sign-in but keep their
          // session, so opening /admin by mistake does not sign them out of /my.
          if (me.tenant) await sb.auth.signOut();
          return router.replace("/admin/login?reason=wrong_site");
        }
        if (me.tenant.status === "suspended") {
          return setPhase({ name: "blocked", title: "This site is suspended", body: "Contact the platform team to open it again. Nothing has been deleted." });
        }
      }
      setPhase({ name: "ready", me, email: data.session.user.email ?? "" });
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The frame appears at once and the page fills in: a skeleton, never a "Loading…" screen.
  if (phase.name === "loading") {
    return (
      <div className="cr-shell" aria-busy>
        <header className="cr-top"><Skeleton className="cr-skel--title" /><Skeleton className="cr-skel--avatar" /></header>
        <nav className="cr-side" aria-hidden>{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="cr-skel--nav" />)}</nav>
        <main className="cr-main"><SkeletonRows rows={3} /></main>
      </div>
    );
  }
  if (phase.name === "error") {
    return (
      <div className="cr-auth">
        <div className="cr-auth__card">
          <Alert tone="error" title="Could not open the admin" actions={<Button small onClick={() => location.reload()}>Try again</Button>}>{phase.message}</Alert>
        </div>
      </div>
    );
  }
  if (phase.name === "blocked") {
    return (
      <div className="cr-auth">
        <div className="cr-auth__card cr-section">
          <Alert tone="warn" title={phase.title}>{phase.body}</Alert>
          <Button onClick={signOut}>Sign out</Button>
        </div>
      </div>
    );
  }

  const staff = area.kind === "tenant" && phase.me.tenant?.role === "admin";
  const nav = NAV[staff ? "staff" : area.kind];
  const active = (n: (typeof nav)[number]) => (n.exact ? pathname === n.href : pathname === n.href || pathname.startsWith(`${n.href}/`));
  const contextName = area.kind === "platform" ? "Platform" : phase.me.tenant?.name ?? "";
  return (
    <MeContext.Provider value={{ me: phase.me, email: phase.email, area, signOut, refreshMe }}>
      <ToastProvider>
      <div className="cr-shell">
        <header className="cr-top">
          <span className="cr-top__title">Gentrep <span className="cr-muted" style={{ fontWeight: 400 }}>· {contextName}</span></span>
          <AccountMenu email={phase.email} role={area.kind === "platform" ? "Super admin" : staff ? "Admin, own invites" : "Site owner"} onSignOut={signOut} />
        </header>
        <nav className="cr-side" aria-label="Main">
          {nav.map((n) => (
            <Link key={n.href} href={n.href} className="cr-nav" aria-current={active(n) ? "page" : undefined}>
              <n.icon size={18} strokeWidth={1.5} aria-hidden /> {n.label}
            </Link>
          ))}
        </nav>
        <main className="cr-main">{children}</main>
        <nav className="cr-tabbar" aria-label="Main">
          {nav.map((n) => (
            <Link key={n.href} href={n.href} className="cr-tab" aria-current={active(n) ? "page" : undefined}>
              <n.icon size={20} strokeWidth={1.5} aria-hidden /> {n.label}
            </Link>
          ))}
        </nav>
      </div>
      </ToastProvider>
    </MeContext.Provider>
  );
}
