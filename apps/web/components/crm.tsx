"use client";
// CRM parts used by both admin areas (playbook: 04 - Design System/CRM/02 - Components). Small on purpose.
import { Check as CheckIcon, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, CircleX, Clock, Copy, Info, RefreshCw, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";
import type { Loaded } from "@/lib/hooks";

type Variant = "primary" | "secondary" | "ghost" | "danger";

export function Button({ variant = "secondary", small, block, busy, className = "", children, ...rest }: ComponentProps<"button"> & { variant?: Variant; small?: boolean; block?: boolean; busy?: boolean }) {
  return (
    <button
      type="button"
      {...rest}
      disabled={rest.disabled || busy}
      aria-busy={busy || undefined}
      className={`cr-btn cr-btn--${variant}${small ? " cr-btn--sm" : ""}${block ? " cr-btn--block" : ""} ${className}`}
    >
      {busy ? "Working…" : children}
    </button>
  );
}

/** `aside` sits at the right end of the label line (sign-in: "Forgot password?"). */
export function Field({ label, hint, error, aside, children, id }: { label: string; hint?: string; error?: string | null; aside?: ReactNode; children: (p: { id: string; "aria-describedby"?: string; "aria-invalid"?: true }) => ReactNode; id?: string }) {
  const auto = useId();
  const fid = id ?? auto;
  const describedBy = [hint && !error && `${fid}-hint`, error && `${fid}-err`].filter(Boolean).join(" ") || undefined;
  const labelEl = <label className="cr-label" htmlFor={fid}>{label}</label>;
  return (
    <div className="cr-field">
      {aside ? <div className="cr-label-row">{labelEl}{aside}</div> : labelEl}
      {children({ id: fid, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined })}
      {hint && !error && <p className="cr-hint" id={`${fid}-hint`}>{hint}</p>}
      {error && (
        <p className="cr-error" id={`${fid}-err`}>
          <CircleX size={14} aria-hidden /> {error}
        </p>
      )}
    </div>
  );
}

export function TextField({ label, hint, error, value, onChange, type = "text", ...rest }: { label: string; hint?: string; error?: string | null; value: string; onChange: (v: string) => void; type?: string } & Omit<ComponentProps<"input">, "onChange" | "value" | "type">) {
  return (
    <Field label={label} hint={hint} error={error}>
      {(p) => <input className="cr-input" type={type} value={value} onChange={(e) => onChange(e.target.value)} {...p} {...rest} />}
    </Field>
  );
}

export function TextArea({ label, hint, error, value, onChange, ...rest }: { label: string; hint?: string; error?: string | null; value: string; onChange: (v: string) => void } & Omit<ComponentProps<"textarea">, "onChange" | "value">) {
  return (
    <Field label={label} hint={hint} error={error}>
      {(p) => <textarea className="cr-input" value={value} onChange={(e) => onChange(e.target.value)} {...p} {...rest} />}
    </Field>
  );
}

export function Check({ label, checked, onChange, hint }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  const id = useId();
  return (
    <div>
      <div className="cr-check">
        <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-describedby={hint ? `${id}-h` : undefined} />
        <label htmlFor={id}>{label}</label>
      </div>
      {hint && <p className="cr-hint" id={`${id}-h`} style={{ marginLeft: 28 }}>{hint}</p>}
    </div>
  );
}

const TONES = { up: CircleCheck, warn: Clock, down: CircleX, muted: Info } as const;
export function Badge({ tone, children }: { tone: keyof typeof TONES; children: ReactNode }) {
  const Icon = TONES[tone];
  return (
    <span className={`cr-badge cr-badge--${tone}`}>
      <Icon size={12} aria-hidden /> {children}
    </span>
  );
}

const ALERT_ICON = { error: CircleAlert, warn: CircleAlert, ok: CircleCheck, info: Info } as const;
export function Alert({ tone = "info", title, children, actions }: { tone?: keyof typeof ALERT_ICON; title?: string; children?: ReactNode; actions?: ReactNode }) {
  const Icon = ALERT_ICON[tone];
  return (
    <div className={`cr-alert cr-alert--${tone}`} role={tone === "error" ? "alert" : "status"}>
      <Icon size={18} aria-hidden />
      <div>
        {title && <p className="cr-alert__title">{title}</p>}
        {children && <p>{children}</p>}
        {actions && <div className="cr-alert__actions">{actions}</div>}
      </div>
    </div>
  );
}

/** Loading is always a skeleton, never a spinner page (playbook: Components, SkeletonRows). */
export const Skeleton = ({ className = "" }: { className?: string }) => <div className={`cr-skel ${className}`} aria-hidden />;

export function SkeletonRows({ rows = 4 }: { rows?: number }) {
  return (
    <div className="cr-skelrows" role="status">
      <span className="sr-only">Loading…</span>
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="cr-skel--row" />)}
    </div>
  );
}

/** First table column: the title over a gray line (playbook: CellStack). */
export const CellStack = ({ title, sub }: { title: ReactNode; sub?: ReactNode }) => (
  <span className="cr-cell"><span className="cr-cell__title">{title}</span>{sub && <span className="cr-cell__sub">{sub}</span>}</span>
);

/** Copies a value. The icon swaps to a check and the label says what happened (playbook: CopyButton). */
export function CopyButton({ value, label = "Copy link" }: { value: string; label?: string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("done");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 2500);
  }
  return (
    <Button onClick={copy}>
      {state === "done" ? <CheckIcon size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
      <span role="status">{state === "done" ? "Copied" : state === "failed" ? "Select and copy by hand" : label}</span>
    </Button>
  );
}

/** Where a page sits. Desktop: parent › current. Phones: only a 44 px "‹ Parent" link (playbook: Breadcrumb). */
export function Breadcrumb({ parent, current }: { parent: { href: string; label: string }; current: string }) {
  return (
    <nav aria-label="Breadcrumb" className="cr-crumb">
      <Link href={parent.href} className="cr-crumb__back"><ChevronLeft size={16} aria-hidden /> {parent.label}</Link>
      <span className="cr-crumb__trail" aria-hidden>{parent.label} <ChevronRight size={14} /> {current}</span>
    </nav>
  );
}

/** Page tabs with arrow-key movement. The panel they control carries the same id and role="tabpanel". */
export function Tabs<T extends string>({ label, tabs, value, onChange }: { label: string; tabs: readonly { id: T; label: string }[]; value: T; onChange: (id: T) => void }) {
  const move = (e: KeyboardEvent, i: number) => {
    const next = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : null;
    if (next === null) return;
    e.preventDefault();
    const id = tabs[(next + tabs.length) % tabs.length].id;
    onChange(id);
    document.getElementById(`tab-${id}`)?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className="cr-tabs">
      {tabs.map((t, i) => (
        <button key={t.id} type="button" role="tab" id={`tab-${t.id}`} aria-selected={value === t.id} aria-controls="tabpanel" tabIndex={value === t.id ? 0 : -1} className="cr-tabs__btn" onClick={() => onChange(t.id)} onKeyDown={(e) => move(e, i)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** The three states of a loaded screen: a skeleton, an error with its retry right under it, or the data. */
export function LoadView<T>({ state, children }: { state: Loaded<T>; children: (data: T) => ReactNode }) {
  if (state.error) {
    return (
      <Alert tone="error" title="Could not load this" actions={<Button small onClick={state.reload}><RefreshCw size={14} aria-hidden /> Try again</Button>}>
        {state.error}
      </Alert>
    );
  }
  if (state.data) return <>{children(state.data)}</>;
  return <SkeletonRows />;
}

export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="cr-empty">
      <p>{children}</p>
      {action}
    </div>
  );
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const last = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return <p className="cr-pager tnum">{total} {total === 1 ? "result" : "results"}</p>;
  return (
    <div className="cr-pager">
      <span className="tnum">{(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total.toLocaleString("en-PH")}</span>
      <span style={{ display: "flex", gap: 8 }}>
        <Button small disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft size={16} aria-hidden /> Previous</Button>
        <Button small disabled={page >= last} onClick={() => onPage(page + 1)}>Next <ChevronRight size={16} aria-hidden /></Button>
      </span>
    </div>
  );
}

/** Opens in place (native dialog: focus trap, Escape, and focus returns to the opener). Warnings use role=alertdialog. */
export function ConfirmDialog({ open, title, children, confirmLabel, cancelLabel = "Keep it", tone = "danger", busy, error, confirmDisabled, onConfirm, onCancel }: {
  open: boolean; title: string; children?: ReactNode; confirmLabel: string; cancelLabel?: string; tone?: "danger" | "primary"; busy?: boolean; error?: string | null; confirmDisabled?: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="cr-dialog" role={tone === "danger" ? "alertdialog" : "dialog"} aria-labelledby={titleId} onClose={onCancel} onCancel={(e) => { if (busy) e.preventDefault(); }}>
      <form method="dialog" className="cr-dialog__body" onSubmit={(e) => { e.preventDefault(); if (!confirmDisabled && !busy) onConfirm(); }}>
        <h2 id={titleId} style={{ fontSize: 16, fontWeight: 500 }}>{title}</h2>
        {children}
        {error && <p className="cr-error" role="alert"><CircleX size={14} aria-hidden /> {error}</p>}
        <div className="cr-dialog__actions">
          <Button onClick={onCancel} disabled={busy}>{cancelLabel}</Button>
          <Button type="submit" variant={tone} busy={busy} disabled={confirmDisabled}>{confirmLabel}</Button>
        </div>
      </form>
    </dialog>
  );
}

/** A record opens in place: 480px from the right on desktop, full screen on phones (a long form never goes in a bottom sheet). */
export function SidePanel({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="cr-panel" aria-labelledby={titleId} onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="cr-panel__inner">
        <div className="cr-panel__head">
          <h2 id={titleId} style={{ fontSize: 16, fontWeight: 500 }}>{title}</h2>
          <Button variant="ghost" onClick={onClose} aria-label="Close"><X size={18} aria-hidden /></Button>
        </div>
        <div className="cr-panel__body">{open && children}</div>
      </div>
    </dialog>
  );
}

/**
 * A code of `length` digits: ONE input (so phones offer the code from the SMS and paste works) drawn as boxes.
 * Spaces and letters are dropped, so "123 456" pastes as 123456. `onComplete` fires when the last digit lands.
 */
export function OtpInput({ value, onChange, onComplete, length = 6, ...rest }: { value: string; onChange: (v: string) => void; onComplete?: (v: string) => void; length?: number } & Omit<ComponentProps<"input">, "value" | "onChange">) {
  const toEnd = (e: { currentTarget: HTMLInputElement }) => e.currentTarget.setSelectionRange(value.length, value.length);
  return (
    <div className="cr-otp">
      <input
        className="cr-otp__input"
        inputMode="numeric"
        autoComplete="one-time-code"
        {...rest}
        value={value}
        onFocus={toEnd}
        onClick={toEnd}
        onChange={(e) => {
          const v = e.target.value.replace(/\D/g, "").slice(0, length);
          onChange(v);
          if (v.length === length && value.length < length) onComplete?.(v);
        }}
      />
      {Array.from({ length }, (_, i) => (
        <span key={i} className="cr-otp__box" aria-hidden data-on={i === Math.min(value.length, length - 1) ? "" : undefined}>{value[i] ?? ""}</span>
      ))}
    </div>
  );
}

/** A file picker drawn as a normal button. The real input is hidden; `onFile` gets the chosen file. */
export function FileButton({ children, accept, busy, onFile, ...rest }: { children: ReactNode; accept: string; busy?: boolean; onFile: (f: File) => void } & Omit<ComponentProps<"button">, "onClick" | "children">) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={input} type="file" hidden accept={accept} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onFile(f); }} />
      <Button {...rest} disabled={rest.disabled || busy} onClick={() => input.current?.click()}>{children}</Button>
    </>
  );
}

/* Toast: only for a low-stakes "Saved" or "Copied" (playbook: UI Rules, Toast). Flat, 8 seconds, paused while the pointer or
   focus is on it, 3 at most (a 4th pushes out the oldest), the same words again merge into "Saved ×2". Failures stay in the page. */
type ToastItem = { id: number; text: string; count: number };
const ToastContext = createContext<((text: string) => void) | null>(null);
export const useToast = () => {
  const toast = useContext(ToastContext);
  if (!toast) throw new Error("useToast outside ToastProvider");
  return toast;
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const next = useRef(0);
  const [held, setHeld] = useState(false);

  const dismiss = useCallback((id: number) => setItems((l) => l.filter((t) => t.id !== id)), []);
  const toast = useCallback((text: string) => {
    setItems((l) => {
      const same = l.find((t) => t.text === text);
      if (same) return l.map((t) => (t === same ? { ...t, count: t.count + 1 } : t));
      return [...l, { id: ++next.current, text, count: 1 }].slice(-3);
    });
  }, []);

  // One timer per toast while nothing holds the stack. A merged toast gets a fresh 8 seconds (its `count` changes).
  useEffect(() => {
    const live = timers.current;
    if (held) return;
    for (const t of items) live.set(t.id, setTimeout(() => dismiss(t.id), 8000));
    return () => { live.forEach(clearTimeout); live.clear(); };
  }, [items, held, dismiss]);

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div className="cr-toasts" role="status" aria-live="polite" onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
        {items.map((t) => (
          <div key={t.id} className="cr-toast">
            <CircleCheck size={18} aria-hidden />
            <span className="cr-toast__text">{t.text}{t.count > 1 && <span className="tnum"> ×{t.count}</span>}</span>
            <Button variant="ghost" aria-label="Close" onClick={() => dismiss(t.id)}><X size={16} aria-hidden /></Button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/** Pinned while anything is unsaved: the message, then Discard and Save next to it. A failed save shows its reason here. */
export function UnsavedBar({ dirty, busy, error, onSave, onDiscard }: { dirty: boolean; busy?: boolean; error?: string | null; onSave: () => void; onDiscard: () => void }) {
  if (!dirty) return null;
  return (
    <div className="cr-unsaved" role="group" aria-label="Unsaved changes">
      <span className={`cr-unsaved__msg${error ? " cr-unsaved__msg--error" : ""}`} role={error ? "alert" : "status"}>
        {error ? <><CircleX size={16} aria-hidden /> {error}</> : <><Clock size={16} aria-hidden /> You have unsaved changes.</>}
      </span>
      <span className="cr-unsaved__actions">
        <Button onClick={onDiscard} disabled={busy}>Discard</Button>
        <Button variant="primary" onClick={onSave} busy={busy}>Save changes</Button>
      </span>
    </div>
  );
}

/**
 * Asks before leaving a page with unsaved edits: a "Leave without saving?" window for in-app links, the browser's own
 * prompt for reload or close. Not caught: the Back button and code that calls router.push. Render the returned node once.
 */
export function useLeaveGuard(dirty: boolean) {
  const router = useRouter();
  const [to, setTo] = useState<string | null>(null);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    const click = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null | undefined;
      if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || (url.pathname === location.pathname && url.search === location.search)) return;
      e.preventDefault();
      e.stopPropagation();
      setTo(url.pathname + url.search + url.hash);
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", click, true);
    };
  }, [dirty]);
  return (
    <ConfirmDialog open={to !== null} title="Leave without saving?" confirmLabel="Leave page" cancelLabel="Stay" onConfirm={() => { const go = to; setTo(null); if (go) router.push(go); }} onCancel={() => setTo(null)}>
      <p>Your changes are not saved.</p>
    </ConfirmDialog>
  );
}

/** Each page names itself in the browser tab. React 19 hoists this into <head>. */
export const PageTitle = ({ children }: { children: string }) => <title>{`${children} · Gentrep`}</title>;
