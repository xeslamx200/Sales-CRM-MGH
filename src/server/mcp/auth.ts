import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { publicEnv } from "@/env";
import type { Database } from "@/types/database";

export type McpCompany = { id: string; name: string; slug: string; timezone: string; role: string };
export type McpContext = { db: SupabaseClient<Database>; userId: string; clientId: string; companies: McpCompany[] };

/** People who manage a company reach its data through Claude; anyone else only if a company admin listed them (mcp_members, migration 1044). */
const MANAGER_ROLES = ["company_admin", "sales_manager"];

/**
 * The person behind a bearer token. The token is an OAuth access token Supabase issued after the person signed in and approved the connection
 * (so it names the app: client_id), is verified here against the project's published key, and is then used AS IS for every query: the
 * database applies the same row-level rules as in the CRM itself. Returns null for anything that is not exactly that.
 */
export async function authenticate(request: Request): Promise<McpContext | null> {
  const header = request.headers.get("authorization") ?? "";
  const token = /^Bearer\s+([A-Za-z0-9._~+/=-]+)$/.exec(header)?.[1];
  if (!token) return null;
  const env = publicEnv();
  const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const verifier = createClient<Database>(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, options);
  // a token that is not even a well-formed JWT makes the library throw: that is just "not signed in"
  const verified = await verifier.auth.getClaims(token).catch(() => null);
  const claims = verified?.data?.claims;
  if (!verified || verified.error || !claims?.sub || claims.role !== "authenticated" || typeof claims.client_id !== "string" || !claims.client_id) return null;

  const db = createClient<Database>(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    ...options, global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const userId = claims.sub;
  const allowed = await mcpCompanies(db, userId);
  if (allowed.length === 0) return null;
  return { db, userId, clientId: claims.client_id, companies: allowed };
}

/**
 * The companies a person may reach through Claude: as super admin, as company admin / sales manager without a custom role, or because a company
 * admin listed them. Read with the person's own session, so it is also what the consent page shows before they approve.
 */
export async function mcpCompanies(db: SupabaseClient<Database>, userId: string): Promise<McpCompany[]> {
  const [{ data: profile }, { data: memberships }, { data: listed }] = await Promise.all([
    db.from("profiles").select("is_active, is_super_admin").eq("id", userId).maybeSingle(),
    db.from("company_memberships").select("company_id, role, custom_role_id, is_active").eq("user_id", userId).eq("is_active", true),
    db.from("mcp_members").select("company_id").eq("user_id", userId),
  ]);
  if (!profile?.is_active) return [];
  const roleBy = new Map((memberships ?? []).filter((m) => MANAGER_ROLES.includes(m.role) && !m.custom_role_id).map((m) => [m.company_id, m.role as string]));
  const member = new Map((memberships ?? []).map((m) => [m.company_id, m.role as string]));
  for (const l of listed ?? []) if (!roleBy.has(l.company_id) && member.has(l.company_id)) roleBy.set(l.company_id, member.get(l.company_id)!);
  const { data: companies } = await db.from("companies").select("id, name, slug, timezone, is_sandbox, is_active");
  return (companies ?? [])
    .filter((c) => c.is_active && !c.is_sandbox && (profile.is_super_admin || roleBy.has(c.id)))
    .map((c) => ({ id: c.id, name: c.name, slug: c.slug, timezone: c.timezone, role: roleBy.get(c.id) ?? "super_admin" }));
}
