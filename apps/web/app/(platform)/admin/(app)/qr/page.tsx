"use client";
import { MainQr } from "@/components/admin/platform";
import { PageTitle } from "@/components/crm";

export default function Page() {
  return (
    <>
      <PageTitle>Main QR</PageTitle>
      <div className="cr-page"><div className="cr-page__head"><h1>Main QR</h1></div><MainQr /></div>
    </>
  );
}
