"use server";
import { createClient } from "@/server/supabase/server";

/** "I am using the CRM now" for the company being worked in. The database decides who is recorded and adds up the time; a failure is silent. */
export async function touchPresence(companyId: string): Promise<void> {
  if (!/^[0-9a-f-]{36}$/i.test(companyId)) return;
  const supabase = await createClient();
  await supabase.rpc("touch_presence", { p_company_id: companyId });
}
