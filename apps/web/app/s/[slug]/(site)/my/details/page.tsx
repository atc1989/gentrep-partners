import type { Metadata } from "next";
import { DetailsPage } from "@/components/sky/member-pages";

export const metadata: Metadata = { title: "My details" };

export default function Page() {
  return <DetailsPage />;
}
