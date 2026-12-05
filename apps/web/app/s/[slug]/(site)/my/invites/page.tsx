import type { Metadata } from "next";
import { InvitesPage } from "@/components/sky/member-pages";

export const metadata: Metadata = { title: "Invites" };

export default function Page() {
  return <InvitesPage />;
}
