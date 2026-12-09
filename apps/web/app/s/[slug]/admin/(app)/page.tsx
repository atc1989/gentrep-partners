"use client";
import { useAdmin } from "@/components/admin/app";
import { RegistrationsView } from "@/components/admin/registrations";
import { PageTitle } from "@/components/crm";
import { api, call } from "@/lib/api";

export default function RegistrationsPage() {
  // A staff admin gets the same list from the same endpoint, cut down by the database to the people they invited.
  const staff = useAdmin().me.tenant?.role === "admin";
  const title = staff ? "People you invited" : "Registrations";
  return (
    <div className="cr-page">
      <PageTitle>{title}</PageTitle>
      <div className="cr-page__head"><h1>{title}</h1></div>
      <RegistrationsView
        load={(q, page, ref) => call(api.admin.registrations.get({ query: { q: q || undefined, page, ref } }))}
        canFilterByCode={!staff}
        onDelete={staff ? undefined : (id) => call(api.admin.registrations({ id }).delete())}
        exportPath="/admin/registrations-export"
        emptyText={staff ? "Nobody has joined with your invite code yet." : undefined}
      />
    </div>
  );
}
