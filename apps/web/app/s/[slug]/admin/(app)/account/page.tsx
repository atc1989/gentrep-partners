"use client";
import { ActivityList, PasswordForm, TenantNameForm } from "@/components/admin/account";
import { useAdmin } from "@/components/admin/app";
import { PageTitle } from "@/components/crm";
import { siteUrl } from "@/lib/config";

export default function AccountPage() {
  const { me, refreshMe } = useAdmin();
  const tenant = me.tenant;
  return (
    <div className="cr-page">
      <PageTitle>Account</PageTitle>
      <div className="cr-page__head"><h1>Account</h1></div>
      {tenant && (
        <section className="cr-section cr-group" aria-labelledby="acc-name">
          <h2 id="acc-name">Business name</h2>
          <p className="cr-hint">Your site address is <a href={siteUrl(tenant.slug)}>{siteUrl(tenant.slug)}</a></p>
          <TenantNameForm name={tenant.name} onSaved={() => void refreshMe()} />
        </section>
      )}
      <section className="cr-section cr-group" aria-labelledby="acc-pw">
        <h2 id="acc-pw">Password</h2>
        <PasswordForm />
      </section>
      <section className="cr-section cr-group" aria-labelledby="acc-log">
        <h2 id="acc-log">Recent activity</h2>
        <ActivityList />
      </section>
    </div>
  );
}
