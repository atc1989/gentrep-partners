# Threat model: Gentrep Sites

One page, written before the first migration was applied (playbook: 04 - Threat Model Template). Every row names the code that stops it and the test that proves it.

## Assets
1. The people who registered on a tenant's page: name, email, mobile, city. Personal data of strangers, held for the tenant.
2. Tenant admin and super admin sessions.
3. A tenant's public site (it carries their name: a defaced or impersonating page harms them and the platform).
4. The audit log.

## Actors
- **Outsider**: no account. May flood forms, enumerate, try injection.
- **Registrant** (member): gives details; may sign in with an emailed link to see and correct their own page.
- **Tenant admin (owner)**: the person who opened the site. Trusted with their own tenant. May try to read or change another tenant.
- **Staff admin**: a registrant the owner added by email. Sees the people who joined with their own invite code, changes nothing. May try to see the rest of the tenant.
- **Super admin**: sees all tenants. The most dangerous account.
- **Compromised account**: a valid session in the wrong hands.

## Trust boundaries
browser -> web (Next) -> API (Elysia) -> Supabase (SQL functions + RLS); browser -> Supabase directly (sign-in, MFA, image upload, and any REST call with the same token); API -> Supabase service role (Auth admin only).

## Threats and mitigations
| # | Threat | Mitigation | Where / test |
|---|---|---|---|
| T1 | Tenant A reads or changes tenant B's data | Tenant from `app.my_tenant()`; RLS on every table; clients have SELECT only; writes in functions that filter by caller | `20261126000001_init.sql`; `db.test.ts` "tenant isolation", "structure" |
| T2 | A request names another tenant (id swap) | No tenant id accepted from the request except for platform admins, who are checked in SQL | `app.require_tenant`, `list_registrations`; `db.test.ts` |
| T3 | Body carries `role`, `tenant_id`, `status` | `normalize: false` + `additionalProperties: false`: unknown fields are 422; column grants block them anyway | `apps/api/src/index.ts`, `schema.ts`; `app.test.ts` |
| T4 | Anyone calls a function they should not | Execute revoked from public/anon/authenticated, granted back per function; anon has exactly 4 (`get_site`, `slug_status`, `register_member`, `get_member_card`) | `db.test.ts` "anon can execute exactly four" |
| T5 | Super admin reads people without reason | `platform_grant_support`: reason >= 10 chars, 1 hour, logged, shown to the tenant; aal2 required | `db.test.ts`, `app.test.ts` "people stay closed" |
| T6 | Super admin account taken | Second factor (TOTP) required for every platform function; no sign-up screen; created by a command | `app.require_platform`; `create-super-admin.ts`; MFA tests |
| T7 | Weak or stolen tenant admin password | 15+ chars; GoTrue rate limits; reset by emailed one-time link; no cookie sharing between addresses | `schema.ts`, `config.toml`; accepted gaps below |
| T8 | Sign-up or registration used to find who has an account | Sign-up and reset answer the same for known and unknown emails; a repeat registration looks identical | `public.ts`; `app.test.ts` |
| T9 | Form flooding / fake sites | Per-IP limits, trap field, per-tenant 500 registrations/hour, 200 sites/hour, reserved list, suspend button | `limits.ts`, `public.ts`, `register_member`, `activate_my_tenant` |
| T10 | Impersonation (a bank's name as an address) | Reserved list (editable), super admin can rename or suspend | `reserved_slugs`; tests |
| T11 | Tenant text becomes HTML, script or a `javascript:` link | React escapes text; links shown only if http(s) (DB check + `safeUrl`); colours pass through a validated hex | `shared.ts`, table checks; `shared.test.ts` |
| T12 | Image upload abuse (script in an SVG, huge file, another tenant's folder) | Bucket allows png/jpeg/webp, 2 MB; policy: own folder, generated name; DB check ties the path to the tenant | storage policies; `app.test.ts` "brand images" |
| T13 | CSV injection in the export | Cells starting `= + @ tab CR -` get a quote | `csvCell`; `shared.test.ts`, `app.test.ts` |
| T14 | Errors leak table or column names | `must()` maps SQLSTATE to fixed sentences | `db.ts`; `app.test.ts` |
| T15 | Cross-site request forgery | API reads a Bearer header only, never a cookie | `auth.ts` |
| T16 | Stolen session in one tenant used in another | Session cookie is host-only; each address signs in separately | `lib/supabase.ts` |
| T17 | Link tokens leak via logs, referrers or email scanners | Token is after `#` (never sent to a server), removed from the address bar at once, one use, 1 hour; `Referrer-Policy` set | `email.ts`, `auth-flows.tsx`; `app.test.ts` "works once" |
| T18 | Clickjacking, sniffing, mixed content | CSP `frame-ancestors 'none'`, `X-Frame-Options: DENY`, nosniff, HSTS | `apps/web/next.config.ts` |
| T19 | Secrets in the browser or the repo | Only public values are `NEXT_PUBLIC_*`; `.env*` ignored; service key only in the API | `env.ts`, `.gitignore` |
| T20 | Suspended tenant keeps acting | `app.my_tenant()` returns null when suspended; public pages say unavailable | `db.test.ts` "suspending" |
| T21 | Audit log edited | Append-only triggers incl. TRUNCATE; no write grant | `db.test.ts` "audit log" |
| T22 | Registrant asks to be removed | Tenant admin deletes one record (logged, no personal data in the log) | `delete_registration` |
| T23 | A tenant's people exported without trace | `export_registrations` logs the row count with the actor | `db.test.ts`, `app.test.ts` |
| T24 | Someone opens another person's invite page (guesses or reuses a private link) | The token is HMAC-SHA256(`LINK_SECRET`, email), 256 bits. The table keeps only sha256(token), never granted to a client, never in a list, export or log. `get_member_card` needs tenant and hash, and returns only the code and a count: no name, no email. 30 tries a minute per visitor | `member.ts`, `get_member_card`; `db.test.ts` "member card", "link hash"; `app.test.ts` "private link" |
| T25 | The form used to flood someone's inbox with invite emails | At most 3 invite emails per address an hour (in memory), 10 registrations a minute per visitor; a failed send never fails the registration | `public.ts`; `app.test.ts` "one address gets at most 3" |
| T26 | A repeat registration, or an invite email, reveals that an address is known | Every registration sends the same email and gets the same answer. The thank-you screen shows no code and no QR. A repeat keeps its first link and only fills a missing one | `register_member`; `app.test.ts` "a repeat sends the same link"; `db.test.ts` "a repeat registration keeps its first link" |
| T27 | An invite code used to count a tenant's people or to credit someone in another tenant | Codes are random 6-digit numbers, not a counter, unique per tenant. A code from another tenant, or an unknown one, is ignored without an error. The list filter by code is the tenant's own | `app.pick_member_code`, `register_member`; `db.test.ts` "an invite code credits the inviter, only inside the same tenant" |
| T28 | Someone calls the database directly and registers a victim's email with a link hash of their own (accepted) | They learn only that row's code and invite count. The real owner's emailed link then does not open the page until the tenant admin deletes the junk row and the owner registers again. No data is exposed | none: accepted, see Known gaps |
| T29 | The sign-in-link form used to find who is registered | The answer is the same for every address and is sent before any work is done, so neither the words nor the time differ. Whether an address is registered is learned by hashing it with `LINK_SECRET` (only the API can) and asking `get_member_card`: no new function is open to anon and nobody else can test an address | `public.ts` `sendMemberLink`; `app.test.ts` "the sign-in link works once, and only for a registrant of that site" |
| T30 | The same form used to flood someone's inbox | At most 3 sign-in emails per address an hour, 5 requests an hour per visitor; the link works once and expires in 1 hour | `public.ts`; `app.test.ts` "sign-in requests are limited" |
| T31 | A member reads another member's or another site's data, or runs an admin function | No policy is added: a member reads no table. `member_home`, `update_my_details`, `delete_my_registration` find the caller's own row from the CONFIRMED email in `auth.users` (never from the request or an editable token claim). The slug only picks one of the caller's own sites; "not registered there" and "no such site" give the same answer. Admin functions still need `tenant_admins` | `app.my_registration`; `db.test.ts` "member dashboard"; `app.test.ts` "a registrant gets a sign-in link" |
| T32 | The person who invited you learns more about you than you agreed to | They get first name and join date only, never email, mobile, city, code or surname; the privacy notice says so and the notice version was bumped | `member_home`; `db.test.ts` "invitees are first name and date only"; `app.test.ts` "people who join with a member's code" |
| T33 | A half-made account (someone started a tenant sign-up with the victim's email and chose its password, never confirmed) is turned into a session for the real owner | The API refuses to send a sign-in link when the account's email is not confirmed | `public.ts` `sendMemberLink`; `app.test.ts` "a half-made account is never turned into a session" |
| T34 | An erased person's email stays in the login system | After `delete_my_registration`, the API removes the sign-in account if no other registration, no site admin role and no platform role uses it | `routes/member.ts`; `app.test.ts` "a member erases their record" |
| T35 | The permanent invite link (T24) opens personal details | It does not: it still shows only the QR and the count. Details need a fresh one-hour, one-use sign-in link | `get_member_card`; `app.test.ts` "private link" |
| T36 | A staff admin reads people they did not invite, or changes the site | `app.my_tenant()` answers for the owner only, so every older policy and function refuses staff by default. The one door is `app.my_scope()` (their own registration id, from the membership row): the registrations policy, the list and the export filter on `referred_by` = that id. Direct invites only | `20261210000001_team_admins.sql`; `db.test.ts` "team"; `app.test.ts` "the owner adds a registrant" |
| T37 | Someone makes themself, or a stranger, an admin | Only the owner (`app.require_tenant`), only an email registered on their own site, one site per account, at most 25, logged without personal data. No role in any body schema; the table has no client write grant. Removing is owner only, staff only; deleting the registration ends the role (cascade) | `add_team_admin`, `remove_team_admin`; `db.test.ts` "adding is refused", "removing" |
| T38 | The add-admin form used to create accounts or probe who has one | The API creates the sign-in account only after the database has answered that the caller is the owner and the email is one of their own registrants (GS409). The account has an email and nothing else: no password, no role. A stranger's email creates nothing | `routes/admin.ts`; `app.test.ts` "the owner adds a registrant" |
| T39 | Google sign-in becomes a second way to create an account or gain a role | Sign-ups stay off (`[auth] enable_signup = false`): a Google address with no account gets no user and no session. Role and tenant come from the tables by user id, never from Google data. A Google session is `aal1`, so the platform functions still refuse it | `config.toml`; `app.require_platform`; `lib/supabase.ts`. Not tested against real Google (see gaps) |
| T40 | The Google return is hijacked (redirect to another site, code replay) | PKCE: only the browser that started the sign-in can swap the code. `redirectTo` is this host plus a fixed path (`/my` or `/admin`), and Supabase accepts only those two paths on our own domain | `lib/supabase.ts`; `docs/DEPLOY.md` "Google sign-in" |
| T41 | The person who invited you sees your full details because the site made them an admin | Said in the privacy notice (version `2026-12-10-draft`). Only the owner can do it, it is logged, and the scope is direct invitees | `legal.tsx`; `add_team_admin` |
| T42 | The platform team signs in as a member to read their page (the "Log in as" button), and that is abused or turns into an admin session | `platform_member_login` runs only for a super admin at aal2 inside an OPEN support grant for that tenant (reason, 1 hour, shown to the tenant); the registration must belong to that tenant and the site be active; it refuses any address that is also a tenant admin, staff admin or super admin (GS409); every use is a `platform_member_login` entry in the tenant's log, without the email. The API then makes a one-time link (never logged, `cache-control: no-store`) that opens a MEMBER session on the tenant's own host only (host-only sessions). Not covered: what the platform person then does on the member page (edit, erase) is logged as the member | `db.test.ts` "platform_member_login"; `app.test.ts` "log in as a member" |

## Known gaps (accepted)
- Google sign-in was not run end to end: it needs a real Google client. Checked in a browser: the button sends `provider=google`, a PKCE challenge and a same-host `/my` or `/admin` return; a return with `signup_disabled` shows a plain message and signs nobody in. Whether Supabase links a Google identity only when Google says the email is verified was not checked.
- The Supabase redirect list uses a wildcard for the tenant label (`https://*.domain/my`, `/admin`), against the playbook's "exact URLs in production": a sign-in has to return to the tenant address it started on, because sessions are host-only. Every tenant address serves only our own pages.
- A person who registered under an earlier notice was told their inviter sees first name and date only. If the owner makes that inviter an admin, the inviter sees their full details. Ask the DPO before using staff admins on a site with earlier registrants.
- A person added as a staff admin is not emailed about it. The owner tells them; they sign in with the emailed link at `/my`, or Google, then open `/admin`.
- Someone who starts a tenant sign-up with a victim's email leaves pending site details on that account. If the victim later signs in with Google, the unconfirmed password is dropped by Supabase and the victim is offered that pending site. The attacker gains nothing.
- A member's session lasts until they sign out (a short access token that refreshes). There is no inactivity timeout (a paid Supabase setting). A stolen unlocked phone can open that person's page, edit it, or delete it.
- The sign-in request does its work after answering, so a known and an unknown address take the same time; a failed send is logged, not shown.
- Members who registered before the QR migration have no link hash and cannot ask for a sign-in link until they register again.
- Rate limits are in memory per API instance. Fix: Redis before a second instance.
- No breached-password check, inactivity timeout or leaked-password protection: paid Supabase plan settings. Fix: switch on with the production plan.
- No CAPTCHA. Fix when spam shows up.
- CSP allows `'unsafe-inline'` scripts (Next inline bootstrap). Fix: nonces if a third-party script is added.
- No malware scan on uploads (images only, type and size limited).
- Tenant admins have no second factor yet. Fix: reuse `MfaFlow` for tenant admins.
- Replaced images stay in storage (orphans). Fix: a sweep script.
- Unconfirmed sign-ups leave an unused auth user. Fix: a periodic purge.
- Terms and privacy text are drafts; fees, retention periods, regions and the operator's details are blank on purpose.
- Registrant data is kept until deleted: the tenant sets retention.
- A private invite link stays valid until `LINK_SECRET` changes (T24): there is no per-person revoke. Fix: store a rotation counter per person.
- The invite email is a plain-text message through Resend (a processor); a person's link is in it. See docs/DEPLOY.md.
- The browser screens before 2026-12-10 were checked by code review and a production build only, not in a browser (see the hand-over note). The team and Google screens were checked in a browser on the offline test double.
