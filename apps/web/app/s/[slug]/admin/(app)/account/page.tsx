"use client";
import { ActivityList, PasswordForm, TeamPanel, TenantNameForm } from "@/components/admin/account";
import { useAdmin } from "@/components/admin/app";
import { PageTitle } from "@/components/crm";
import { siteUrl } from "@/lib/config";

export default function AccountPage() {
  const { me, refreshMe } = useAdmin();
  const tenant = me.tenant;
  const owner = tenant?.role === "owner"; // a staff admin has only their own password here
  return (
    <div className="cr-page">
      <PageTitle>Account</PageTitle>
      <div className="cr-page__head"><h1>Account</h1></div>
      {tenant && owner && (
        <section className="cr-section cr-group" aria-labelledby="acc-name">
          <h2 id="acc-name">Business name</h2>
          <p className="cr-hint">Your site address is <a href={siteUrl(tenant.slug)}>{siteUrl(tenant.slug)}</a></p>
          <TenantNameForm name={tenant.name} onSaved={() => void refreshMe()} />
        </section>
      )}
      {owner && (
        <section className="cr-section cr-group" aria-labelledby="acc-team">
          <h2 id="acc-team">Team</h2>
          <TeamPanel />
        </section>
      )}
      <section className="cr-section cr-group" aria-labelledby="acc-pw">
        <h2 id="acc-pw">Password</h2>
        <PasswordForm />
      </section>
      {owner && (
        <section className="cr-section cr-group" aria-labelledby="acc-log">
          <h2 id="acc-log">Recent activity</h2>
          <ActivityList />
        </section>
      )}
    </div>
  );
}
