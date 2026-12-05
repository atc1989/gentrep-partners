-- Member dashboard: a registrant signs in with an emailed link and sees their own page.
--
-- Who is a member: a signed-in person whose CONFIRMED email equals a registration's email on that tenant.
-- No new table and no new role: the match is made inside each function (app.my_registration) from auth.users,
-- never from the request, a token claim the user can edit, or an id the client sends. The slug in the address
-- only picks which of the caller's own memberships to open; a slug where the caller is not registered answers
-- exactly like a slug that does not exist.
--
-- Rules from the first migrations still hold: RLS on everywhere, clients read only (no policy is added here, so a
-- member reads nothing from a table), every write is a definer function that checks its caller, and a new function
-- is revoked from public/anon/authenticated and then granted to exactly who needs it. anon stays at four functions.

-- ============================================================================
-- Audit: a member can be the actor
-- ============================================================================

alter table public.audit_log drop constraint audit_actor_kind;
alter table public.audit_log add constraint audit_actor_kind check (actor_kind in ('tenant_admin', 'platform_admin', 'system', 'member'));

-- ============================================================================
-- The tenant's note to its members (the one blue card). Private: not part of get_site.
-- ============================================================================

alter table public.site_settings
  add column member_note_title text,
  add column member_note text,
  add constraint site_member_note_title check (char_length(member_note_title) <= 60),
  add constraint site_member_note check (char_length(member_note) <= 200);

create or replace function public.get_site(p_slug text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case
    when t.status = 'active' then jsonb_build_object(
      'status', 'active', 'slug', t.slug, 'name', t.name,
      'settings', to_jsonb(s) - 'tenant_id' - 'updated_at' - 'member_note_title' - 'member_note')
    else jsonb_build_object('status', t.status)
  end
  from public.tenants t join public.site_settings s on s.tenant_id = t.id
  where t.slug = p_slug
$$;

create or replace function public.save_site(p_tenant uuid, p_site jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_tenant uuid;
begin
  if p_tenant is not null and p_tenant is distinct from app.my_tenant() then
    perform app.require_platform();
    v_tenant := p_tenant;
  else
    v_tenant := app.require_tenant();
  end if;
  update public.site_settings s set
    brand_color = coalesce(nullif(btrim(p_site ->> 'brand_color'), ''), s.brand_color),
    logo_path = nullif(btrim(p_site ->> 'logo_path'), ''),
    favicon_path = nullif(btrim(p_site ->> 'favicon_path'), ''),
    hero_image_path = nullif(btrim(p_site ->> 'hero_image_path'), ''),
    hero_headline = nullif(btrim(p_site ->> 'hero_headline'), ''),
    hero_text = nullif(btrim(p_site ->> 'hero_text'), ''),
    contact_email = nullif(btrim(p_site ->> 'contact_email'), ''),
    contact_phone = nullif(btrim(p_site ->> 'contact_phone'), ''),
    contact_address = nullif(btrim(p_site ->> 'contact_address'), ''),
    facebook_url = nullif(btrim(p_site ->> 'facebook_url'), ''),
    instagram_url = nullif(btrim(p_site ->> 'instagram_url'), ''),
    tiktok_url = nullif(btrim(p_site ->> 'tiktok_url'), ''),
    youtube_url = nullif(btrim(p_site ->> 'youtube_url'), ''),
    footer_blurb = nullif(btrim(p_site ->> 'footer_blurb'), ''),
    seo_title = nullif(btrim(p_site ->> 'seo_title'), ''),
    seo_description = nullif(btrim(p_site ->> 'seo_description'), ''),
    show_features = coalesce((p_site ->> 'show_features')::boolean, s.show_features),
    show_join = coalesce((p_site ->> 'show_join')::boolean, s.show_join),
    show_faq = coalesce((p_site ->> 'show_faq')::boolean, s.show_faq),
    show_contact = coalesce((p_site ->> 'show_contact')::boolean, s.show_contact),
    reg_category_label = coalesce(nullif(btrim(p_site ->> 'reg_category_label'), ''), s.reg_category_label),
    reg_categories = case when p_site ? 'reg_categories' then app.clean_list(p_site -> 'reg_categories', 20, 60) else s.reg_categories end,
    reg_show_address = coalesce((p_site ->> 'reg_show_address')::boolean, s.reg_show_address),
    reg_show_source = coalesce((p_site ->> 'reg_show_source')::boolean, s.reg_show_source),
    member_note_title = nullif(btrim(p_site ->> 'member_note_title'), ''),
    member_note = nullif(btrim(p_site ->> 'member_note'), ''),
    updated_at = now()
  where s.tenant_id = v_tenant;
  if p_tenant is not null and p_tenant is distinct from app.my_tenant() then
    perform app.log(v_tenant, 'platform_admin', 'site_edited', v_tenant, '{}');
  end if;
end $$;

-- ============================================================================
-- Helpers (private schema)
-- ============================================================================

-- The caller's own registration on the tenant with this slug. "Not registered there", "no such site" and
-- "suspended site" all give the same answer. The email comes from auth.users and must be confirmed.
create function app.my_registration(p_slug text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in to continue.' using errcode = '42501'; end if;
  select r.id into v_id
  from auth.users u
  join public.registrations r on r.email = lower(u.email)
  join public.tenants t on t.id = r.tenant_id
  where u.id = auth.uid() and u.email_confirmed_at is not null and t.slug = p_slug and t.status = 'active';
  if v_id is null then raise exception 'You do not have access to that.' using errcode = '42501'; end if;
  return v_id;
end $$;

-- The Monday of the week a moment falls in, in company time (UTC+8).
create function app.week_of(p timestamptz) returns date
language sql immutable set search_path = '' as $$
  select date_trunc('week', (p at time zone 'UTC') + interval '8 hours')::date
$$;

-- ============================================================================
-- The dashboard: one call, everything the screen needs
-- ============================================================================

-- What a member gets: their own details, how many people joined with their code, the last 16 weeks of that, and the
-- people who joined, as FIRST NAME and DATE only (no email, mobile, city or code of anyone else), by name.
create function public.member_home(p_slug text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_id uuid := app.my_registration(p_slug);
  r public.registrations;
  s public.site_settings;
  v_this date := app.week_of(now());
begin
  select * into r from public.registrations where id = v_id;
  select * into s from public.site_settings where tenant_id = r.tenant_id;
  return jsonb_build_object(
    'me', jsonb_build_object(
      'name_prefix', r.name_prefix, 'full_name', r.full_name, 'email', r.email, 'mobile', r.mobile, 'city', r.city,
      'category', r.category, 'address', r.address, 'source', r.source, 'member_code', r.member_code, 'joined_at', r.created_at),
    'invited', (select count(*) from public.registrations c where c.referred_by = r.id),
    'weekly', (
      select jsonb_agg(jsonb_build_object('week', w.week, 'count', w.n) order by w.week)
      from (
        select g.week, (select count(*) from public.registrations c where c.referred_by = r.id and app.week_of(c.created_at) = g.week) as n
        from (select v_this - (i * 7) as week from generate_series(0, 15) i) g) w),
    'invitees', coalesce((
      select jsonb_agg(jsonb_build_object('first_name', x.first_name, 'joined_at', x.joined_at) order by lower(x.first_name), x.joined_at)
      from (
        select split_part(c.full_name, ' ', 1) as first_name, c.created_at as joined_at
        from public.registrations c where c.referred_by = r.id
        order by lower(split_part(c.full_name, ' ', 1)), c.created_at limit 200) x), '[]'::jsonb),
    'note', case when s.member_note is null and s.member_note_title is null then null
                 else jsonb_build_object('title', s.member_note_title, 'text', s.member_note) end);
end $$;

-- ============================================================================
-- A member changes or erases their own record
-- ============================================================================

-- Everything except the email (the email is how the person proves who they are). Same rules as registering.
create function public.update_my_details(p_slug text, p_member jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := app.my_registration(p_slug);
  r public.registrations;
  s public.site_settings;
  v_category text;
  v_address text;
  v_source text;
begin
  if p_member is null or jsonb_typeof(p_member) <> 'object' then raise exception 'Some values are missing or not allowed.'; end if;
  select * into r from public.registrations where id = v_id for update;
  select * into s from public.site_settings where tenant_id = r.tenant_id;

  v_category := nullif(btrim(p_member ->> 'category'), '');
  if cardinality(s.reg_categories) > 0 then
    if v_category is null or not (v_category = any (s.reg_categories)) then raise exception 'Choose one of the listed options.'; end if;
  else
    v_category := null;
  end if;

  v_address := nullif(btrim(p_member ->> 'address'), '');
  if s.reg_show_address then
    if v_address is null then raise exception 'Enter your address.'; end if;
  else
    v_address := null;
  end if;
  v_source := case when s.reg_show_source then nullif(btrim(p_member ->> 'source'), '') end;

  update public.registrations set
    name_prefix = nullif(btrim(p_member ->> 'name_prefix'), ''),
    full_name = btrim(p_member ->> 'full_name'),
    mobile = p_member ->> 'mobile',
    city = btrim(p_member ->> 'city'),
    category = v_category, address = v_address, source = v_source
  where id = r.id;
  perform app.log(r.tenant_id, 'member', 'member_edited', r.id, '{}');
end $$;

-- Erases the caller's own registration on this tenant. People they invited keep their record (referred_by is cleared).
-- Says whether the sign-in account itself is now unused, so the API can remove it too (nothing is kept "just in case").
create function public.delete_my_registration(p_slug text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := app.my_registration(p_slug);
  v_tenant uuid;
  v_uid uuid := auth.uid();
begin
  select tenant_id into v_tenant from public.registrations where id = v_id;
  delete from public.registrations where id = v_id;
  perform app.log(v_tenant, 'member', 'member_deleted', v_id, '{}');
  return jsonb_build_object('remove_account',
    not exists (select 1 from public.registrations r join auth.users u on lower(u.email) = r.email where u.id = v_uid)
    and not exists (select 1 from public.tenant_admins a where a.user_id = v_uid)
    and not exists (select 1 from app.platform_admins p where p.user_id = v_uid));
end $$;

-- ============================================================================
-- Grants: signed-in only. anon gets nothing new.
-- ============================================================================

revoke all on function app.my_registration(text), app.week_of(timestamptz) from public, anon, authenticated;
revoke all on function public.member_home(text), public.update_my_details(text, jsonb), public.delete_my_registration(text)
  from public, anon, authenticated;
grant execute on function public.member_home(text), public.update_my_details(text, jsonb), public.delete_my_registration(text)
  to authenticated;
