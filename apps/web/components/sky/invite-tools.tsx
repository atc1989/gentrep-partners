"use client";
import { Check, Copy, Download, Printer, Share2 } from "lucide-react";
import { useRef, useState } from "react";
import { QrCode, type QrHandle } from "../qr";

/**
 * The invite link, its QR and the four things a person does with them: copy, share, download, print.
 * Used by the emailed private page and by the member dashboard, so both behave the same.
 */
export function useInviteTools({ slug, name, code }: { slug: string; name: string; code: number }) {
  const [copied, setCopied] = useState(false);
  const [note, setNote] = useState("");
  const qr = useRef<QrHandle>(null);
  const link = `${location.origin}/j/${code}`;
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setNote("Link copied.");
      setTimeout(() => { setCopied(false); setNote(""); }, 2500);
    } catch {
      setNote("Copy is not available here. Select the link and copy it.");
    }
  }

  async function share() {
    try {
      await navigator.share({ title: name, text: `Register with ${name}`, url: link });
    } catch {
      /* closed by the person */
    }
  }

  const code$ = (size: number) => <QrCode ref={qr} value={link} label={`QR code that opens ${name}'s invite link`} filename={`${slug}-invite-qr.png`} size={size} />;

  const buttons = (
    <div className="sk-actions sk-noprint">
      <button type="button" className="sk-btn sk-btn--primary" onClick={copy}>
        {copied ? <Check size={20} aria-hidden /> : <Copy size={20} aria-hidden />} {copied ? "Copied" : "Copy link"}
      </button>
      {canShare && <button type="button" className="sk-btn sk-btn--line" onClick={share}><Share2 size={20} aria-hidden /> Share</button>}
      <button type="button" className="sk-btn sk-btn--line" onClick={() => qr.current?.download()}><Download size={20} aria-hidden /> Download PNG</button>
      <button type="button" className="sk-btn sk-btn--line" onClick={() => window.print()}><Printer size={20} aria-hidden /> Print</button>
    </div>
  );

  /** The main button of the dashboard: share where the phone can, otherwise copy. */
  const shareOrCopy = () => (canShare ? share() : copy());

  return { link, note, copied, canShare, qrCode: code$, buttons, shareOrCopy };
}
