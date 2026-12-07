"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { AppError, runAction, type ActionResult } from "@/server/action";
import { getViewer } from "@/server/auth/viewer";
import { parseLookup } from "@/lib/kapso/lookup.ts";
import { lookupNumber, type LookupResult } from "@/server/whatsapp/number-lookup";

const schema = z.object({ phone: z.string().trim().min(1).max(40) });

/** "Look up a WhatsApp number" in the inbox: super admin (every number), or a company admin / sales manager (the numbers of the companies where they hold that role). */
export async function lookupWhatsappNumber(input: z.input<typeof schema>): Promise<ActionResult<{ searched: string; results: LookupResult[] }>> {
  return runAction(schema, input, async ({ phone }) => {
    const viewer = await getViewer();
    const adminOf = viewer.companies.filter((c) => c.role === "company_admin" || c.role === "sales_manager").map((c) => c.id);
    if (!viewer.isSuperAdmin && adminOf.length === 0) throw new AppError("auth.forbidden");
    const query = parseLookup(phone);
    if (!query) throw new AppError("lookup.invalid_phone");
    const results = await lookupNumber(query, viewer.isSuperAdmin ? null : adminOf);
    if (results.some((r) => r.added > 0)) revalidatePath("/inbox");
    return { searched: query.kind === "phone" ? `+${query.digits}` : `@${query.username}`, results };
  });
}
