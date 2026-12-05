"use client";
import type { MemberCard } from "@gs/api/shared";
import { CircleAlert } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { api, ApiError, call, messageOf } from "@/lib/api";
import { useInviteTools } from "./invite-tools";

type State =
  | { kind: "loading" }
  | { kind: "ok"; card: MemberCard }
  | { kind: "invalid" }
  | { kind: "limited" }
  | { kind: "error"; message: string };

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/**
 * "My invite QR". The private token arrives in the address after # (the emailed link), so it never reaches a server
 * log, a referrer or a query string. It is read once, sent in the body of one API call, and kept nowhere else.
 */
export function MemberQr({ slug, name }: { slug: string; name: string }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const heading = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    const token = new URLSearchParams(location.hash.slice(1)).get("k") ?? "";
    if (!TOKEN_RE.test(token)) return setState({ kind: "invalid" });
    setState({ kind: "loading" });
    try {
      setState({ kind: "ok", card: await call(api.public.sites({ slug }).card.post({ token })) });
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      setState(status === 404 ? { kind: "invalid" } : status === 429 ? { kind: "limited" } : { kind: "error", message: messageOf(e) });
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (state.kind === "ok") heading.current?.focus(); // announces the page to a screen reader once it is ready
  }, [state.kind]);

  if (state.kind === "loading") {
    return (
      <div className="sk-status" role="status" aria-busy="true">
        <h1 className="sk-h3">Your invite QR</h1>
        <p className="sk-muted">Opening your page…</p>
        <div className="sk-skeleton" aria-hidden />
      </div>
    );
  }

  if (state.kind === "invalid" || state.kind === "limited" || state.kind === "error") {
    const text =
      state.kind === "invalid" ? { h: "This link does not work", p: "It may be incomplete or no longer valid. Open the link from your email again, or register to get a new one." }
      : state.kind === "limited" ? { h: "Too many tries", p: "Wait a minute, then try again." }
      : { h: "We could not open your page", p: state.message };
    return (
      <div className="sk-status" role="status">
        <h1 className="sk-h3" style={{ display: "flex", gap: 8, alignItems: "center" }}><CircleAlert size={24} aria-hidden /> {text.h}</h1>
        <p className="sk-body sk-muted">{text.p}</p>
        <div className="sk-actions">
          {state.kind !== "invalid" && <button type="button" className="sk-btn sk-btn--primary" onClick={() => void load()}>Retry</button>}
          <Link href="/registration" className="sk-btn sk-btn--line">Register</Link>
        </div>
      </div>
    );
  }

  return <Card state={state} slug={slug} name={name} heading={heading} />;
}

function Card({ state, slug, name, heading }: { state: { card: MemberCard }; slug: string; name: string; heading: RefObject<HTMLHeadingElement | null> }) {
  const { member_code: code, invited } = state.card;
  const tools = useInviteTools({ slug, name, code });
  return (
    <div className="sk-status sk-qrcard">
      <h1 className="sk-h3" ref={heading} tabIndex={-1}>Your invite QR</h1>
      <p className="sk-muted sk-noprint">People who scan this register with {name} and are counted as invited by you.</p>
      <p className="sk-printonly sk-body">Scan to register with {name}</p>
      <div className="sk-qr">{tools.qrCode(240)}</div>
      <p className="sk-ref">Ref number #{code}</p>
      <p className="sk-linktext">{tools.link}</p>
      {tools.buttons}
      <p className="sk-small sk-muted sk-noprint" role="status" aria-live="polite">{tools.note}</p>
      <p className="sk-body sk-noprint">
        {invited === 0 ? "No one has joined with your code yet. Share your QR and the first person will show up here."
          : invited === 1 ? "1 person joined with your code."
          : `${invited} people joined with your code.`}
      </p>
      <p className="sk-body sk-noprint">
        <Link href="/my">Sign in to see your dashboard</Link>
      </p>
    </div>
  );
}
