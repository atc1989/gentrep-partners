-- Super admin "log in as" a registrant, so the platform team can open a member's own page (their invite QR).
-- Additive: one new function, no table or policy changes. Nothing here mints a session: the function only checks the
-- caller and answers which address to sign in as; the API turns that into a one-time link (Auth admin, like the
-- member sign-in link). Rules, all enforced here:
--   1. platform admin at aal2 (app.require_platform), and
--   2. inside an open support grant for THIS tenant (reason, one hour, shown to the tenant), and
--   3. the registration belongs to that tenant and the tenant is active, and
--   4. never for an address that is also an admin account (tenant owner, staff admin, super admin): a member session
--      must not turn into an admin session.
-- Every use is written to the tenant's audit log (no email in it).

create function public.platform_member_login(p_tenant uuid, p_registration uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_email text; v_slug text;
begin
  perform app.require_platform();
  if not app.has_support(p_tenant) then
    raise exception 'Open the registrations first (reason, one hour).' using errcode = '42501';
  end if;
  select r.email, t.slug into v_email, v_slug
  from public.registrations r join public.tenants t on t.id = r.tenant_id
  where r.id = p_registration and r.tenant_id = p_tenant and t.status = 'active';
  if v_email is null then raise exception 'Registration not found.' using errcode = 'GS404'; end if;
  if exists (
    select 1 from auth.users u
    where lower(u.email) = lower(v_email)
      and (exists (select 1 from public.tenant_admins a where a.user_id = u.id)
        or exists (select 1 from app.platform_admins p where p.user_id = u.id))
  ) then
    raise exception 'That person is also an admin, so you cannot sign in as them.' using errcode = 'GS409';
  end if;
  perform app.log(p_tenant, 'platform_admin', 'platform_member_login', p_registration, '{}'::jsonb);
  return jsonb_build_object('email', v_email, 'slug', v_slug);
end $$;

revoke all on function public.platform_member_login(uuid, uuid) from public, anon, authenticated;
grant execute on function public.platform_member_login(uuid, uuid) to authenticated;
