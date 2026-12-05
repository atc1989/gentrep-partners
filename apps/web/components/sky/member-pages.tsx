"use client";
import { NAME_PREFIXES, SITE_LIMITS, cleanText, normalizeMobile, showMobile, type MemberHome } from "@gs/api/shared";
import { Download, LogOut, Pencil, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, call, messageOf } from "@/lib/api";
import { CompareLines } from "./charts";
import { SkAlert, SkSelect, SkText } from "./fields";
import { Card, PeopleRows, downloadJson } from "./member-dashboard";
import { useMember } from "./member-app";
import { dayLabel, initials, lineSummary, myData, periods, plural } from "./member-data";

/** Invites: the weekly line at full width, then everyone who joined, by name. First name and date only. */
export function InvitesPage() {
  const { home } = useMember();
  const p = periods(home.weekly);
  const beforeTotal = p.before.reduce((a, b) => a + b, 0);
  return (
    <>
      <div className="sd-head"><h1 className="sd-hello">Invites</h1></div>
      <div className="sd-grid">
        <Card title="Invites per week" className="sd-s12 sd-wide">
          <div className="sd-legend">
            <span><i className="sd-swatch" aria-hidden /> Last 8 weeks</span>
            <span><i className="sd-swatch sd-swatch--dash" aria-hidden /> The 8 before</span>
          </div>
          <CompareLines now={p.now} before={p.before} nowWeeks={p.nowWeeks} />
          <p className="sd-sum">{lineSummary(p.now, p.nowWeeks, "invites")} The 8 weeks before: {beforeTotal}.</p>
        </Card>
        <Card title={home.invited === 0 ? "People I invited" : `People I invited · ${home.invited.toLocaleString("en-PH")}`} className="sd-s12 sd-wide" rule={home.invitees.length > 0}>
          {home.invitees.length === 0 ? (
            <p>No one has joined with your code yet. Share your QR from the dashboard and the first person will show up here.</p>
          ) : (
            <>
              <PeopleRows people={home.invitees} />
              {home.invited > home.invitees.length && <p className="sd-note">Showing the first {home.invitees.length} by name.</p>}
            </>
          )}
          <p className="sd-note">To protect their privacy, you see first names and the date they joined, nothing else.</p>
        </Card>
      </div>
    </>
  );
}

type Form = { name_prefix: string; full_name: string; mobile: string; city: string; category: string; address: string; source: string };
type Errors = Partial<Record<keyof Form, string>>;

const toForm = (me: MemberHome["me"]): Form => ({
  name_prefix: me.name_prefix ?? "", full_name: me.full_name, mobile: showMobile(me.mobile), city: me.city,
  category: me.category ?? "", address: me.address ?? "", source: me.source ?? "",
});

/** My details: read them, correct them, take a copy, or delete the registration. */
export function DetailsPage() {
  const { home, site, reload, signOut, markDeleted } = useMember();
  const { me } = home;
  const reg = site.settings;
  const hasCategory = reg.reg_categories.length > 0;
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState<Form>(() => toForm(me));
  const [errors, setErrors] = useState<Errors>({});
  const [alert, setAlert] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const set = (k: keyof Form) => (v: string) => setF((s) => ({ ...s, [k]: v }));

  useEffect(() => {
    if (!editing) setF(toForm(me));
  }, [me, editing]);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const next: Errors = {};
    if (cleanText(f.full_name).length < 2) next.full_name = "Enter your full name.";
    if (!normalizeMobile(f.mobile)) next.mobile = "Enter a Philippine mobile number, like 0917 123 4567.";
    if (cleanText(f.city).length < 2) next.city = "Enter your city.";
    if (hasCategory && !reg.reg_categories.includes(f.category)) next.category = "Choose one from the list.";
    if (reg.reg_show_address && !cleanText(f.address)) next.address = "Enter your address.";
    setErrors(next);
    setAlert(null);
    if (Object.keys(next).length) return void requestAnimationFrame(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
    setBusy(true);
    try {
      await call(
        api.member({ slug: site.slug }).put({
          name_prefix: f.name_prefix || null,
          full_name: f.full_name,
          mobile: f.mobile,
          city: f.city,
          category: hasCategory ? f.category : null,
          address: reg.reg_show_address ? f.address : null,
          source: reg.reg_show_source && cleanText(f.source) ? f.source : null,
        }),
      );
      await reload();
      setEditing(false);
      setSaved(true);
      requestAnimationFrame(() => edit.current?.focus());
    } catch (err) {
      setAlert(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function erase() {
    setBusy(true);
    try {
      await call(api.member({ slug: site.slug }).delete());
      dialog.current?.close();
      await markDeleted();
    } catch (err) {
      dialog.current?.close();
      setDeleting(false);
      setAlert(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  const label = reg.reg_category_label || "Category";
  return (
    <>
      <div className="sd-head"><h1 className="sd-hello">My details</h1></div>
      <div className="sd-grid">
        <Card
          title="Your registration"
          className="sd-s6 sd-wide"
          action={!editing && <button ref={edit} type="button" className="sd-pill sd-pill--page" onClick={() => { setSaved(false); setEditing(true); }}><Pencil size={20} aria-hidden /> Edit</button>}
        >
          {alert && <SkAlert tone="error">{alert}</SkAlert>}
          {saved && !editing && <p className="sk-ok" role="status">Saved.</p>}
          {editing ? (
            <form className="sd-form" onSubmit={save} noValidate>
              <SkSelect label="Title (optional)" autoComplete="honorific-prefix" value={f.name_prefix} onChange={set("name_prefix")} options={NAME_PREFIXES} empty="No title" />
              <SkText label="Full name" autoComplete="name" maxLength={100} value={f.full_name} onChange={set("full_name")} error={errors.full_name} />
              <SkText label="Mobile number" type="tel" autoComplete="tel" inputMode="tel" hint="Philippine number, like 0917 123 4567" value={f.mobile} onChange={set("mobile")} error={errors.mobile} />
              <SkText label="City" autoComplete="address-level2" maxLength={80} value={f.city} onChange={set("city")} error={errors.city} />
              {hasCategory && <SkSelect label={label} value={f.category} onChange={set("category")} options={reg.reg_categories} empty="Choose one" error={errors.category} />}
              {reg.reg_show_address && <div className="full"><SkText label="Address" autoComplete="street-address" maxLength={SITE_LIMITS.address} value={f.address} onChange={set("address")} error={errors.address} /></div>}
              {reg.reg_show_source && <div className="full"><SkText label="Where did you find us? (optional)" maxLength={SITE_LIMITS.source} value={f.source} onChange={set("source")} /></div>}
              <p className="sk-hint full">Your email is how you sign in, so it cannot be changed here.</p>
              <div className="sk-actions full" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(140px, max-content))" }}>
                <button type="submit" className="sk-btn sk-btn--primary" disabled={busy} aria-busy={busy}>{busy ? "Saving…" : "Save changes"}</button>
                <button type="button" className="sk-btn sk-btn--quiet" onClick={() => { setEditing(false); setErrors({}); setAlert(null); requestAnimationFrame(() => edit.current?.focus()); }}>Cancel</button>
              </div>
            </form>
          ) : (
            <>
              <div className="sd-person">
                <span className="sd-tile sd-tile--round" aria-hidden>{initials(me.full_name)}</span>
                <span style={{ minWidth: 0 }}>
                  <span className="sd-name" style={{ display: "block" }}>{[me.name_prefix, me.full_name].filter(Boolean).join(" ")}</span>
                  <span className="sd-sub">Member since {dayLabel(me.joined_at)}</span>
                </span>
              </div>
              <dl className="sd-facts">
                <div><dt>Email</dt><dd>{me.email}</dd></div>
                <div><dt>Mobile</dt><dd>{showMobile(me.mobile)}</dd></div>
                <div><dt>City</dt><dd>{me.city}</dd></div>
                {me.category && <div><dt>{label}</dt><dd>{me.category}</dd></div>}
                {me.address && <div><dt>Address</dt><dd>{me.address}</dd></div>}
                {me.source && <div><dt>Where you found us</dt><dd>{me.source}</dd></div>}
                <div><dt>Ref number</dt><dd>#{me.member_code}</dd></div>
                <div><dt>People who joined with you</dt><dd>{plural(home.invited, "person", "people")}</dd></div>
              </dl>
            </>
          )}
        </Card>

        <Card title="Your data" className="sd-s6 sd-wide">
          <p>{site.name} keeps these details to manage your registration, as the <a href="/privacy">privacy notice</a> says. You can take a copy, correct them, or delete them.</p>
          <div className="sk-actions" style={{ gridTemplateColumns: "1fr" }}>
            <button type="button" className="sk-btn sk-btn--line" onClick={() => downloadJson(myData(home, site.name), `${site.slug}-my-data.json`)}><Download size={20} aria-hidden /> Download my data</button>
            <button type="button" className="sk-btn sk-btn--line" onClick={() => void signOut()}><LogOut size={20} aria-hidden /> Sign out</button>
            <button type="button" className="sk-btn sk-btn--line" style={{ color: "var(--down)", borderColor: "var(--down)" }} onClick={() => { setDeleting(true); dialog.current?.showModal(); }}>
              <Trash2 size={20} aria-hidden /> Delete my registration
            </button>
          </div>
        </Card>
      </div>

      <dialog ref={dialog} className="sd-dialog" role="alertdialog" aria-labelledby="del-h" aria-describedby="del-d" onClose={() => setDeleting(false)}>
        <h2 id="del-h">Delete your registration?</h2>
        <p id="del-d">{site.name} will no longer have your details, and your sign-in is removed. People you invited stay registered. This cannot be undone.</p>
        <div className="sk-actions" style={{ gridTemplateColumns: "1fr" }}>
          <button type="button" className="sk-btn sk-btn--danger" disabled={busy} aria-busy={busy} onClick={() => void erase()}>{busy && deleting ? "Deleting…" : "Delete my registration"}</button>
          <button type="button" className="sk-btn sk-btn--quiet" onClick={() => dialog.current?.close()}>Keep it</button>
        </div>
      </dialog>
    </>
  );
}
