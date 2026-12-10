// Policy and function tests, run on the real migrations in PGlite. Offline: never touches a hosted project.
// Playbook: 11 - Multi-Tenant Pattern "Tests". Each test builds the tenants it needs and does not rely on order.
import { beforeAll, describe, expect, test } from "bun:test";
import { as, openDb, type Claims, type Db } from "./pglite";

let db: Db;
beforeAll(async () => {
  db = await openDb();
});

type Result = { rows: any[]; code?: string; message?: string };
async function run(role: "anon" | "authenticated" | "service_role", claims: Claims | null, sql: string, params: unknown[] = []): Promise<Result> {
  return as(db, role, claims, async () => {
    try {
      const r = await db.query(sql, params);
      return { rows: r.rows as any[] };
    } catch (e) {
      const err = e as { code?: string; message?: string };
      return { rows: [], code: err.code, message: err.message };
    }
  });
}
const root = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as any[];
const rpc = (claims: Claims | null, fn: string, args: unknown[] = [], role: "anon" | "authenticated" | "service_role" = "authenticated") =>
  run(role, claims, `select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as v`, args);

let seq = 0;
const uniq = (p: string) => `${p}${++seq}${Math.random().toString(36).slice(2, 6)}`;

async function mkUser(opts: { confirmed?: boolean; pending?: { slug: string; name: string; admin_name?: string } } = {}) {
  const [u] = await root(
    `insert into auth.users (email, email_confirmed_at, raw_app_meta_data) values ($1, $2, $3) returning id`,
    [`${uniq("u")}@example.test`, opts.confirmed === false ? null : new Date().toISOString(), JSON.stringify(opts.pending ? { pending_tenant: { admin_name: "Ada Admin", ...opts.pending } } : {})],
  );
  return u.id as string;
}

/** A tenant made the way the product makes it: a confirmed user with pending metadata calls activate_my_tenant. */
async function mkTenant(slug = uniq("t")) {
  const user = await mkUser({ pending: { slug, name: `Shop ${slug}` } });
  const res = await rpc({ sub: user }, "activate_my_tenant");
  if (res.code) throw new Error(`mkTenant failed: ${res.message}`);
  const [t] = await root(`select id from public.tenants where slug = $1`, [slug]);
  return { slug, user, id: t.id as string, claims: { sub: user } as Claims };
}

async function register(slug: string, email = `${uniq("p")}@example.test`, mobile = "+639171234567", extra: Record<string, unknown> = {}) {
  return rpc(null, "register_member", [slug, { full_name: "Maria Santos", email, mobile, city: "Davao City", ...extra }, "v1"], "anon");
}
const hashOf = (n: number) => n.toString(16).padStart(64, "0");
const codeOf = async (tenant: string, email: string) =>
  (await root(`select id, member_code from public.registrations where tenant_id = $1 and email = $2`, [tenant, email]))[0] as { id: string; member_code: number };

async function mkPlatform() {
  const user = await mkUser();
  const r = await rpc(null, "bootstrap_platform_admin", [user], "service_role");
  if (r.code) throw new Error(r.message);
  return { user, aal1: { sub: user, aal: "aal1" } as Claims, aal2: { sub: user, aal: "aal2" } as Claims };
}

describe("structure", () => {
  test("every table has RLS on", async () => {
    const rows = await root(`select schemaname, tablename from pg_tables where schemaname in ('public', 'app') and not rowsecurity`);
    expect(rows).toEqual([]);
  });

  test("every public table carries tenant_id, except the two platform-wide ones", async () => {
    const rows = await root(`
      select t.table_name from information_schema.tables t
      where t.table_schema = 'public' and t.table_type = 'BASE TABLE'
        and not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t.table_name and c.column_name = 'tenant_id')
      order by 1`);
    expect(rows.map((r) => r.table_name)).toEqual(["reserved_slugs", "tenants"]);
  });

  test("anon can execute exactly four functions", async () => {
    const rows = await root(`
      select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'app') and has_function_privilege('anon', p.oid, 'execute') order by 1`);
    expect(rows.map((r) => r.proname)).toEqual(["get_member_card", "get_site", "register_member", "slug_status"]);
  });

  test("signed-in users cannot execute internal helpers", async () => {
    for (const fn of ["app.log(uuid, text, text, uuid, jsonb)", "app.slug_problem(text)", "app.require_platform()", "app.require_tenant()"]) {
      const [r] = await root(`select has_function_privilege('authenticated', '${fn}', 'execute') as ok`);
      expect(r.ok).toBe(false);
    }
    const [bootstrap] = await root(`select has_function_privilege('authenticated', 'public.bootstrap_platform_admin(uuid)', 'execute') as ok`);
    expect(bootstrap.ok).toBe(false);
  });

  test("anon reads no table and no client writes any table", async () => {
    const t = await mkTenant();
    for (const table of ["tenants", "tenant_admins", "site_settings", "registrations", "audit_log", "support_access", "reserved_slugs"]) {
      expect((await run("anon", null, `select * from public.${table}`)).code).toBe("42501");
    }
    const stmts = [
      `insert into public.tenants (slug, name) values ('hack', 'Hack')`,
      `update public.tenants set name = 'x'`,
      `delete from public.tenants`,
      `update public.site_settings set brand_color = '#000000'`,
      `insert into public.registrations (tenant_id, full_name, email, mobile, city, consent_notice_version) values ('${t.id}', 'Xx', 'a@b.cc', '+639171234567', 'Yy', 'v')`,
      `update public.registrations set tenant_id = '${t.id}'`,
      `delete from public.registrations`,
      `delete from public.audit_log`,
      `insert into public.audit_log (actor_kind, action) values ('system', 'forged')`,
      `insert into public.reserved_slugs (slug) values ('mine')`,
      `insert into public.tenant_admins (user_id, tenant_id, full_name) values ('${t.user}', '${t.id}', 'Nn')`,
      `insert into public.support_access (tenant_id, admin_id, reason, expires_at) values ('${t.id}', '${t.user}', 'long enough reason', now() + interval '1 day')`,
    ];
    for (const sql of stmts) expect((await run("authenticated", t.claims, sql)).code).toBe("42501");
  });
});

describe("tenant sign-up (activate_my_tenant)", () => {
  test("a confirmed user opens the site that was waiting; defaults exist; a log row is written", async () => {
    const t = await mkTenant();
    const [s] = await root(`select * from public.site_settings where tenant_id = $1`, [t.id]);
    expect(s.brand_color).toBe("#0068d0");
    expect(s.show_features).toBe(true);
    expect(s.show_faq).toBe(false);
    const log = await root(`select action, actor_kind from public.audit_log where tenant_id = $1`, [t.id]);
    expect(log).toEqual([{ action: "tenant_created", actor_kind: "tenant_admin" }]);
  });

  test("calling it twice returns the same site and makes nothing new", async () => {
    const t = await mkTenant();
    const again = await rpc(t.claims, "activate_my_tenant", ["some-other-slug"]);
    expect(again.rows[0].v).toEqual({ slug: t.slug });
    expect((await root(`select count(*)::int as n from public.tenants where id = $1`, [t.id]))[0].n).toBe(1);
  });

  test("an unconfirmed email cannot open a site", async () => {
    const user = await mkUser({ confirmed: false, pending: { slug: uniq("u"), name: "Nope Shop" } });
    const r = await rpc({ sub: user }, "activate_my_tenant");
    expect(r.code).toBe("42501");
  });

  test("a user with nothing waiting gets a plain message", async () => {
    const user = await mkUser();
    const r = await rpc({ sub: user }, "activate_my_tenant");
    expect(r.message).toContain("no site waiting");
  });

  test("a taken, reserved or malformed address is refused, and a new one can be chosen", async () => {
    const taken = await mkTenant();
    const user = await mkUser({ pending: { slug: taken.slug, name: "Late Shop" } });
    expect((await rpc({ sub: user }, "activate_my_tenant")).message).toContain("taken");
    expect((await rpc({ sub: user }, "activate_my_tenant", ["admin"])).message).toContain("not available");
    expect((await rpc({ sub: user }, "activate_my_tenant", ["A_B"])).message).toContain("3 to 40");
    expect((await rpc({ sub: user }, "activate_my_tenant", ["--ab"])).message).toContain("3 to 40");
    const ok = await rpc({ sub: user }, "activate_my_tenant", [uniq("fresh")]);
    expect(ok.code).toBeUndefined();
  });

  test("metadata a user writes themselves does not count (only app_metadata does)", async () => {
    const [u] = await root(`insert into auth.users (email, email_confirmed_at, raw_user_meta_data) values ($1, now(), $2) returning id`, [
      `${uniq("m")}@example.test`,
      JSON.stringify({ pending_tenant: { slug: uniq("evil"), name: "Evil Shop" } }),
    ]);
    const r = await rpc({ sub: u.id }, "activate_my_tenant");
    expect(r.message).toContain("no site waiting");
  });

  test("slug_status tells available, taken, reserved, invalid", async () => {
    const t = await mkTenant();
    const status = async (s: string) => (await rpc(null, "slug_status", [s], "anon")).rows[0].v;
    expect(await status(uniq("free"))).toBe("available");
    expect(await status(t.slug)).toBe("taken");
    expect(await status("www")).toBe("reserved");
    expect(await status("Bad Slug")).toBe("invalid");
    expect(await status("ab")).toBe("invalid");
  });

  test("whoami reports the tenant, the pending site and the sign-in level", async () => {
    const t = await mkTenant();
    const me = (await rpc(t.claims, "whoami")).rows[0].v;
    expect(me.tenant.slug).toBe(t.slug);
    expect(me.platform_admin).toBe(false);
    expect(me.aal).toBe("aal1");
    const waiting = await mkUser({ pending: { slug: uniq("w"), name: "Waiting Shop" } });
    expect((await rpc({ sub: waiting }, "whoami")).rows[0].v.pending.name).toBe("Waiting Shop");
    expect((await rpc(null, "whoami")).code).toBe("42501");
  });
});

describe("public pages (anon)", () => {
  test("get_site returns public settings only, nothing about people or admins", async () => {
    const t = await mkTenant();
    const v = (await rpc(null, "get_site", [t.slug], "anon")).rows[0].v;
    expect(v.status).toBe("active");
    expect(v.name).toBe(`Shop ${t.slug}`);
    expect(Object.keys(v.settings)).toContain("brand_color");
    expect(JSON.stringify(v)).not.toContain(t.user);
    expect((await rpc(null, "get_site", ["no-such-site"], "anon")).rows[0].v).toBeNull();
  });

  test("registering stores one row; a second try with the same email in any case adds nothing and says nothing", async () => {
    const t = await mkTenant();
    const email = `${uniq("dup")}@example.test`;
    expect((await register(t.slug, email)).code).toBeUndefined();
    expect((await register(t.slug, email.toUpperCase())).code).toBeUndefined();
    const rows = await root(`select email, mobile, consent_notice_version from public.registrations where tenant_id = $1`, [t.id]);
    expect(rows).toEqual([{ email, mobile: "+639171234567", consent_notice_version: "v1" }]);
  });

  test("the same person can register with two tenants, each sees only its own", async () => {
    const a = await mkTenant();
    const b = await mkTenant();
    const email = `${uniq("both")}@example.test`;
    await register(a.slug, email);
    await register(b.slug, email);
    expect((await root(`select count(*)::int as n from public.registrations where email = $1`, [email]))[0].n).toBe(2);
  });

  test("bad values are refused by the table itself", async () => {
    const t = await mkTenant();
    expect((await register(t.slug, "not-an-email")).code).toBe("23514");
    expect((await register(t.slug, `${uniq("x")}@example.test`, "0917")).code).toBe("23514");
    expect((await register(t.slug, `${uniq("x")}@example.test`, undefined, { full_name: "X" })).code).toBe("23514");
    expect((await register(t.slug, `${uniq("x")}@example.test`, undefined, { name_prefix: "Lord" })).code).toBe("23514");
    expect((await register(t.slug, `${uniq("x")}@example.test`, undefined, { link_hash: "not-a-hash" })).code).toBe("23514");
  });

  test("an unknown site, and a suspended one, refuse registrations", async () => {
    expect((await register("no-such-site")).message).toContain("not taking registrations");
    const t = await mkTenant();
    await root(`update public.tenants set status = 'suspended' where id = $1`, [t.id]);
    expect((await register(t.slug)).message).toContain("not taking registrations");
    expect((await rpc(null, "get_site", [t.slug], "anon")).rows[0].v).toEqual({ status: "suspended" });
  });

  test("a flood is capped per tenant per hour", async () => {
    const t = await mkTenant();
    await root(
      `insert into public.registrations (tenant_id, full_name, email, mobile, city, consent_notice_version)
       select $1, 'Flood Person', 'flood' || g || '@example.test', '+639171234567', 'Manila', 'v1' from generate_series(1, 500) g`,
      [t.id],
    );
    expect((await register(t.slug)).message).toContain("busy");
  });
});

describe("tenant isolation: tenant A's admin against tenant B", () => {
  let A: Awaited<ReturnType<typeof mkTenant>>, B: Awaited<ReturnType<typeof mkTenant>>;
  let aReg: string, bReg: string;
  beforeAll(async () => {
    A = await mkTenant();
    B = await mkTenant();
    await register(A.slug, "ann@example.test");
    await register(A.slug, "al@example.test");
    await register(B.slug, "bob@example.test");
    aReg = (await root(`select id from public.registrations where tenant_id = $1 and email = 'ann@example.test'`, [A.id]))[0].id;
    bReg = (await root(`select id from public.registrations where tenant_id = $1`, [B.id]))[0].id;
  });

  test("direct reads return only A's rows on every table", async () => {
    const cols: Record<string, string> = { registrations: "id, tenant_id, email" };
    const sel = async (t: string) => {
      const r = await run("authenticated", A.claims, `select ${cols[t] ?? "*"} from public.${t}`);
      expect(r.code).toBeUndefined();
      return r.rows;
    };
    expect((await sel("tenants")).map((r) => r.id)).toEqual([A.id]);
    expect((await sel("tenant_admins")).map((r) => r.tenant_id)).toEqual([A.id]);
    expect((await sel("site_settings")).map((r) => r.tenant_id)).toEqual([A.id]);
    expect((await sel("registrations")).every((r) => r.tenant_id === A.id)).toBe(true);
    expect((await sel("registrations")).length).toBe(2);
    expect((await sel("audit_log")).every((r) => r.tenant_id === A.id)).toBe(true);
    expect((await run("authenticated", A.claims, `select * from public.reserved_slugs`)).code).toBe("42501");
  });

  test("registrations has no read grant on columns outside the named list", async () => {
    const r = await run("authenticated", A.claims, `select tenant_id, email from public.registrations`);
    expect(r.code).toBeUndefined();
    const all = await run("authenticated", A.claims, `select consent_notice_version from public.registrations`);
    expect(all.code).toBe("42501");
  });

  test("listing: own rows by default, B by id is refused, search and paging work", async () => {
    const own = (await rpc(A.claims, "list_registrations")).rows[0].v;
    expect(own.total).toBe(2);
    expect(own.rows.map((r: any) => r.email).sort()).toEqual(["al@example.test", "ann@example.test"]);
    expect((await rpc(A.claims, "list_registrations", [B.id])).code).toBe("42501");
    const found = (await rpc(A.claims, "list_registrations", [null, "ann"])).rows[0].v;
    expect(found.rows.map((r: any) => r.email)).toEqual(["ann@example.test"]);
    expect((await rpc(A.claims, "list_registrations", [null, "%"])).rows[0].v.total).toBe(0); // wildcard is literal
    expect((await rpc(A.claims, "list_registrations", [null, null, 5])).rows[0].v.rows).toEqual([]);
  });

  test("deleting: B's row is not found and stays; own row goes and is logged without personal data", async () => {
    const miss = await rpc(A.claims, "delete_registration", [bReg]);
    expect(miss.code).toBe("GS404");
    expect((await root(`select count(*)::int as n from public.registrations where id = $1`, [bReg]))[0].n).toBe(1);
    const t = await mkTenant();
    await register(t.slug, "gone@example.test");
    const id = (await root(`select id from public.registrations where tenant_id = $1`, [t.id]))[0].id;
    expect((await rpc(t.claims, "delete_registration", [id])).code).toBeUndefined();
    const log = await root(`select action, target_id, detail from public.audit_log where tenant_id = $1 and action = 'registration_deleted'`, [t.id]);
    expect(log).toEqual([{ action: "registration_deleted", target_id: id, detail: {} }]);
    expect(JSON.stringify(log)).not.toContain("gone@example.test");
  });

  test("export returns only own rows and writes a log row with the count", async () => {
    const t = await mkTenant();
    await register(t.slug, "e1@example.test");
    await register(t.slug, "e2@example.test");
    const rows = (await rpc(t.claims, "export_registrations")).rows[0].v;
    expect(rows.length).toBe(2);
    expect(rows.every((r: any) => r.email.startsWith("e"))).toBe(true);
    const log = await root(`select detail from public.audit_log where tenant_id = $1 and action = 'registrations_exported'`, [t.id]);
    expect(log).toEqual([{ detail: { rows: 2 } }]);
  });

  test("site settings: own save works; B's is refused; foreign image paths and unsafe values are refused", async () => {
    const own = await rpc(A.claims, "save_site", [null, { brand_color: "#112233", hero_headline: "Hello there", show_faq: true, contact_phone: "+63 917 123 4567" }]);
    expect(own.code).toBeUndefined();
    const [s] = await root(`select brand_color, hero_headline, show_faq, show_features, contact_phone from public.site_settings where tenant_id = $1`, [A.id]);
    expect(s).toEqual({ brand_color: "#112233", hero_headline: "Hello there", show_faq: true, show_features: true, contact_phone: "+63 917 123 4567" });

    expect((await rpc(A.claims, "save_site", [B.id, { brand_color: "#000000" }])).code).toBe("42501");
    expect((await root(`select brand_color from public.site_settings where tenant_id = $1`, [B.id]))[0].brand_color).toBe("#0068d0");

    const uuid = crypto.randomUUID();
    expect((await rpc(A.claims, "save_site", [null, { logo_path: `${B.id}/${uuid}.png` }])).code).toBe("23514");
    expect((await rpc(A.claims, "save_site", [null, { logo_path: `${A.id}/${uuid}.png` }])).code).toBeUndefined();
    expect((await rpc(A.claims, "save_site", [null, { logo_path: `${A.id}/../${uuid}.png` }])).code).toBe("23514");
    expect((await rpc(A.claims, "save_site", [null, { brand_color: "red" }])).code).toBe("23514");
    expect((await rpc(A.claims, "save_site", [null, { facebook_url: "javascript:alert(1)" }])).code).toBe("23514");
    expect((await rpc(A.claims, "save_site", [null, { facebook_url: "https://facebook.com/shop" }])).code).toBeUndefined();
    expect((await rpc(A.claims, "save_site", [null, { hero_text: "x".repeat(301) }])).code).toBe("23514");
    expect((await rpc(A.claims, "save_site", [null, { contact_email: "nope" }])).code).toBe("23514");
    expect((await rpc(A.claims, "save_site", [null, { contact_email: "a@b.cc?bcc=x@y.zz&body=hi" }])).code).toBe("23514"); // goes into a mailto: link
  });

  test("renaming and reading the admin view of B are refused", async () => {
    expect((await rpc(A.claims, "update_tenant_name", [B.id, "Hijacked"])).code).toBe("42501");
    expect((await rpc(A.claims, "get_admin_site", [B.id])).code).toBe("42501");
    expect((await root(`select name from public.tenants where id = $1`, [B.id]))[0].name).toBe(`Shop ${B.slug}`);
    expect((await rpc(A.claims, "update_tenant_name", [null, "Better Name"])).code).toBeUndefined();
    expect((await rpc(A.claims, "update_tenant_name", [null, "x"])).code).toBe("23514");
  });

  test("a tenant admin cannot call any platform function", async () => {
    for (const [fn, args] of [
      ["platform_list_tenants", []], ["platform_get_tenant", [B.id]], ["platform_set_status", [B.id, "suspended"]],
      ["platform_set_slug", [B.id, "stolen"]], ["platform_grant_support", [B.id, "I would like to look"]],
      ["platform_member_login", [B.id, crypto.randomUUID()]], ["platform_list_audit", []], ["platform_list_reserved", []], ["platform_add_reserved", ["x1"]], ["platform_remove_reserved", ["www"]],
    ] as const) {
      expect((await rpc(A.claims, fn, [...args])).code).toBe("42501");
    }
  });

  test("brand images: only into one's own folder, with a generated name", async () => {
    const ins = (name: string) => run("authenticated", A.claims, `insert into storage.objects (bucket_id, name) values ('brand', $1)`, [name]);
    expect((await ins(`${A.id}/${crypto.randomUUID()}.png`)).code).toBeUndefined();
    expect((await ins(`${B.id}/${crypto.randomUUID()}.png`)).code).toBe("42501");
    expect((await ins(`${A.id}/logo.png`)).code).toBe("42501");
    expect((await ins(`${A.id}/${crypto.randomUUID()}.svg`)).code).toBe("42501");
    expect((await run("authenticated", A.claims, `insert into storage.objects (bucket_id, name) values ('other', $1)`, [`${A.id}/${crypto.randomUUID()}.png`])).code).toBe("42501");
    const [b] = await root(`select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'brand'`);
    expect(b).toEqual({ public: true, file_size_limit: 2097152, allowed_mime_types: ["image/png", "image/jpeg", "image/webp"] });
  });

  test("a registrant-style outsider (signed in, no tenant) gets nothing", async () => {
    const nobody = { sub: await mkUser() };
    expect(await run("authenticated", nobody, `select id, email from public.registrations`)).toEqual({ rows: [] });
    expect((await rpc(nobody, "list_registrations")).code).toBe("42501");
    expect((await rpc(nobody, "export_registrations")).code).toBe("42501");
    expect((await rpc(nobody, "save_site", [null, {}])).code).toBe("42501");
  });
});

describe("platform admin (super admin)", () => {
  test("bootstrap is for the service role only", async () => {
    const user = await mkUser();
    expect((await rpc({ sub: user }, "bootstrap_platform_admin", [user])).code).toBe("42501");
    expect((await rpc(null, "bootstrap_platform_admin", [user], "anon")).code).toBe("42501");
    expect((await rpc(null, "bootstrap_platform_admin", [user], "service_role")).code).toBeUndefined();
  });

  test("without a second factor, a platform admin gets mfa_required and sees no tenant rows", async () => {
    const t = await mkTenant();
    const p = await mkPlatform();
    expect((await rpc(p.aal1, "platform_list_tenants")).message).toBe("mfa_required");
    expect(await run("authenticated", p.aal1, `select id from public.tenants where id = $1`, [t.id])).toEqual({ rows: [] });
    expect((await rpc(p.aal1, "whoami")).rows[0].v).toMatchObject({ platform_admin: true, aal: "aal1" });
  });

  test("with a second factor, lists every tenant with counts and the admin email", async () => {
    const t = await mkTenant();
    await register(t.slug);
    const p = await mkPlatform();
    const v = (await rpc(p.aal2, "platform_list_tenants", [t.slug])).rows[0].v;
    expect(v.total).toBe(1);
    expect(v.rows[0]).toMatchObject({ slug: t.slug, status: "active", registrations: 1 });
    expect(v.rows[0].admin_email).toContain("@example.test");
  });

  test("tenants' people stay hidden until a grant with a reason; the grant is logged, shown to the tenant, and expires", async () => {
    const t = await mkTenant();
    await register(t.slug, "private@example.test");
    const p = await mkPlatform();

    expect((await rpc(p.aal2, "list_registrations", [t.id])).code).toBe("42501");
    expect(await run("authenticated", p.aal2, `select id, email from public.registrations where tenant_id = $1`, [t.id])).toEqual({ rows: [] });
    expect((await rpc(p.aal2, "platform_grant_support", [t.id, "too short"])).message).toContain("at least 10");

    const granted = await rpc(p.aal2, "platform_grant_support", [t.id, "Customer asked us to check their list"]);
    expect(granted.code).toBeUndefined();
    const seen = (await rpc(p.aal2, "list_registrations", [t.id])).rows[0].v;
    expect(seen.rows.map((r: any) => r.email)).toEqual(["private@example.test"]);
    expect((await run("authenticated", p.aal2, `select email from public.registrations where tenant_id = $1`, [t.id])).rows.length).toBe(1);

    const audit = (await rpc(t.claims, "list_my_audit")).rows[0].v.rows;
    const actions = audit.map((r: any) => r.action);
    expect(actions).toContain("support_granted");
    expect(actions).toContain("support_view");
    expect(audit.find((r: any) => r.action === "support_granted").detail.reason).toBe("Customer asked us to check their list");

    // aal1 with the same grant: still nothing.
    expect((await rpc(p.aal1, "list_registrations", [t.id])).code).toBe("42501");
    // another platform admin does not inherit the grant.
    const other = await mkPlatform();
    expect((await rpc(other.aal2, "list_registrations", [t.id])).code).toBe("42501");

    await root(`update public.support_access set expires_at = now() - interval '1 minute' where tenant_id = $1`, [t.id]);
    expect((await rpc(p.aal2, "list_registrations", [t.id])).code).toBe("42501");
    expect((await rpc(p.aal2, "platform_get_tenant", [t.id])).rows[0].v.support_expires_at).toBeNull();
  });

  test("platform_member_login: only inside an open grant, only for a plain member, and it is logged without the email", async () => {
    const t = await mkTenant();
    const email = `${uniq("m")}@example.test`;
    await register(t.slug, email);
    const reg = await codeOf(t.id, email);
    const p = await mkPlatform();
    const other = await mkTenant();
    await register(other.slug, `${uniq("o")}@example.test`);

    // No grant yet: refused. A tenant admin and a signed-out caller are refused too.
    expect((await rpc(p.aal2, "platform_member_login", [t.id, reg.id])).code).toBe("42501");
    expect((await rpc(t.claims, "platform_member_login", [t.id, reg.id])).code).toBe("42501");
    expect((await rpc(null, "platform_member_login", [t.id, reg.id], "anon")).code).toBe("42501");

    await rpc(p.aal2, "platform_grant_support", [t.id, "Member lost their invite QR"]);
    expect((await rpc(p.aal1, "platform_member_login", [t.id, reg.id])).code).toBe("42501"); // second factor still counts
    const ok = await rpc(p.aal2, "platform_member_login", [t.id, reg.id]);
    expect(ok.code).toBeUndefined();
    expect(ok.rows[0].v).toEqual({ email, slug: t.slug });

    // The grant is for this tenant only, and the registration must belong to it.
    const [foreign] = await root(`select id from public.registrations where tenant_id = $1`, [other.id]);
    expect((await rpc(p.aal2, "platform_member_login", [t.id, foreign.id])).code).toBe("GS404");
    expect((await rpc(p.aal2, "platform_member_login", [other.id, foreign.id])).code).toBe("42501");

    // The tenant sees it in its own log, and the log holds no email.
    const entry = (await rpc(t.claims, "list_my_audit")).rows[0].v.rows.find((r: any) => r.action === "platform_member_login");
    expect(entry.actor_kind).toBe("platform_admin");
    expect(JSON.stringify(entry)).not.toContain(email);

    // A registrant whose address is also an admin account (the owner, or a super admin) is never signed in as.
    const [owner] = await root(`select email from auth.users where id = $1`, [t.user]);
    await register(t.slug, owner.email);
    const ownerReg = await codeOf(t.id, owner.email);
    const refused = await rpc(p.aal2, "platform_member_login", [t.id, ownerReg.id]);
    expect(refused.code).toBe("GS409");
    expect(refused.message).toContain("also an admin");

    // An expired grant closes it again.
    await root(`update public.support_access set expires_at = now() - interval '1 minute' where tenant_id = $1`, [t.id]);
    expect((await rpc(p.aal2, "platform_member_login", [t.id, reg.id])).code).toBe("42501");
  });

  test("suspending a tenant locks its admin out without deleting anything; reactivating restores it", async () => {
    const t = await mkTenant();
    await register(t.slug, "keep@example.test");
    const p = await mkPlatform();
    expect((await rpc(p.aal2, "platform_set_status", [t.id, "suspended"])).code).toBeUndefined();

    expect((await rpc(t.claims, "list_registrations")).message).toBe("site_suspended");
    expect((await rpc(t.claims, "get_admin_site")).message).toBe("site_suspended");
    expect((await rpc(t.claims, "save_site", [null, {}])).message).toBe("site_suspended");
    expect(await run("authenticated", t.claims, `select id, email from public.registrations`)).toEqual({ rows: [] });
    expect((await rpc(t.claims, "whoami")).rows[0].v.tenant.status).toBe("suspended");
    expect((await rpc(null, "get_site", [t.slug], "anon")).rows[0].v).toEqual({ status: "suspended" });
    expect((await root(`select count(*)::int as n from public.registrations where tenant_id = $1`, [t.id]))[0].n).toBe(1);

    expect((await rpc(p.aal2, "platform_set_status", [t.id, "active"])).code).toBeUndefined();
    expect((await rpc(t.claims, "list_registrations")).rows[0].v.total).toBe(1);
    expect((await rpc(p.aal2, "platform_set_status", [t.id, "deleted"])).message).toContain("active or suspended");
    const acts = (await root(`select action from public.audit_log where tenant_id = $1 order by id`, [t.id])).map((r) => r.action);
    expect(acts).toEqual(["tenant_created", "tenant_suspended", "tenant_reactivated"]);
  });

  test("changing a slug: reserved and taken are refused; the old address stops working; the change is logged", async () => {
    const t = await mkTenant();
    const other = await mkTenant();
    const p = await mkPlatform();
    expect((await rpc(p.aal2, "platform_set_slug", [t.id, "www"])).message).toContain("reserved");
    expect((await rpc(p.aal2, "platform_set_slug", [t.id, other.slug])).message).toContain("taken");
    expect((await rpc(p.aal2, "platform_set_slug", [t.id, "Bad Slug"])).message).toContain("3 to 40");
    const next = uniq("renamed");
    expect((await rpc(p.aal2, "platform_set_slug", [t.id, next])).code).toBeUndefined();
    expect((await rpc(null, "get_site", [t.slug], "anon")).rows[0].v).toBeNull();
    expect((await rpc(null, "get_site", [next], "anon")).rows[0].v.slug).toBe(next);
    const log = await root(`select detail from public.audit_log where tenant_id = $1 and action = 'slug_changed'`, [t.id]);
    expect(log).toEqual([{ detail: { from: t.slug, to: next } }]);
  });

  test("the reserved list can be edited and the change takes effect", async () => {
    const p = await mkPlatform();
    const word = uniq("blocked");
    expect((await rpc(p.aal2, "platform_add_reserved", [word])).code).toBeUndefined();
    expect((await rpc(null, "slug_status", [word], "anon")).rows[0].v).toBe("reserved");
    expect((await rpc(p.aal2, "platform_list_reserved")).rows[0].v).toContain(word);
    expect((await rpc(p.aal2, "platform_remove_reserved", [word])).code).toBeUndefined();
    expect((await rpc(null, "slug_status", [word], "anon")).rows[0].v).toBe("available");
    expect((await rpc(p.aal2, "platform_add_reserved", ["Not Valid"])).message).toContain("letters");
  });

  test("the platform can edit a tenant's branding without a grant, and that is logged", async () => {
    const t = await mkTenant();
    const p = await mkPlatform();
    expect((await rpc(p.aal2, "save_site", [t.id, { brand_color: "#123456" }])).code).toBeUndefined();
    expect((await rpc(p.aal2, "get_admin_site", [t.id])).rows[0].v.settings.brand_color).toBe("#123456");
    expect((await rpc(p.aal1, "save_site", [t.id, { brand_color: "#654321" }])).message).toBe("mfa_required");
    expect((await root(`select count(*)::int as n from public.audit_log where tenant_id = $1 and action = 'site_edited'`, [t.id]))[0].n).toBe(1);
  });

  test("the audit log can be read by the platform and never changed by anyone", async () => {
    const p = await mkPlatform();
    const v = (await rpc(p.aal2, "platform_list_audit")).rows[0].v;
    expect(v.rows.length).toBeGreaterThan(0);
    for (const sql of [`update public.audit_log set action = 'x'`, `delete from public.audit_log`, `truncate public.audit_log`]) {
      let failed = false;
      try {
        await db.exec(sql);
      } catch (e) {
        failed = (e as Error).message.includes("append-only");
      }
      expect(failed).toBe(true);
    }
  });
});

describe("registration fields, member codes, invites and the member card", () => {
  test("every person gets a random 6-digit code, unique inside their tenant", async () => {
    const t = await mkTenant();
    for (let i = 0; i < 30; i++) await register(t.slug, `code${i}@example.test`);
    const codes = (await root(`select member_code from public.registrations where tenant_id = $1`, [t.id])).map((r) => r.member_code as number);
    expect(new Set(codes).size).toBe(30);
    expect(codes.every((c) => c >= 100000 && c <= 999999)).toBe(true);
    // not a counter: 30 sign-ups in a row are not 30 numbers in a row
    expect(Math.max(...codes) - Math.min(...codes)).toBeGreaterThan(60);
  });

  test("an invite code credits the inviter, only inside the same tenant; an unknown code is ignored", async () => {
    const a = await mkTenant();
    const b = await mkTenant();
    await register(a.slug, "host@example.test");
    await register(b.slug, "stranger@example.test");
    const host = await codeOf(a.id, "host@example.test");
    const stranger = await codeOf(b.id, "stranger@example.test");

    await register(a.slug, "guest@example.test", undefined, { ref_code: host.member_code });
    expect((await root(`select referred_by from public.registrations where tenant_id = $1 and email = 'guest@example.test'`, [a.id]))[0].referred_by).toBe(host.id);

    // a code that exists only in tenant B means nothing in tenant A
    await root(`update public.registrations set member_code = 654321 where id = $1`, [stranger.id]);
    await register(a.slug, "cross@example.test", undefined, { ref_code: 654321 });
    expect((await root(`select referred_by from public.registrations where tenant_id = $1 and email = 'cross@example.test'`, [a.id]))[0].referred_by).toBeNull();

    expect((await register(a.slug, "nocode@example.test", undefined, { ref_code: 5 })).code).toBeUndefined();
    expect((await root(`select referred_by from public.registrations where tenant_id = $1 and email = 'nocode@example.test'`, [a.id]))[0].referred_by).toBeNull();
  });

  test("deleting the inviter keeps the people they invited", async () => {
    const t = await mkTenant();
    await register(t.slug, "gone@example.test");
    const host = await codeOf(t.id, "gone@example.test");
    await register(t.slug, "kept@example.test", undefined, { ref_code: host.member_code });
    expect((await rpc(t.claims, "delete_registration", [host.id])).code).toBeUndefined();
    const rows = await root(`select email, referred_by from public.registrations where tenant_id = $1`, [t.id]);
    expect(rows).toEqual([{ email: "kept@example.test", referred_by: null }]);
  });

  test("category, address and source follow the tenant's form settings", async () => {
    const t = await mkTenant();
    // default: all three are off, so nothing sent for them is stored
    await register(t.slug, "off@example.test", undefined, { category: "Surgery", address: "1 Road", source: "Friend", name_prefix: "Dr." });
    expect(await root(`select category, address, source, name_prefix from public.registrations where tenant_id = $1`, [t.id])).toEqual([
      { category: null, address: null, source: null, name_prefix: "Dr." },
    ]);

    const saved = await rpc(t.claims, "save_site", [null, { reg_category_label: "Specialty", reg_categories: ["Cardiology", " Surgery "], reg_show_address: true, reg_show_source: true }]);
    expect(saved.code).toBeUndefined();
    const site = (await rpc(null, "get_site", [t.slug], "anon")).rows[0].v.settings;
    expect(site).toMatchObject({ reg_category_label: "Specialty", reg_categories: ["Cardiology", "Surgery"], reg_show_address: true, reg_show_source: true });

    expect((await register(t.slug, "nocat@example.test", undefined, { address: "1 Road" })).message).toContain("Choose one");
    expect((await register(t.slug, "badcat@example.test", undefined, { category: "Dentistry", address: "1 Road" })).message).toContain("Choose one");
    expect((await register(t.slug, "noaddr@example.test", undefined, { category: "Surgery" })).message).toContain("address");
    expect((await register(t.slug, "on@example.test", undefined, { category: "Surgery", address: " 1 Road ", source: " Facebook " })).code).toBeUndefined();
    expect(await root(`select category, address, source from public.registrations where tenant_id = $1 and email = 'on@example.test'`, [t.id])).toEqual([
      { category: "Surgery", address: "1 Road", source: "Facebook" },
    ]);
  });

  test("saving the form settings refuses a bad list; leaving the keys out keeps what is there", async () => {
    const t = await mkTenant();
    const save = (s: Record<string, unknown>) => rpc(t.claims, "save_site", [null, s]);
    expect((await save({ reg_categories: Array.from({ length: 21 }, (_, i) => `Option ${i}`) })).message).toContain("up to 20");
    expect((await save({ reg_categories: ["A", "a"] })).message).toContain("twice");
    expect((await save({ reg_categories: ["x".repeat(61)] })).message).toContain("60");
    expect((await save({ reg_categories: "Cardiology" })).message).toContain("list");
    expect((await save({ reg_category_label: "x".repeat(41) })).code).toBe("23514");
    expect((await save({ reg_categories: ["Cardiology"], reg_show_address: true })).code).toBeUndefined();
    expect((await save({ brand_color: "#112233" })).code).toBeUndefined();
    const [s] = await root(`select reg_categories, reg_show_address, reg_category_label from public.site_settings where tenant_id = $1`, [t.id]);
    expect(s).toEqual({ reg_categories: ["Cardiology"], reg_show_address: true, reg_category_label: "Category" });
  });

  test("the member card: right tenant and hash gives the code and invite count; everything else gives nothing", async () => {
    const a = await mkTenant();
    const b = await mkTenant();
    const h = hashOf(12345);
    await register(a.slug, "card@example.test", undefined, { link_hash: h });
    const me = await codeOf(a.id, "card@example.test");
    await register(a.slug, "i1@example.test", undefined, { ref_code: me.member_code });
    await register(a.slug, "i2@example.test", undefined, { ref_code: me.member_code });

    const card = (await rpc(null, "get_member_card", [a.slug, h], "anon")).rows[0].v;
    expect(card).toEqual({ member_code: me.member_code, invited: 2 });
    expect(JSON.stringify(card)).not.toContain("card@example.test");
    expect((await rpc(null, "get_member_card", [b.slug, h], "anon")).rows[0].v).toBeNull();
    expect((await rpc(null, "get_member_card", [a.slug, hashOf(99)], "anon")).rows[0].v).toBeNull();
    expect((await rpc(null, "get_member_card", [a.slug, "nope"], "anon")).rows[0].v).toBeNull();
    expect((await rpc(null, "get_member_card", ["no-such-site", h], "anon")).rows[0].v).toBeNull();

    await root(`update public.tenants set status = 'suspended' where id = $1`, [a.id]);
    expect((await rpc(null, "get_member_card", [a.slug, h], "anon")).rows[0].v).toBeNull();
  });

  test("a repeat registration keeps its first link and only fills a missing one, with the same answer", async () => {
    const t = await mkTenant();
    const email = "again@example.test";
    expect((await register(t.slug, email)).code).toBeUndefined();
    expect((await root(`select link_hash from public.registrations where tenant_id = $1`, [t.id]))[0].link_hash).toBeNull();
    expect((await register(t.slug, email, undefined, { link_hash: hashOf(1) })).code).toBeUndefined();
    expect((await register(t.slug, email, undefined, { link_hash: hashOf(2) })).code).toBeUndefined();
    expect(await root(`select link_hash from public.registrations where tenant_id = $1`, [t.id])).toEqual([{ link_hash: hashOf(1) }]);
  });

  test("the link hash is not readable by a signed-in user, and is not in the list, the export or the log", async () => {
    const t = await mkTenant();
    await register(t.slug, "secret@example.test", undefined, { link_hash: hashOf(7) });
    expect((await run("authenticated", t.claims, `select link_hash from public.registrations`)).code).toBe("42501");
    expect((await run("authenticated", t.claims, `select member_code, category, address, source, name_prefix, referred_by from public.registrations`)).code).toBeUndefined();
    const listed = (await rpc(t.claims, "list_registrations")).rows[0].v;
    const exported = (await rpc(t.claims, "export_registrations")).rows[0].v;
    const log = await root(`select detail from public.audit_log where tenant_id = $1`, [t.id]);
    for (const out of [listed, exported, log]) expect(JSON.stringify(out)).not.toContain(hashOf(7));
  });

  test("the list and export carry the new fields and who invited whom; the list filters by invite code", async () => {
    const t = await mkTenant();
    await register(t.slug, "host@example.test", undefined, { name_prefix: "Dr." });
    const host = await codeOf(t.id, "host@example.test");
    await register(t.slug, "g1@example.test", undefined, { ref_code: host.member_code });
    await register(t.slug, "g2@example.test");

    const all = (await rpc(t.claims, "list_registrations")).rows[0].v;
    expect(all.total).toBe(3);
    expect(all.rows.find((r: any) => r.email === "g1@example.test")).toMatchObject({ referred_by_code: host.member_code, referred_by_name: "Maria Santos" });
    expect(all.rows.find((r: any) => r.email === "host@example.test")).toMatchObject({ name_prefix: "Dr.", member_code: host.member_code, referred_by_code: null });

    const mine = (await rpc(t.claims, "list_registrations", [null, null, 1, host.member_code])).rows[0].v;
    expect(mine.rows.map((r: any) => r.email)).toEqual(["g1@example.test"]);
    expect(mine.total).toBe(1);
    expect((await rpc(t.claims, "list_registrations", [null, null, 1, 123456])).rows[0].v.total).toBe(0);

    const byCode = (await rpc(t.claims, "list_registrations", [null, String(host.member_code)])).rows[0].v;
    expect(byCode.rows.map((r: any) => r.email)).toEqual(["host@example.test"]);

    const exp = (await rpc(t.claims, "export_registrations")).rows[0].v;
    expect(exp.find((r: any) => r.email === "g1@example.test")).toMatchObject({ referred_by_code: host.member_code, name_prefix: null });
  });

  test("another tenant's admin cannot use this tenant's invite code", async () => {
    const a = await mkTenant();
    const b = await mkTenant();
    await register(a.slug, "h@example.test");
    const host = await codeOf(a.id, "h@example.test");
    await register(a.slug, "g@example.test", undefined, { ref_code: host.member_code });
    expect((await rpc(b.claims, "list_registrations", [null, null, 1, host.member_code])).rows[0].v.total).toBe(0);
    expect((await rpc(b.claims, "list_registrations", [a.id, null, 1, host.member_code])).code).toBe("42501");
  });
});

describe("member dashboard (a registrant who signed in)", () => {
  /** A signed-in account whose confirmed email is the one a person registered with. */
  async function member(slug: string, email: string, extra: Record<string, unknown> = {}, confirmed = true) {
    await register(slug, email, undefined, extra);
    const [u] = await root(`insert into auth.users (email, email_confirmed_at) values ($1, $2) on conflict (email) do update set email = excluded.email returning id`, [email, confirmed ? new Date().toISOString() : null]);
    return { claims: { sub: u.id } as Claims, id: u.id as string };
  }
  const home = async (claims: Claims | null, slug: string) => rpc(claims, "member_home", [slug]);

  test("a member sees their own details, code, invite count and 16 weeks; nothing else", async () => {
    const t = await mkTenant();
    const m = await member(t.slug, "me@example.test", { name_prefix: "Dr." });
    const mine = await codeOf(t.id, "me@example.test");
    await register(t.slug, "a@example.test", undefined, { ref_code: mine.member_code });
    await register(t.slug, "b@example.test", undefined, { ref_code: mine.member_code });
    const v = (await home(m.claims, t.slug)).rows[0].v;
    expect(v.me).toMatchObject({ full_name: "Maria Santos", email: "me@example.test", member_code: mine.member_code, name_prefix: "Dr." });
    expect(v.invited).toBe(2);
    expect(v.weekly).toHaveLength(16);
    expect(v.weekly.reduce((n: number, w: any) => n + w.count, 0)).toBe(2);
    expect(v.weekly.at(-1).count).toBe(2); // both joined this week
    expect(v.note).toBeNull();
  });

  test("invitees are first name and date only, in name order, and only the member's own", async () => {
    const t = await mkTenant();
    const m = await member(t.slug, "host@example.test");
    const mine = await codeOf(t.id, "host@example.test");
    await register(t.slug, "z@example.test", "+639171230001", { ref_code: mine.member_code });
    await root(`update public.registrations set full_name = 'Zed Reyes Cruz' where email = 'z@example.test'`);
    await register(t.slug, "a@example.test", "+639171230002", { ref_code: mine.member_code });
    await register(t.slug, "stranger@example.test");
    const v = (await home(m.claims, t.slug)).rows[0].v;
    expect(v.invitees.map((i: any) => i.first_name)).toEqual(["Maria", "Zed"]);
    expect(Object.keys(v.invitees[0]).sort()).toEqual(["first_name", "joined_at"]);
    const text = JSON.stringify(v.invitees);
    for (const secret of ["a@example.test", "z@example.test", "+63917123", "Davao", "Santos", "Cruz", "stranger"]) expect(text).not.toContain(secret);
  });

  test("the match is the confirmed email on that tenant: unconfirmed, other tenant, other person, anon and unknown site get nothing", async () => {
    const a = await mkTenant();
    const b = await mkTenant();
    const m = await member(a.slug, "x@example.test");
    expect((await home(m.claims, b.slug)).code).toBe("42501"); // registered on A, not on B
    expect((await home(m.claims, "no-such-site")).code).toBe("42501");
    expect((await home(m.claims, b.slug)).message).toBe((await home(m.claims, "no-such-site")).message); // same answer
    expect((await home(null, a.slug)).code).toBe("42501");
    expect((await rpc(null, "member_home", [a.slug], "anon")).code).toBe("42501");
    const outsider = await mkUser();
    expect((await home({ sub: outsider }, a.slug)).code).toBe("42501");
    const unconfirmed = await member(a.slug, "u@example.test", {}, false);
    expect((await home(unconfirmed.claims, a.slug)).code).toBe("42501");
    await root(`update public.tenants set status = 'suspended' where id = $1`, [a.id]);
    expect((await home(m.claims, a.slug)).code).toBe("42501");
  });

  test("one email on two tenants: each address shows only its own record", async () => {
    const a = await mkTenant();
    const b = await mkTenant();
    const m = await member(a.slug, "both@example.test");
    await register(b.slug, "both@example.test", undefined, { city: "Cebu City" });
    await root(`update public.registrations set city = 'Cebu City' where tenant_id = $1 and email = 'both@example.test'`, [b.id]);
    const onA = (await home(m.claims, a.slug)).rows[0].v.me;
    const onB = (await home(m.claims, b.slug)).rows[0].v.me;
    expect(onA.city).toBe("Davao City");
    expect(onB.city).toBe("Cebu City");
  });

  test("a member reads no table and runs no admin function", async () => {
    const t = await mkTenant();
    const m = await member(t.slug, "plain@example.test");
    await register(t.slug, "other@example.test");
    expect((await run("authenticated", m.claims, `select id from public.registrations`)).rows).toEqual([]);
    expect((await run("authenticated", m.claims, `select tenant_id from public.site_settings`)).rows).toEqual([]);
    expect((await rpc(m.claims, "list_registrations")).code).toBe("42501");
    expect((await rpc(m.claims, "export_registrations")).code).toBe("42501");
    expect((await rpc(m.claims, "save_site", [null, { member_note: "x" }])).code).toBe("42501");
  });

  test("the tenant's note is private: it reaches members, not get_site, and the editor can set it", async () => {
    const t = await mkTenant();
    const m = await member(t.slug, "n@example.test");
    expect((await rpc(t.claims, "save_site", [null, { member_note_title: " Open house ", member_note: "Saturday, 9 am." }])).code).toBeUndefined();
    expect((await home(m.claims, t.slug)).rows[0].v.note).toEqual({ title: "Open house", text: "Saturday, 9 am." });
    const site = (await rpc(null, "get_site", [t.slug], "anon")).rows[0].v;
    expect(JSON.stringify(site)).not.toContain("Open house");
    expect(JSON.stringify(site)).not.toContain("member_note");
    expect((await rpc(t.claims, "get_admin_site")).rows[0].v.settings.member_note).toBe("Saturday, 9 am.");
    expect((await rpc(t.claims, "save_site", [null, { member_note: "x".repeat(201) }])).code).toBe("23514");
    expect((await rpc(t.claims, "save_site", [null, { member_note_title: "x".repeat(61) }])).code).toBe("23514");
    expect((await rpc(t.claims, "save_site", [null, {}])).code).toBeUndefined();
    expect((await home(m.claims, t.slug)).rows[0].v.note).toBeNull(); // a whole-form save clears what it leaves out
  });

  test("editing: own record only, the email cannot change, the tenant's rules apply, and it is logged without personal data", async () => {
    const t = await mkTenant();
    const m = await member(t.slug, "edit@example.test");
    await register(t.slug, "keep@example.test");
    const edit = (body: Record<string, unknown> | null) => rpc(m.claims, "update_my_details", [t.slug, body]);
    expect((await edit({ full_name: "Maria Clara Santos", mobile: "+639175550000", city: "Cebu City", name_prefix: "Dra.", email: "hacker@example.test" })).code).toBeUndefined();
    const [row] = await root(`select full_name, email, mobile, city, name_prefix from public.registrations where tenant_id = $1 and email = 'edit@example.test'`, [t.id]);
    expect(row).toEqual({ full_name: "Maria Clara Santos", email: "edit@example.test", mobile: "+639175550000", city: "Cebu City", name_prefix: "Dra." });
    expect((await root(`select city from public.registrations where email = 'keep@example.test'`))[0].city).toBe("Davao City");
    expect((await edit({ full_name: "M", mobile: "+639175550000", city: "Cebu" })).code).toBe("23514");
    expect((await edit({ full_name: "Maria", mobile: "0917", city: "Cebu" })).code).toBe("23514");
    expect((await edit({ full_name: "Maria", mobile: "+639175550000", city: "Cebu", name_prefix: "King" })).code).toBe("23514");
    expect((await edit(null)).message).toContain("missing");

    await rpc(t.claims, "save_site", [null, { reg_categories: ["Cardiology"], reg_show_address: true }]);
    expect((await edit({ full_name: "Maria", mobile: "+639175550000", city: "Cebu", category: "Plumbing", address: "1 Road" })).message).toContain("listed");
    expect((await edit({ full_name: "Maria", mobile: "+639175550000", city: "Cebu", category: "Cardiology" })).message).toContain("address");
    expect((await edit({ full_name: "Maria", mobile: "+639175550000", city: "Cebu", category: "Cardiology", address: " 1 Road ", source: "ignored" })).code).toBeUndefined();
    expect(await root(`select category, address, source from public.registrations where email = 'edit@example.test'`)).toEqual([{ category: "Cardiology", address: "1 Road", source: null }]);

    const logs = await root(`select actor_kind, action, detail from public.audit_log where tenant_id = $1 and action = 'member_edited'`, [t.id]);
    expect(logs.length).toBeGreaterThan(0);
    expect(logs.every((l) => l.actor_kind === "member" && JSON.stringify(l.detail) === "{}")).toBe(true);
    expect((await rpc({ sub: await mkUser() }, "update_my_details", [t.slug, { full_name: "Maria", mobile: "+639175550000", city: "Cebu" }])).code).toBe("42501");
  });

  test("erasing: the record goes, the people they invited stay, a log row has no personal data, and the account is flagged unused", async () => {
    const t = await mkTenant();
    const m = await member(t.slug, "bye@example.test");
    const mine = await codeOf(t.id, "bye@example.test");
    await register(t.slug, "kept@example.test", undefined, { ref_code: mine.member_code });
    await register(t.slug, "other@example.test");
    const res = await rpc(m.claims, "delete_my_registration", [t.slug]);
    expect(res.rows[0].v).toEqual({ remove_account: true });
    expect(await root(`select email, referred_by from public.registrations where tenant_id = $1 order by email`, [t.id])).toEqual([
      { email: "kept@example.test", referred_by: null }, { email: "other@example.test", referred_by: null }]);
    const [log] = await root(`select actor_kind, detail from public.audit_log where tenant_id = $1 and action = 'member_deleted'`, [t.id]);
    expect(log).toEqual({ actor_kind: "member", detail: {} });
    expect((await home(m.claims, t.slug)).code).toBe("42501");
    expect((await rpc(m.claims, "delete_my_registration", [t.slug])).code).toBe("42501"); // nothing left to erase
  });

  test("erasing keeps the account when it is still in use: another registration, or a site admin", async () => {
    const a = await mkTenant();
    const b = await mkTenant();
    const two = await member(a.slug, "two@example.test");
    await register(b.slug, "two@example.test");
    expect((await rpc(two.claims, "delete_my_registration", [a.slug])).rows[0].v).toEqual({ remove_account: false });

    // The site's own admin registered on their own site (as admins do to try it): same account, two roles.
    const [{ email }] = await root(`select email from auth.users where id = $1`, [a.user]);
    await register(a.slug, email);
    expect((await rpc(a.claims, "delete_my_registration", [a.slug])).rows[0].v).toEqual({ remove_account: false });
    expect(await root(`select 1 from public.tenant_admins where user_id = $1`, [a.user])).toHaveLength(1);
  });

  test("a site admin who is also a member gets both: the admin view is unchanged", async () => {
    const t = await mkTenant();
    const [{ email }] = await root(`select email from auth.users where id = $1`, [t.user]);
    await register(t.slug, email);
    expect((await home(t.claims, t.slug)).rows[0].v.me.email).toBe(email);
    expect((await rpc(t.claims, "list_registrations")).rows[0].v.total).toBe(1);
  });

  test("the new functions are for signed-in callers only, and the helpers stay internal", async () => {
    const rows = await root(`
      select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as authed
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'app') and p.proname in ('member_home', 'update_my_details', 'delete_my_registration', 'my_registration', 'week_of') order by 1`);
    expect(rows).toEqual([
      { proname: "delete_my_registration", anon: false, authed: true },
      { proname: "member_home", anon: false, authed: true },
      { proname: "my_registration", anon: false, authed: false },
      { proname: "update_my_details", anon: false, authed: true },
      { proname: "week_of", anon: false, authed: false },
    ]);
  });

  test("weeks run Monday to Sunday in company time (UTC+8)", async () => {
    // Sunday 2026-11-29 17:00 UTC is Monday 2026-11-30 01:00 in UTC+8: the next week.
    const week = async (iso: string) => String((await root(`select app.week_of('${iso}'::timestamptz)::text as w`))[0].w);
    expect(await week("2026-11-29T17:00:00Z")).toBe("2026-11-30");
    expect(await week("2026-11-29T15:59:00Z")).toBe("2026-11-23");
  });
});

describe("team: one owner, and staff admins who see only the people they invited", () => {
  type T = Awaited<ReturnType<typeof mkTenant>>;
  /** A registrant with a confirmed sign-in account, the way the emailed link or Google leaves one. */
  async function person(t: T, email = `${uniq("s")}@example.test`, extra: Record<string, unknown> = {}, confirmed = true) {
    await register(t.slug, email, undefined, extra);
    const [u] = await root(`insert into auth.users (email, email_confirmed_at) values ($1, $2) returning id`, [email, confirmed ? new Date().toISOString() : null]);
    return { email, user: u.id as string, claims: { sub: u.id } as Claims, ...(await codeOf(t.id, email)) };
  }
  /** A site with a staff admin who invited two people; one of those invited a third; one person came on their own. */
  async function team() {
    const t = await mkTenant();
    const staff = await person(t);
    const tag = uniq("i");
    await register(t.slug, `${tag}-one@example.test`, undefined, { ref_code: String(staff.member_code) });
    await register(t.slug, `${tag}-two@example.test`, undefined, { ref_code: String(staff.member_code) });
    const one = await codeOf(t.id, `${tag}-one@example.test`);
    await register(t.slug, `${tag}-deep@example.test`, undefined, { ref_code: String(one.member_code) });
    await register(t.slug, `${tag}-alone@example.test`);
    const added = await rpc(t.claims, "add_team_admin", [staff.email]);
    if (added.code) throw new Error(`add_team_admin failed: ${added.message}`);
    return { t, staff, mine: [`${tag}-one@example.test`, `${tag}-two@example.test`], one };
  }
  const emails = (v: any) => (v.rows ?? v).map((r: any) => r.email).sort();

  test("the owner adds a registrant by email: both roles show in whoami and the team list, and the log has no personal data", async () => {
    const { t, staff } = await team();
    expect((await rpc(t.claims, "whoami")).rows[0].v.tenant).toMatchObject({ slug: t.slug, role: "owner" });
    expect((await rpc(staff.claims, "whoami")).rows[0].v.tenant).toMatchObject({ slug: t.slug, role: "admin" });
    const list = (await rpc(t.claims, "list_team")).rows[0].v;
    expect(list.map((r: any) => [r.role, r.email, r.invited])).toEqual([["owner", expect.stringContaining("@"), 0], ["admin", staff.email, 2]]);
    expect(list[1]).toMatchObject({ user_id: staff.user, full_name: "Maria Santos", member_code: staff.member_code });
    const log = await root(`select target_id, detail from public.audit_log where tenant_id = $1 and action = 'admin_added'`, [t.id]);
    expect(log).toEqual([{ target_id: staff.user, detail: {} }]);
  });

  test("a staff admin lists and exports only the people who joined with their own code, with full details", async () => {
    const { t, staff, mine, one } = await team();
    const v = (await rpc(staff.claims, "list_registrations")).rows[0].v;
    expect(v.total).toBe(2);
    expect(emails(v)).toEqual(mine);
    expect(v.rows[0]).toMatchObject({ mobile: "+639171234567", city: "Davao City", referred_by_code: staff.member_code });
    expect(emails((await rpc(staff.claims, "list_registrations", [null, "one@"])).rows[0].v)).toEqual([mine[0]]);
    expect((await rpc(staff.claims, "list_registrations", [null, "alone@"])).rows[0].v.total).toBe(0);
    // Asking for another person's invitees, or naming the tenant, opens nothing more.
    expect((await rpc(staff.claims, "list_registrations", [null, null, 1, one.member_code])).rows[0].v.total).toBe(0);
    expect((await rpc(staff.claims, "list_registrations", [t.id])).code).toBe("42501");
    expect(emails((await rpc(staff.claims, "export_registrations")).rows[0].v)).toEqual(mine);
    expect(await root(`select detail from public.audit_log where tenant_id = $1 and action = 'registrations_exported'`, [t.id])).toEqual([{ detail: { rows: 2 } }]);
    // The owner still sees everyone: the owner's own record is not there, so 5 people.
    expect((await rpc(t.claims, "list_registrations")).rows[0].v.total).toBe(5);
  });

  test("direct reads follow the same rule: a staff admin reads their invitees and their own admin row, nothing else", async () => {
    const { staff, mine } = await team();
    const sel = async (sql: string) => (await run("authenticated", staff.claims, sql)).rows;
    expect(emails(await sel(`select email from public.registrations`))).toEqual(mine);
    expect((await sel(`select user_id from public.tenant_admins`)).map((r) => r.user_id)).toEqual([staff.user]);
    for (const table of ["tenants", "site_settings", "audit_log", "support_access"]) expect(await sel(`select * from public.${table}`)).toEqual([]);
  });

  test("the owner reads the whole team row set; another site's owner reads none of it", async () => {
    const { t, staff } = await team();
    const other = await mkTenant();
    expect((await run("authenticated", t.claims, `select user_id from public.tenant_admins`)).rows.map((r) => r.user_id).sort()).toEqual([t.user, staff.user].sort());
    expect((await run("authenticated", other.claims, `select user_id from public.tenant_admins`)).rows.map((r) => r.user_id)).toEqual([other.user]);
    expect((await rpc(other.claims, "list_team")).rows[0].v).toHaveLength(1);
  });

  test("a staff admin can change nothing and manage nobody", async () => {
    const { t, staff, one } = await team();
    for (const [fn, args] of [
      ["save_site", [null, { brand_color: "#000000" }]], ["update_tenant_name", [null, "Taken Over"]], ["get_admin_site", []],
      ["delete_registration", [one.id]], ["list_my_audit", []], ["list_team", []],
      ["add_team_admin", [staff.email]], ["remove_team_admin", [t.user]], ["remove_team_admin", [staff.user]],
    ] as const) {
      expect((await rpc(staff.claims, fn, [...args])).code).toBe("42501");
    }
    expect((await run("authenticated", staff.claims, `insert into storage.objects (bucket_id, name) values ('brand', $1)`, [`${t.id}/${crypto.randomUUID()}.png`])).code).toBe("42501");
    expect((await root(`select count(*)::int as n from public.registrations where id = $1`, [one.id]))[0].n).toBe(1);
  });

  test("adding is refused for a stranger's email, a person with no confirmed account, and an account that is already an admin", async () => {
    const t = await mkTenant();
    const other = await mkTenant();
    expect((await rpc(t.claims, "add_team_admin", ["nobody@example.test"])).code).toBe("P0001");
    const noAccount = `${uniq("n")}@example.test`;
    await register(t.slug, noAccount);
    expect((await rpc(t.claims, "add_team_admin", [noAccount])).code).toBe("GS409");
    const half = await person(t, undefined, {}, false);
    expect((await rpc(t.claims, "add_team_admin", [half.email])).code).toBe("GS409");

    // A person registered on the other site only: this owner cannot reach them, and that owner cannot add them here.
    const theirs = await person(other);
    expect((await rpc(t.claims, "add_team_admin", [theirs.email])).code).toBe("P0001");
    expect(await root(`select 1 from public.tenant_admins where user_id = $1`, [theirs.user])).toEqual([]);

    // One site per account: another site's owner, or this site's own owner or staff, cannot be added again.
    const [{ email: otherOwner }] = await root(`select email from auth.users where id = $1`, [other.user]);
    await register(t.slug, otherOwner);
    const taken = await rpc(t.claims, "add_team_admin", [otherOwner]);
    expect([taken.code, taken.message]).toEqual(["P0001", "That account is already a site admin, so it cannot be added."]);
    const staff = await person(t);
    expect((await rpc(t.claims, "add_team_admin", [` ${staff.email.toUpperCase()} `])).code).toBeUndefined(); // typed loosely
    expect((await rpc(t.claims, "add_team_admin", [staff.email])).message).toBe(taken.message);
    expect((await rpc({ sub: await mkUser() }, "add_team_admin", [staff.email])).code).toBe("42501");
    expect((await rpc(null, "add_team_admin", [staff.email])).code).toBe("42501");
  });

  test("removing: only the site's own owner, only staff; the person loses the view at once and it is logged", async () => {
    const { t, staff } = await team();
    const other = await mkTenant();
    expect((await rpc(other.claims, "remove_team_admin", [staff.user])).code).toBe("GS404");
    expect((await rpc(t.claims, "remove_team_admin", [t.user])).code).toBe("GS404"); // the owner cannot remove themself
    expect((await rpc(staff.claims, "list_registrations")).rows[0].v.total).toBe(2);
    expect((await rpc(t.claims, "remove_team_admin", [staff.user])).code).toBeUndefined();
    expect((await rpc(staff.claims, "list_registrations")).code).toBe("42501");
    expect((await run("authenticated", staff.claims, `select email from public.registrations`)).rows).toEqual([]);
    expect((await rpc(staff.claims, "whoami")).rows[0].v.tenant).toBeNull();
    expect(await root(`select target_id from public.audit_log where tenant_id = $1 and action = 'admin_removed'`, [t.id])).toEqual([{ target_id: staff.user }]);
    expect((await rpc(staff.claims, "member_home", [t.slug])).code).toBeUndefined(); // still a member
  });

  test("deleting a staff admin's registration ends their admin role; a suspended site locks them out", async () => {
    const { t, staff } = await team();
    const p = await mkPlatform();
    await rpc(p.aal2, "platform_set_status", [t.id, "suspended"]);
    expect((await rpc(staff.claims, "list_registrations")).message).toBe("site_suspended");
    expect((await run("authenticated", staff.claims, `select email from public.registrations`)).rows).toEqual([]);
    await rpc(p.aal2, "platform_set_status", [t.id, "active"]);
    expect((await rpc(staff.claims, "delete_my_registration", [t.slug])).rows[0].v).toEqual({ remove_account: true });
    expect(await root(`select 1 from public.tenant_admins where user_id = $1`, [staff.user])).toEqual([]);
  });

  test("the platform still sees each site once, with its owner", async () => {
    const { t } = await team();
    const p = await mkPlatform();
    const [{ email: owner }] = await root(`select email from auth.users where id = $1`, [t.user]);
    const v = (await rpc(p.aal2, "platform_list_tenants", [t.slug])).rows[0].v;
    expect([v.total, v.rows.length, v.rows[0].admin_email]).toEqual([1, 1, owner]);
    expect((await rpc(p.aal2, "platform_get_tenant", [t.id])).rows[0].v.admin_email).toBe(owner);
  });

  test("the table itself keeps one owner per site and ties every staff admin to a registration", async () => {
    const { t } = await team();
    const u = await mkUser();
    const ins = (sql: string) => db.query(sql, [u, t.id]).then(() => "ok", (e) => (e as { code: string }).code);
    expect(await ins(`insert into public.tenant_admins (user_id, tenant_id, full_name) values ($1, $2, 'Second Owner')`)).toBe("23505");
    expect(await ins(`insert into public.tenant_admins (user_id, tenant_id, full_name, role) values ($1, $2, 'No Scope', 'admin')`)).toBe("23514");
    expect(await ins(`insert into public.tenant_admins (user_id, tenant_id, full_name, role) values ($1, $2, 'Boss Two', 'boss')`)).toBe("23514");
  });

  test("the team functions are for signed-in callers only", async () => {
    const rows = await root(`
      select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as authed
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'app') and p.proname in ('list_team', 'add_team_admin', 'remove_team_admin', 'my_scope') order by 1`);
    expect(rows).toEqual([
      { proname: "add_team_admin", anon: false, authed: true },
      { proname: "list_team", anon: false, authed: true },
      { proname: "my_scope", anon: false, authed: true }, // a policy calls it, like app.my_tenant()
      { proname: "remove_team_admin", anon: false, authed: true },
    ]);
  });
});
