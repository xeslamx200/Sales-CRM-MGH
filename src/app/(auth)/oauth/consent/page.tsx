import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { createClient } from "@/server/supabase/server";
import { requestI18n } from "@/server/i18n";
import { decideOAuth } from "@/actions/oauth";
import { str, type SP } from "@/lib/search-params";
import { mcpCompanies } from "@/server/mcp/auth";

export const dynamic = "force-dynamic";

/** Where Supabase Auth sends a person who is connecting an app (Claude) to the CRM: they see who asks and what for, and decide. */
export default async function OAuthConsentPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { locale } = await requestI18n();
  const ar = locale === "ar";
  const id = str(sp, "authorization_id", 200);
  if (!id || !/^[A-Za-z0-9_-]{8,200}$/.test(id)) {
    return <p className="text-center text-sm text-muted-foreground">{str(sp, "error") ? (ar ? "تعذّر إتمام الطلب. ابدأ الربط من Claude من جديد." : "That could not be completed. Start the connection from Claude again.") : (ar ? "رابط غير صالح." : "Invalid link.")}</p>;
  }
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims?.sub) redirect(`/login?next=${encodeURIComponent(`/oauth/consent?authorization_id=${id}`)}`);
  const { data: details, error } = await supabase.auth.oauth.getAuthorizationDetails(id);
  if (error || !details) return <p className="text-center text-sm text-muted-foreground">{ar ? "الطلب منتهي أو غير صالح. ابدأ الربط من Claude من جديد." : "This request has expired or is invalid. Start the connection from Claude again."}</p>;
  if (!("authorization_id" in details)) redirect(details.redirect_url);
  // say it now, before they approve, when the connection would reach nothing (instead of Claude failing silently afterwards)
  const reach = await mcpCompanies(supabase, auth.claims.sub);
  if (reach.length === 0) {
    return (
      <Card dir={ar ? "rtl" : "ltr"}>
        <CardHeader>
          <CardTitle>{ar ? "حسابك غير مفعّل لربط Claude" : "Your account is not enabled for Claude"}</CardTitle>
          <CardDescription>{ar ? "الربط متاح لأدمن الشركة ومديري المبيعات، أو لمن يضيفه أدمن الشركة. اطلب من الأدمن إضافتك ثم ابدأ الربط من Claude من جديد." : "The connection is for company admins and sales managers, or people a company admin adds. Ask your admin to add you, then start again from Claude."}</CardDescription>
        </CardHeader>
        <CardContent>
          <form action={decideOAuth}>
            <input type="hidden" name="authorization_id" value={id} />
            <Button type="submit" name="decision" value="deny" variant="outline" className="w-full">{ar ? "إغلاق" : "Close"}</Button>
          </form>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card dir={ar ? "rtl" : "ltr"}>
      <CardHeader>
        <CardTitle>{ar ? `السماح لـ «${details.client.name}» بالوصول إلى النظام؟` : `Allow “${details.client.name}” to use the CRM?`}</CardTitle>
        <CardDescription>
          {ar
            ? `سيستطيع قراءة بيانات ${reach.map((c) => c.name).join(" و")} التي تراها في النظام (المحادثات، المهام، الحجوزات، تقارير الموظفين)، وإنشاء مهام لك وإضافة ملاحظات داخلية وإنهاء المهام. لن يستطيع إرسال رسائل واتساب، وصلاحياته هي صلاحياتك بالضبط.`
            : `It will be able to read what you see in ${reach.map((c) => c.name).join(", ")} (conversations, tasks, bookings, staff reports), create tasks for you, add internal notes and complete tasks. It cannot send WhatsApp messages, and it has exactly your permissions.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p className="break-all text-xs text-muted-foreground">{ar ? "يعود بعدها إلى" : "Returns to"}: {details.redirect_uri}</p>
        <form action={decideOAuth} className="flex gap-2">
          <input type="hidden" name="authorization_id" value={id} />
          <Button type="submit" name="decision" value="approve" className="flex-1">{ar ? "سماح" : "Allow"}</Button>
          <Button type="submit" name="decision" value="deny" variant="outline" className="flex-1">{ar ? "رفض" : "Deny"}</Button>
        </form>
      </CardContent>
    </Card>
  );
}
