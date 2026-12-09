"use client";
import { ACTOR, describe } from "@/lib/audit";
import { PASSWORD_MAX, PASSWORD_MIN, isEmail, type TeamMember } from "@gs/api/shared";
import { useState, type FormEvent } from "react";
import { api, call, messageOf } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { useLoad } from "@/lib/hooks";
import { getSupabase } from "@/lib/supabase";
import { useUrlParams } from "@/lib/url-state";
import { Button, CellStack, ConfirmDialog, Empty, LoadView, TextField, useToast } from "../crm";

export function PasswordForm() {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<{ password?: string; confirm?: string }>({});
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  async function submit(e: FormEvent) {
    e.preventDefault();
    const next: typeof errors = {};
    if (password.length < PASSWORD_MIN) next.password = `Use at least ${PASSWORD_MIN} characters. You have ${password.length}.`;
    else if (password.length > PASSWORD_MAX) next.password = `Use at most ${PASSWORD_MAX} characters.`;
    if (confirm !== password) next.confirm = "The two passwords are not the same. Type it again.";
    setErrors(next);
    if (next.password || next.confirm) return;
    setBusy(true);
    const { error } = await getSupabase().auth.updateUser({ password });
    setBusy(false);
    if (error) return setErrors({ password: error.message });
    setPassword("");
    setConfirm("");
    toast("Password changed.");
  }

  return (
    <form className="cr-section" onSubmit={submit} noValidate>
      <TextField label="New password" type="password" autoComplete="new-password" hint={`At least ${PASSWORD_MIN} characters. A passphrase of a few words works well.`} error={errors.password} value={password} onChange={setPassword} />
      <TextField label="Confirm new password" type="password" autoComplete="new-password" error={errors.confirm} value={confirm} onChange={setConfirm} />
      <div><Button type="submit" variant="primary" busy={busy}>Change password</Button></div>
    </form>
  );
}

export function TenantNameForm({ name, onSaved }: { name: string; onSaved?: (name: string) => void }) {
  const [value, setValue] = useState(name);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  async function submit(e: FormEvent) {
    e.preventDefault();
    const v = value.trim();
    if (v.length < 2 || v.length > 80) return setError("Use 2 to 80 characters.");
    setBusy(true);
    setError(null);
    try {
      await call(api.admin.account.patch({ name: v }));
      setValue(v);
      toast("Name saved.");
      onSaved?.(v);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="cr-section" onSubmit={submit} noValidate>
      <TextField label="Business name" maxLength={80} error={error} value={value} onChange={setValue} />
      <div><Button type="submit" variant="primary" busy={busy}>Save name</Button></div>
    </form>
  );
}

export function ActivityList() {
  const url = useUrlParams();
  const page = Math.max(1, Number(url.get("page")) || 1);
  const state = useLoad(() => call(api.admin.audit.get({ query: { page } })), [page]);
  return (
    <LoadView state={state}>
      {(data) =>
        data.rows.length === 0 ? (
          <Empty action={page > 1 ? <Button onClick={() => url.set({ page: null })}>Back to the first page</Button> : undefined}>{page > 1 ? "No more activity." : "Nothing has happened yet."}</Empty>
        ) : (
          <>
            <div className="hidden md:block cr-tablewrap">
              <table className="cr-table">
                <thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">What</th></tr></thead>
                <tbody>
                  {data.rows.map((r) => (
                    <tr key={r.id}>
                      <td className="tnum cr-muted">{formatDate(r.at)}</td>
                      <td>{ACTOR[r.actor_kind]}</td>
                      <td>{describe(r)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="md:hidden cr-cards">
              {data.rows.map((r) => (
                <div key={r.id} className="cr-rowcard">
                  <span className="cr-rowcard__top"><strong>{describe(r)}</strong></span>
                  <span className="cr-muted tnum" style={{ fontSize: 13 }}>{formatDate(r.at)} · {ACTOR[r.actor_kind]}</span>
                </div>
              ))}
            </div>
            {/* The audit call returns no total, so this is Previous/Next, not "n of total". */}
            <div className="cr-pager">
              <Button small disabled={page <= 1} onClick={() => url.set({ page: page - 1 === 1 ? null : String(page - 1) })}>Previous</Button>
              <Button small disabled={data.rows.length < data.page_size} onClick={() => url.set({ page: String(page + 1) })}>Next</Button>
            </div>
          </>
        )
      }
    </LoadView>
  );
}

/**
 * The site's team, for the owner. A staff admin is a person who registered on this site; they see only the people
 * who joined with their own invite code. Adding and removing are checked and logged by the database.
 */
export function TeamPanel() {
  const state = useLoad(() => call(api.admin.team.get()), []);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState<TeamMember | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const toast = useToast();

  async function add(e: FormEvent) {
    e.preventDefault();
    const address = email.trim().toLowerCase();
    if (!isEmail(address)) return setError("Enter the email the person registered with, like name@example.com.");
    setBusy(true);
    setError(null);
    try {
      await call(api.admin.team.post({ email: address }));
      setEmail("");
      toast("Admin added.");
      state.reload();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!leaving) return;
    setBusy(true);
    setRemoveError(null);
    try {
      await call(api.admin.team({ id: leaving.user_id }).delete());
      setLeaving(null);
      toast("Admin removed.");
      state.reload();
    } catch (err) {
      setRemoveError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  const role = (m: TeamMember) => (m.role === "owner" ? "Owner" : "Admin");
  const sees = (m: TeamMember) => (m.role === "owner" ? "Everyone" : `${m.invited} invited with #${m.member_code}`);
  return (
    <div className="cr-section">
      <LoadView state={state}>
        {(team) => (
          <>
            <div className="hidden md:block cr-tablewrap">
              <table className="cr-table">
                <thead><tr><th scope="col">Person</th><th scope="col">Role</th><th scope="col">Sees</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {team.map((m) => (
                    <tr key={m.user_id}>
                      <td><CellStack title={m.full_name} sub={m.email} /></td>
                      <td>{role(m)}</td>
                      <td className="tnum">{sees(m)}</td>
                      <td style={{ textAlign: "right" }}>{m.role === "admin" && <Button small onClick={() => setLeaving(m)}>Remove</Button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="md:hidden cr-cards">
              {team.map((m) => (
                <div key={m.user_id} className="cr-rowcard">
                  <span className="cr-rowcard__top"><strong>{m.full_name}</strong><span className="cr-muted" style={{ fontSize: 13 }}>{role(m)}</span></span>
                  <span className="cr-muted" style={{ fontSize: 13 }}>{m.email}</span>
                  <span className="cr-muted tnum" style={{ fontSize: 13 }}>Sees: {sees(m)}</span>
                  {m.role === "admin" && <div><Button small onClick={() => setLeaving(m)}>Remove</Button></div>}
                </div>
              ))}
            </div>
          </>
        )}
      </LoadView>
      <form className="cr-section" onSubmit={add} noValidate>
        <TextField label="Add an admin by email" type="email" autoComplete="off" hint="The person must have registered on your site. They sign in with that email and see only the people who joined with their own invite code." error={error} value={email} onChange={setEmail} />
        <div><Button type="submit" variant="primary" busy={busy && !leaving}>Add admin</Button></div>
      </form>
      <ConfirmDialog open={leaving !== null} title="Remove this admin?" confirmLabel="Remove admin" busy={busy} error={removeError} onConfirm={remove} onCancel={() => { setLeaving(null); setRemoveError(null); }}>
        <p>{leaving?.full_name} will no longer see the people they invited in the admin. They stay registered, and you can add them again. The removal is logged.</p>
      </ConfirmDialog>
    </div>
  );
}
