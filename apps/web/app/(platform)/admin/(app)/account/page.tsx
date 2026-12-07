"use client";
import { PasswordForm } from "@/components/admin/account";
import { PageTitle } from "@/components/crm";

export default function Page() {
  return (
    <>
      <PageTitle>Account</PageTitle>
      <div className="cr-page">
        <div className="cr-page__head"><h1>Account</h1></div>
        <section className="cr-section cr-group" aria-labelledby="acc-pw">
          <h2 id="acc-pw">Password</h2>
          <PasswordForm />
        </section>
      </div>
    </>
  );
}
