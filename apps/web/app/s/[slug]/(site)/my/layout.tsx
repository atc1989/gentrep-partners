import type { Metadata } from "next";
import type { ReactNode } from "react";
import { MemberApp } from "@/components/sky/member-app";
import { getSite } from "@/lib/server";

// A registrant's own dashboard. Signed-in and personal, so it is never indexed.
export const metadata: Metadata = { title: "My page", robots: { index: false } };

export default async function MyLayout({ children, params }: { children: ReactNode; params: Promise<{ slug: string }> }) {
  const site = await getSite((await params).slug);
  if (!site || site.status !== "active") return null; // the site layout above already shows "unavailable"
  return <MemberApp site={{ name: site.name, slug: site.slug, settings: site.settings }}>{children}</MemberApp>;
}
