-- A team per site: one OWNER (the person who opened the site) and any number of staff ADMINS.
--
-- A staff admin is a registrant of that site whom the owner added by email. They see, with full details, only the
-- people who joined with their own invite code (direct invites, not the chain below them). They change nothing.
--
-- How it is enforced:
--   * app.my_tenant() now answers for the OWNER only. Every policy and function that was "the site's admin" is
--     therefore owner-only without being rewritten: a staff admin gets nothing from them by default.
--   * app.my_scope() is the one new door: the staff admin's own registration id. The registrations read policy,
--     list_registrations and export_registrations use it. It comes from the membership row, never from the request.
--   * The staff row points at the registration (on delete cascade), so deleting that registration ends the role.
--
-- Rules from the first migrations still hold: RLS on, clients read only, every write is a definer function that
-- checks its caller, new functions are revoked then granted. anon stays at four functions.

-- ============================================================================
-- tenant_admins: role and scope
-- ============================================================================

alter table public.tenant_admins
  drop constraint tenant_admins_one_per_tenant,
  add column role text not null default 'owner',
  add column registration_id uuid references public.registrations (id) on delete cascade, -- class: identifier
  add constraint tenant_admins_role check (role in ('owner', 'admin')),
  add constraint tenant_admins_scope check ((role = 'owner') = (registration_id is null));

create unique index tenant_admins_one_owner on public.tenant_admins (tenant_id) where role = 'owner';
create unique index tenant_admins_registration_key on public.tenant_admins (registration_id) where registration_id is not null;
create index tenant_admins_tenant on public.tenant_admins (tenant_id);

-- ============================================================================
-- Helpers
-- ============================================================================

-- The caller's active tenant, as its OWNER. Null for staff admins and for a suspended tenant.
create or replace function app.my_tenant() returns uuid
language sql stable security definer set search_path = '' as $$
  select a.tenant_id
  from public.tenant_admins a join public.tenants t on t.id = a.tenant_id
  where a.user_id = (select auth.uid()) and a.role = 'owner' and t.status = 'active'
$$;

-- The registration whose direct invitees a staff admin may see. Null for everyone else.
create function app.my_scope() returns uuid
language sql stable security definer set search_path = '' as $$
  select a.registration_id
  from public.tenant_admins a join public.tenants t on t.id = a.tenant_id
  where a.user_id = (select auth.uid()) and a.role = 'admin' and t.status = 'active'
$$;

-- ============================================================================
-- Policies
-- ============================================================================

drop policy registrations_read on public.registrations;
create policy registrations_read on public.registrations for select to authenticated
  using (tenant_id = (select app.my_tenant()) or referred_by = (select app.my_scope()) or app.has_support(tenant_id));

-- The owner reads the whole team; everyone still reads their own row.
drop policy tenant_admins_read on public.tenant_admins;
create policy tenant_admins_read on public.tenant_admins for select to authenticated
  using (user_id = (select auth.uid()) or tenant_id = (select app.my_tenant()) or (select app.is_platform_admin()));

-- ============================================================================
-- whoami: the tenant now carries the caller's role
-- ============================================================================

create or replace function public.whoami() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Sign in to continue.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'user_id', v_uid,
    'aal', coalesce(auth.jwt() ->> 'aal', 'aal1'),
    'platform_admin', exists (select 1 from app.platform_admins p where p.user_id = v_uid),
    'tenant', (select jsonb_build_object('id', t.id, 'slug', t.slug, 'name', t.name, 'status', t.status, 'role', a.role)
               from public.tenant_admins a join public.tenants t on t.id = a.tenant_id where a.user_id = v_uid),
    'pending', (select u.raw_app_meta_data -> 'pending_tenant' from auth.users u
                where u.id = v_uid and u.email_confirmed_at is not null)
  );
end $$;

-- ============================================================================
-- List and export: the owner gets everyone, a staff admin gets their own invitees
-- ============================================================================

create or replace function public.list_registrations(p_tenant uuid default null, p_q text default null, p_page integer default 1, p_ref integer default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
  v_scope uuid;
  v_q text := nullif(btrim(p_q), '');
  v_like text;
  v_page integer := least(greatest(coalesce(p_page, 1), 1), 10000);
  v_ref_id uuid;
  v_total bigint;
  v_rows jsonb;
  c_size constant integer := 25;
begin
  if p_tenant is not null and p_tenant is distinct from app.my_tenant() then
    -- A platform admin reads another tenant's people only with a live, logged grant.
    if not app.has_support(p_tenant) then raise exception 'You do not have access to that.' using errcode = '42501'; end if;
    v_tenant := p_tenant;
    if v_page = 1 and v_q is null and p_ref is null then perform app.log(v_tenant, 'platform_admin', 'support_view', null, '{}'); end if;
  else
    v_scope := app.my_scope();
    if v_scope is not null then
      select r.tenant_id into v_tenant from public.registrations r where r.id = v_scope;
    else
      v_tenant := app.require_tenant();
    end if;
  end if;
  v_like := '%' || app.like_escape(coalesce(v_q, '')) || '%';
  -- An unknown code leaves v_ref_id null, so "referred_by = null" matches nobody.
  if p_ref is not null then
    select r.id into v_ref_id from public.registrations r where r.tenant_id = v_tenant and r.member_code = p_ref;
  end if;
  select count(*) into v_total from public.registrations r
    where r.tenant_id = v_tenant
      and (v_scope is null or r.referred_by = v_scope)
      and (p_ref is null or r.referred_by = v_ref_id)
      and (v_q is null or r.full_name ilike v_like or r.email ilike v_like or r.mobile ilike v_like or r.city ilike v_like
           or r.category ilike v_like or r.address ilike v_like or r.source ilike v_like or r.member_code::text = v_q);
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id), '[]'::jsonb) into v_rows from (
    select r.id, r.name_prefix, r.full_name, r.email, r.mobile, r.city, r.category, r.address, r.source, r.member_type,
           r.member_code, r.created_at, inv.member_code as referred_by_code, inv.full_name as referred_by_name
    from public.registrations r left join public.registrations inv on inv.id = r.referred_by
    where r.tenant_id = v_tenant
      and (v_scope is null or r.referred_by = v_scope)
      and (p_ref is null or r.referred_by = v_ref_id)
      and (v_q is null or r.full_name ilike v_like or r.email ilike v_like or r.mobile ilike v_like or r.city ilike v_like
           or r.category ilike v_like or r.address ilike v_like or r.source ilike v_like or r.member_code::text = v_q)
    order by r.created_at desc, r.id
    limit c_size offset (v_page - 1) * c_size) x;
  return jsonb_build_object('rows', v_rows, 'total', v_total, 'page', v_page, 'page_size', c_size);
end $$;

create or replace function public.export_registrations() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_tenant uuid; v_scope uuid := app.my_scope(); v_rows jsonb; v_n integer;
begin
  if v_scope is not null then
    select r.tenant_id into v_tenant from public.registrations r where r.id = v_scope;
  else
    v_tenant := app.require_tenant();
  end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.registered_at desc, x.id), '[]'::jsonb), count(*) into v_rows, v_n from (
    select r.id, r.name_prefix, r.full_name, r.email, r.mobile, r.city, r.category, r.address, r.source, r.member_type,
           r.member_code, inv.member_code as referred_by_code, r.created_at as registered_at
    from public.registrations r left join public.registrations inv on inv.id = r.referred_by
    where r.tenant_id = v_tenant and (v_scope is null or r.referred_by = v_scope)
    order by r.created_at desc, r.id limit 20000) x;
  perform app.log(v_tenant, 'tenant_admin', 'registrations_exported', null, jsonb_build_object('rows', v_n));
  return v_rows;
end $$;

-- ============================================================================
-- The team: owner only (app.require_tenant is the owner gate)
-- ============================================================================

create function public.list_team() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_tenant uuid := app.require_tenant();
begin
  return (
    select jsonb_agg(jsonb_build_object(
        'user_id', a.user_id, 'full_name', a.full_name, 'email', u.email, 'role', a.role, 'member_code', r.member_code,
        'invited', (select count(*) from public.registrations c where c.referred_by = a.registration_id), 'created_at', a.created_at)
      order by (a.role = 'owner') desc, a.created_at, a.user_id)
    from public.tenant_admins a
    join auth.users u on u.id = a.user_id
    left join public.registrations r on r.id = a.registration_id
    where a.tenant_id = v_tenant);
end $$;

-- The email must be a registrant of the caller's own site with a confirmed sign-in account. GS409 = "no such
-- account yet": the API may create it (Auth admin) and call again, since by then the database has already
-- established that the caller is the owner and the email is one of their own registrants.
create function public.add_team_admin(p_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid := app.require_tenant();
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_reg uuid;
  v_name text;
  v_user uuid;
begin
  select r.id, r.full_name into v_reg, v_name from public.registrations r where r.tenant_id = v_tenant and r.email = v_email;
  if v_reg is null then raise exception 'Nobody has registered on your site with that email.'; end if;
  select u.id into v_user from auth.users u where lower(u.email) = v_email and u.email_confirmed_at is not null limit 1;
  if v_user is null then
    raise exception 'That person has not confirmed a sign-in yet. Ask them to open their page with the emailed link once, then try again.' using errcode = 'GS409';
  end if;
  if exists (select 1 from public.tenant_admins a where a.user_id = v_user) then
    raise exception 'That account is already a site admin, so it cannot be added.';
  end if;
  if (select count(*) from public.tenant_admins a where a.tenant_id = v_tenant) > 25 then
    raise exception 'A site can have up to 25 admins.';
  end if;
  insert into public.tenant_admins (user_id, tenant_id, full_name, role, registration_id) values (v_user, v_tenant, v_name, 'admin', v_reg);
  perform app.log(v_tenant, 'tenant_admin', 'admin_added', v_user, '{}');
exception when unique_violation then
  raise exception 'That account is already a site admin, so it cannot be added.';
end $$;

create function public.remove_team_admin(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_tenant uuid := app.require_tenant();
begin
  delete from public.tenant_admins where user_id = p_user and tenant_id = v_tenant and role = 'admin';
  if not found then raise exception 'Admin not found.' using errcode = 'GS404'; end if;
  perform app.log(v_tenant, 'tenant_admin', 'admin_removed', p_user, '{}');
end $$;

-- ============================================================================
-- Platform: a site has several admin rows now, so join the owner only
-- ============================================================================

create or replace function public.platform_list_tenants(p_q text default null, p_page integer default 1) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_q text := nullif(btrim(p_q), '');
  v_like text;
  v_page integer := least(greatest(coalesce(p_page, 1), 1), 10000);
  v_total bigint;
  v_rows jsonb;
begin
  perform app.require_platform();
  v_like := '%' || app.like_escape(coalesce(v_q, '')) || '%';
  select count(*) into v_total from public.tenants t
    left join public.tenant_admins a on a.tenant_id = t.id and a.role = 'owner' left join auth.users u on u.id = a.user_id
    where v_q is null or t.slug ilike v_like or t.name ilike v_like or u.email ilike v_like;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id), '[]'::jsonb) into v_rows from (
    select t.id, t.slug, t.name, t.status, t.created_at, u.email as admin_email,
           (select count(*) from public.registrations r where r.tenant_id = t.id) as registrations
    from public.tenants t
    left join public.tenant_admins a on a.tenant_id = t.id and a.role = 'owner' left join auth.users u on u.id = a.user_id
    where v_q is null or t.slug ilike v_like or t.name ilike v_like or u.email ilike v_like
    order by t.created_at desc, t.id limit 25 offset (v_page - 1) * 25) x;
  return jsonb_build_object('rows', v_rows, 'total', v_total, 'page', v_page, 'page_size', 25);
end $$;

create or replace function public.platform_get_tenant(p_tenant uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  perform app.require_platform();
  select jsonb_build_object(
      'id', t.id, 'slug', t.slug, 'name', t.name, 'status', t.status, 'created_at', t.created_at,
      'admin_email', u.email, 'admin_name', a.full_name,
      'registrations', (select count(*) from public.registrations r where r.tenant_id = t.id),
      'support_expires_at', (select max(s.expires_at) from public.support_access s
                             where s.tenant_id = t.id and s.admin_id = auth.uid() and s.expires_at > now()))
    into v
  from public.tenants t
  left join public.tenant_admins a on a.tenant_id = t.id and a.role = 'owner' left join auth.users u on u.id = a.user_id
  where t.id = p_tenant;
  if v is null then raise exception 'Tenant not found.' using errcode = 'GS404'; end if;
  return v;
end $$;

-- ============================================================================
-- Grants
-- ============================================================================

revoke all on function app.my_scope() from public, anon, authenticated;
revoke all on function public.list_team(), public.add_team_admin(text), public.remove_team_admin(uuid) from public, anon, authenticated;

-- A policy runs as the caller, so the helper it uses must be callable (like app.my_tenant()).
grant execute on function app.my_scope() to authenticated;
grant execute on function public.list_team(), public.add_team_admin(text), public.remove_team_admin(uuid) to authenticated;
