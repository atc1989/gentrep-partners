// Always rendered per request.
export const dynamic = "force-dynamic";

import { INDEXABLE, siteUrl } from "@/lib/config";
import { robotsText } from "@/lib/host";

export async function GET(_: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return new Response(robotsText(INDEXABLE,["/admin", "/auth", "/my"], `${siteUrl(slug)}/sitemap.xml`), { headers: { "content-type": "text/plain" } });
}
