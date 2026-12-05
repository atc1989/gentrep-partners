import { Elysia, status, t } from "elysia";
import { auth } from "../auth";
import { must, serviceClient } from "../db";
import { MemberEdit, SlugParam } from "../schema";
import { cleanText, normalizeMobile, type MemberHome } from "../shared";

// A registrant's own dashboard. Every route needs a signed-in session. Who the caller is comes from the token, and
// which record is theirs is decided inside each SQL function (a CONFIRMED email that matches a registration on that
// site), never from the request. The slug only names which of the caller's own sites to open: a site where they are
// not registered answers like a site that does not exist. (docs/THREAT_MODEL.md T31)

const OK = { ok: true } as const;
const params = t.Object({ slug: SlugParam });
const text = (v: string | null | undefined) => (v ? cleanText(v) : null);

export const member = new Elysia({ prefix: "/member" })
  .use(auth)
  .get("/:slug", async ({ db, params }) => must<MemberHome>(await db.rpc("member_home", { p_slug: params.slug })), { params })

  .put(
    "/:slug",
    async ({ db, params, body }) => {
      const mobile = normalizeMobile(body.mobile);
      if (!mobile) throw status(422, { error: "Enter a Philippine mobile number, like 0917 123 4567." });
      must(
        await db.rpc("update_my_details", {
          p_slug: params.slug,
          p_member: {
            name_prefix: body.name_prefix ?? null,
            full_name: cleanText(body.full_name),
            mobile,
            city: cleanText(body.city),
            category: text(body.category),
            address: text(body.address),
            source: text(body.source),
          },
        }),
      );
      return OK;
    },
    { params, body: MemberEdit },
  )

  // Erases the person's record. When nothing else uses the sign-in account (no other site, not an admin), it goes too:
  // an erased person must not leave their email behind in the login system. Auth admin only, like the other service-role calls.
  .delete("/:slug", async ({ db, uid, params }) => {
    const done = must<{ remove_account: boolean }>(await db.rpc("delete_my_registration", { p_slug: params.slug }));
    if (done.remove_account) {
      const res = await serviceClient().auth.admin.deleteUser(uid);
      if (res.error) console.error("could not remove an unused sign-in account", res.error.status, res.error.code);
    }
    return OK;
  }, { params });
