"use client";
import { showMobile, type MemberHome } from "@gs/api/shared";
import { ArrowDown, ArrowUp, Award, Check, Download, Mail, Megaphone, Minus, Share2, UserPlus, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { AreaTrend, CompareLines } from "./charts";
import { useInviteTools } from "./invite-tools";
import { useMember } from "./member-app";
import { change, dayLabel, firstName, goalsFor, greeting, initials, lineSummary, myData, periods, plural, running, weekLabel } from "./member-data";

// The member dashboard: seven cards, each answering one question the person acts on (playbook: Sky 04 - Dashboard).
// Nothing here ranks people, shows anyone's contact details, or animates.

const order = (phone: number, tablet: number): CSSProperties => ({ "--o1": phone, "--o2": tablet } as CSSProperties);

export function Card({ title, action, rule, className = "", style, children, id }: { title: string; action?: ReactNode; rule?: boolean; className?: string; style?: CSSProperties; children: ReactNode; id?: string }) {
  const h = `${id ?? title.replace(/\W+/g, "-").toLowerCase()}-h`;
  return (
    <section className={`sd-card ${className}`} style={style} aria-labelledby={h} id={id}>
      <div className={`sd-card__head${rule ? " sd-card__head--rule" : ""}`}>
        <h2 className="sd-title" id={h}>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export const SeeDetails = ({ href, label }: { href: string; label: string }) => (
  <Link href={href} className="sd-pill sd-pill--page" aria-label={label}>See details</Link>
);

export function downloadJson(data: unknown, filename: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** The invite list as rows: first name and join date. Never an email, mobile, city or code (privacy). */
export function PeopleRows({ people, limit }: { people: MemberHome["invitees"]; limit?: number }) {
  const shown = limit ? people.slice(0, limit) : people;
  return (
    <ul className={`sd-rows${limit ? "" : " sd-two"}`}>
      {shown.map((p, i) => (
        <li key={`${p.first_name}-${p.joined_at}-${i}`} className="sd-row">
          <span className="sd-tile sd-tile--round" aria-hidden>{initials(p.first_name)}</span>
          <span className="sd-row__main" style={{ gap: 0 }}>
            <span className="sd-name">{p.first_name}</span>
            <span className="sd-sub">Joined {dayLabel(p.joined_at)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function Dashboard() {
  const { home, site } = useMember();
  const { me, invited } = home;
  const p = periods(home.weekly);
  const run = running(home);
  const chip = change(p.now);
  const tools = useInviteTools({ slug: site.slug, name: site.name, code: me.member_code });
  const goals = goalsFor(invited);
  const ChipIcon = chip.tone === "up" ? ArrowUp : chip.tone === "down" ? ArrowDown : Minus;
  const nowTotal = p.now.reduce((a, b) => a + b, 0);
  const beforeTotal = p.before.reduce((a, b) => a + b, 0);
  const anyInvites = nowTotal + beforeTotal > 0;
  const contact = site.settings.contact_email;
  const goalIcons: LucideIcon[] = [UserPlus, Users, Award];
  const note = home.note;
  const label = site.settings.reg_category_label || "Category";

  return (
    <>
      <div className="sd-head">
        <h1 className="sd-hello">{greeting()}, <em>{firstName(me.full_name)}</em>!</h1>
        <button type="button" className="sk-btn sk-btn--primary sk-btn--block-phone" onClick={() => void tools.shareOrCopy()}>
          <Share2 size={20} aria-hidden /> Share my invite
        </button>
      </div>

      <div className="sd-bar" role="toolbar" aria-label="Tools">
        <button type="button" className="sd-pill" onClick={() => downloadJson(myData(home, site.name), `${site.slug}-my-data.json`)}>
          <Download size={20} aria-hidden /> Download my data
        </button>
        {contact && <a className="sd-pill" href={`mailto:${contact}`}><Mail size={20} aria-hidden /> Contact {site.name}</a>}
      </div>
      <p className="sd-note" role="status" aria-live="polite" style={{ marginTop: -16, minHeight: 0 }}>{tools.note}</p>

      <div className="sd-grid">
        <Card title="Invites per week" className="sd-s3" style={order(4, 1)}>
          {anyInvites ? (
            <>
              <div className="sd-legend">
                <span><i className="sd-swatch" aria-hidden /> Last 8 weeks</span>
                <span><i className="sd-swatch sd-swatch--dash" aria-hidden /> The 8 before</span>
              </div>
              <CompareLines now={p.now} before={p.before} nowWeeks={p.nowWeeks} />
              <p className="sd-sum">{lineSummary(p.now, p.nowWeeks, "invites")} The 8 weeks before: {beforeTotal}.</p>
            </>
          ) : (
            <div className="sd-empty">
              <p>No one has joined with your code yet.</p>
              <button type="button" className="sk-btn sk-btn--primary" onClick={() => void tools.shareOrCopy()}>Share my invite</button>
            </div>
          )}
        </Card>

        <section className="sd-card sd-feature sd-s3" style={order(3, 2)} aria-labelledby="note-h">
          <span className="sd-mark" aria-hidden><Megaphone size={20} strokeWidth={1.5} /></span>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <h2 className="sd-title" id="note-h">{note?.title || (note ? `A message from ${site.name}` : `Welcome to ${site.name}`)}</h2>
            <p>{note?.text || "Share your QR with people you know. When they register, they show up here as people who joined with you."}</p>
          </div>
          {contact && note ? (
            <a className="sd-pill" href={`mailto:${contact}`}>Contact us</a>
          ) : (
            <button type="button" className="sd-pill" onClick={() => void tools.shareOrCopy()}>Share my invite</button>
          )}
        </section>

        <Card title="People who joined with you" className="sd-s3" style={order(2, 3)}>
          <div className="sd-big">
            <strong>{invited.toLocaleString("en-PH")}</strong>
            <span className={`sd-delta sd-delta--${chip.tone}`}><ChipIcon size={14} aria-hidden /> {chip.text}</span>
          </div>
          <AreaTrend values={run} weeks={p.nowWeeks} />
          <p className="sd-sum">
            {plural(nowTotal, "person", "people")} joined in the last 8 weeks, from week of {weekLabel(p.nowWeeks[0])}. Total went from {run[0] - p.now[0]} to {run.at(-1)}.
          </p>
        </Card>

        <Card title="Invite goals" className="sd-s3" style={order(5, 4)}>
          <ul className="sd-rows">
            {goals.map((g, i) => {
              const Icon = goalIcons[i] ?? Award;
              const done = invited >= g;
              return (
                <li key={g} className="sd-row">
                  <span className="sd-tile" aria-hidden><Icon size={20} strokeWidth={1.5} /></span>
                  <span className="sd-row__main">
                    <span className="sd-row__top">
                      <span>Invite {g} people</span>
                      <b>{done ? <><Check size={14} aria-hidden style={{ display: "inline", verticalAlign: "-2px" }} /> Done</> : `${invited} of ${g}`}</b>
                    </span>
                    <span className="sd-track" role="progressbar" aria-label={`Invite ${g} people`} aria-valuemin={0} aria-valuemax={g} aria-valuenow={Math.min(invited, g)}>
                      <span style={{ width: `${Math.min(100, (invited / g) * 100)}%` }} />
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        </Card>

        <Card title="My details" className="sd-s3" style={order(7, 6)} action={<SeeDetails href="/my/details" label="See all my details" />}>
          <div className="sd-person">
            <span className="sd-tile sd-tile--round" aria-hidden>{initials(me.full_name)}</span>
            <span style={{ minWidth: 0 }}>
              <span className="sd-name" style={{ display: "block" }}>{[me.name_prefix, me.full_name].filter(Boolean).join(" ")}</span>
              <span className="sd-sub">Member since {dayLabel(me.joined_at)}</span>
            </span>
          </div>
          <dl className="sd-facts">
            <div className="full"><dt>Email</dt><dd>{me.email}</dd></div>
            <div><dt>Mobile</dt><dd>{showMobile(me.mobile)}</dd></div>
            <div><dt>City</dt><dd>{me.city}</dd></div>
            {me.category && <div><dt>{label}</dt><dd>{me.category}</dd></div>}
            <div><dt>Ref number</dt><dd>#{me.member_code}</dd></div>
          </dl>
        </Card>

        <Card title="My invite QR" id="invite-qr" className="sd-s6 sd-wide sd-qrcard" style={order(1, 5)}>
          <div className="sd-qr">
            <div className="sk-qr">{tools.qrCode(184)}</div>
            <div className="sd-qr__side">
              <p className="sk-printonly sk-body">Scan to register with {site.name}</p>
              <p className="sd-ref">Ref number #{me.member_code}</p>
              <p className="sk-linktext" style={{ textAlign: "left" }}>{tools.link}</p>
              <p className="sd-note">People who scan this register with {site.name} and are counted as invited by you.</p>
              {tools.buttons}
            </div>
          </div>
        </Card>

        <Card title="People I invited" className="sd-s3" style={order(6, 7)} rule={home.invitees.length > 0} action={<SeeDetails href="/my/invites" label="See everyone I invited" />}>
          {home.invitees.length === 0 ? (
            <div className="sd-empty">
              <p>No one has joined with your code yet.</p>
              <button type="button" className="sk-btn sk-btn--quiet" onClick={() => void tools.shareOrCopy()}>Share my invite</button>
            </div>
          ) : (
            <>
              <PeopleRows people={home.invitees} limit={4} />
              {home.invitees.length > 4 && <p className="sd-note">and {home.invitees.length - 4} more</p>}
            </>
          )}
        </Card>
      </div>
    </>
  );
}
