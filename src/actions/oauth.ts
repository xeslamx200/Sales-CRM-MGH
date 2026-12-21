"use server";
import { redirect } from "next/navigation";
import { createClient } from "@/server/supabase/server";

const ID = /^[A-Za-z0-9_-]{8,200}$/;

/** The person's answer on the "allow Claude to use the CRM?" page. Supabase builds the redirect back to Claude. */
export async function decideOAuth(formData: FormData): Promise<void> {
  const id = String(formData.get("authorization_id") ?? "");
  const decision = formData.get("decision") === "approve" ? "approve" : "deny";
  if (!ID.test(id)) redirect("/");
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims?.sub) redirect(`/login?next=${encodeURIComponent(`/oauth/consent?authorization_id=${id}`)}`);
  const { data, error } = decision === "approve" ? await supabase.auth.oauth.approveAuthorization(id) : await supabase.auth.oauth.denyAuthorization(id);
  if (error || !data?.redirect_url) redirect("/oauth/consent?error=1");
  redirect(data.redirect_url);
}
