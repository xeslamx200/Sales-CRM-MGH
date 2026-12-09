import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/server/supabase/server";
import { DEFAULT_LOCALE, LOCALE_COOKIE, getDictionary, isLocale, type Dictionary, type Locale } from "@/i18n";
import type { Enums } from "@/types/database";
import { parseDenied, parseGrants, type AdminArea, type CustomRole, type PermissionKey } from "@/lib/permissions";

export const COMPANY_COOKIE = "crm_company";
export const ALL_COMPANIES = "all";

export type Role = Enums<"app_role">;

export type ViewerCompany = {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  currency: string;
  /** Test-only company (Kapso Sandbox): excluded from every report, KPI and the "all companies" scope. */
  isSandbox: boolean;
  /** null for a super admin without a membership in this company. */
  role: Role | null;
  /** The custom role of the person in this company (it can only take pages and actions away from the base role). */
  customRole: CustomRole | null;
  /** Pages hidden and actions switched off for this person in this company: their built-in role's restrictions plus their custom role's. */
  restrict: { hiddenNav: string[]; denied: PermissionKey[]; grants: AdminArea[] };
};

export type Viewer = {
  id: string;
  email: string;
  fullName: string;
  locale: Locale;
  isSuperAdmin: boolean;
  companies: ViewerCompany[];
  /** Selected company, or null when a super admin selected "all companies". */
  activeCompany: ViewerCompany | null;
  /** Company ids in scope for lists and reports. */
  scopeCompanyIds: string[];
  t: Dictionary;
};

/**
 * The signed-in user, loaded once per request with their own session (RLS
 * applies). Redirects to /login when there is no valid session or the
 * account is deactivated.
 *
 * Speed: the session is verified locally (getClaims checks the token's
 * signature with the project's published key and its expiry, no request to
 * the Auth server), and the profile, companies and memberships are read in
 * ONE round trip. Deactivation still takes effect on the very next request,
 * because is_active is read from the database every time.
 */
export const getViewer = cache(async (): Promise<Viewer> => {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const userId = auth?.claims?.sub;
  if (!userId) redirect("/login");
  const claimEmail = typeof auth?.claims?.email === "string" ? auth.claims.email : "";

  // Companies the user can access. RLS returns all active companies for a
  // super admin and only member companies for everyone else.
  const [{ data: profile }, { data: companies }, { data: memberships }, { data: builtin }] = await Promise.all([
    supabase.from("profiles").select("id, full_name, email, locale, is_super_admin, is_active").eq("id", userId).maybeSingle(),
    supabase.from("companies").select("id, name, slug, timezone, currency, is_sandbox").eq("is_active", true).order("name"),
    supabase.from("company_memberships").select("company_id, role, custom_role:company_roles(id, name, hidden_nav, permissions)").eq("user_id", userId).eq("is_active", true),
    supabase.from("company_builtin_roles").select("company_id, role, hidden_nav, permissions"),
  ]);
  if (!profile || !profile.is_active) {
    await supabase.auth.signOut();
    redirect("/login?error=inactive");
  }
  const roleBy = new Map((memberships ?? []).map((m) => [m.company_id, m.role]));
  const customBy = new Map((memberships ?? []).flatMap((m) => m.custom_role
    ? [[m.company_id, { id: m.custom_role.id, name: m.custom_role.name, hiddenNav: m.custom_role.hidden_nav, denied: parseDenied(m.custom_role.permissions), grants: parseGrants(m.custom_role.permissions) } satisfies CustomRole] as const] : []));
  // what the company restricted for the person's built-in role (company_builtin_roles), added to what their custom role restricts: both only take away
  const builtinBy = new Map((builtin ?? []).map((b) => [`${b.company_id}:${b.role}`, b]));
  const restrictionOf = (companyId: string, role: Role | null): { hiddenNav: string[]; denied: PermissionKey[]; grants: AdminArea[] } => {
    const b = role ? builtinBy.get(`${companyId}:${role}`) : undefined;
    const c = customBy.get(companyId);
    return {
      hiddenNav: [...new Set([...(b?.hidden_nav ?? []), ...(c?.hiddenNav ?? [])])],
      denied: [...new Set([...parseDenied(b?.permissions), ...(c?.denied ?? [])])],
      grants: role === "company_admin" ? [] : [...new Set([...parseGrants(b?.permissions), ...(c?.grants ?? [])])],
    };
  };
  const list: ViewerCompany[] = (companies ?? [])
    .filter((c) => profile.is_super_admin || roleBy.has(c.id))
    .map(({ is_sandbox, ...c }) => ({ ...c, isSandbox: is_sandbox, currency: c.currency.trim(), role: roleBy.get(c.id) ?? null, customRole: customBy.get(c.id) ?? null, restrict: restrictionOf(c.id, roleBy.get(c.id) ?? null) }));

  const cookieStore = await cookies();
  const wanted = cookieStore.get(COMPANY_COOKIE)?.value;
  let active: ViewerCompany | null;
  if (wanted === ALL_COMPANIES && profile.is_super_admin) active = null;
  // A sandbox company is only ever active when chosen explicitly; the default is a real company.
  else active = list.find((c) => c.id === wanted) ?? list.find((c) => !c.isSandbox) ?? list[0] ?? null;

  // One source for the language of the whole page: the same cookie the root layout uses for lang/dir and the client dictionary.
  // The profile's language sets that cookie at sign-in and when the user changes it, so the two agree; reading the profile here
  // gave a half-Arabic, half-English page whenever they did not (for example after a change made on another device).
  const cookieLocale = cookieStore.get(LOCALE_COOKIE)?.value;
  const locale: Locale = isLocale(cookieLocale) ? cookieLocale : DEFAULT_LOCALE;
  return {
    id: userId,
    email: claimEmail || profile.email || "",
    fullName: profile.full_name || claimEmail || "",
    locale,
    isSuperAdmin: profile.is_super_admin,
    companies: list,
    activeCompany: active,
    // "All companies" never includes a sandbox company (its data is test data).
    scopeCompanyIds: active ? [active.id] : list.filter((c) => !c.isSandbox).map((c) => c.id),
    t: getDictionary(locale),
  };
});

/** Role helpers for showing/hiding UI. The database enforces the real rules. */
export function roleIn(viewer: Viewer, companyId: string | null | undefined): Role | "super_admin" | null {
  if (viewer.isSuperAdmin) return "super_admin";
  return viewer.companies.find((c) => c.id === companyId)?.role ?? null;
}

export function isAdminOf(viewer: Viewer, companyId: string | null | undefined): boolean {
  const r = roleIn(viewer, companyId);
  return r === "super_admin" || r === "company_admin";
}

export function isManagerOf(viewer: Viewer, companyId: string | null | undefined): boolean {
  const r = roleIn(viewer, companyId);
  return r === "super_admin" || r === "company_admin" || r === "sales_manager";
}

/** Is the viewer an admin of at least one company (or super admin)? */
export function isAnyAdmin(viewer: Viewer): boolean {
  return viewer.isSuperAdmin || viewer.companies.some((c) => c.role === "company_admin");
}

/** The dashboard is for the super admin and the admin of the company being worked in (everyone else lands on the inbox). */
export function canSeeDashboard(viewer: Viewer): boolean {
  return viewer.activeCompany ? isAdminOf(viewer, viewer.activeCompany.id) : isAnyAdmin(viewer);
}

/**
 * What of the dashboard the viewer gets: all of it (admins), only the day activity (people chosen for it in daily_report_viewers, for the company
 * being worked in), or nothing. The database applies the same rule to the report itself.
 */
export const dashboardAccess = cache(async (viewer: Viewer): Promise<"all" | "day" | "none"> => {
  if (canSeeDashboard(viewer)) return "all";
  if (!viewer.activeCompany) return "none";
  const supabase = await createClient();
  const { data } = await supabase.from("daily_report_viewers").select("user_id").eq("company_id", viewer.activeCompany.id).eq("user_id", viewer.id).maybeSingle();
  return data ? "day" : "none";
});

export function isAnyManager(viewer: Viewer): boolean {
  return viewer.isSuperAdmin || viewer.companies.some((c) => c.role === "company_admin" || c.role === "sales_manager");
}

/**
 * Custom roles only ever take things away. A super admin and a company admin are never restricted; everybody else loses the pages the role hides and
 * the switches it turns off. (The database still decides which DATA the base role reaches.)
 */
export function can(viewer: Viewer, companyId: string | null | undefined, key: PermissionKey): boolean {
  if (viewer.isSuperAdmin) return true;
  const c = viewer.companies.find((x) => x.id === companyId);
  if (!c || c.role === "company_admin") return true;
  return !c.restrict.denied.includes(key);
}

/** May the viewer change this administration area in this company? Company admins always; other roles only when the company granted the area to their role. */
export function canAdmin(viewer: Viewer, companyId: string | null | undefined, area: AdminArea): boolean {
  if (isAdminOf(viewer, companyId)) return true;
  return Boolean(viewer.companies.find((c) => c.id === companyId)?.restrict.grants.includes(area));
}

/** Is the area open to the viewer in at least one company? */
export function canAdminAny(viewer: Viewer, area: AdminArea): boolean {
  return viewer.isSuperAdmin || viewer.companies.some((c) => c.role === "company_admin" || c.restrict.grants.includes(area));
}

/** Pages hidden from this person in the active company by their custom role. */
export function rolePagesHidden(viewer: Viewer): string[] {
  if (viewer.isSuperAdmin || !viewer.activeCompany || viewer.activeCompany.role === "company_admin") return [];
  return viewer.activeCompany.restrict.hiddenNav;
}

/**
 * A section the person's role hides never renders for them (the menu entry is hidden too). Whoever reaches it anyway (an old bookmark, the link they
 * were on before signing in) is sent to "/", which forwards to the first page they do have.
 */
export function guardSection(viewer: Viewer, section: string): void {
  if (rolePagesHidden(viewer).includes(section)) redirect("/");
}
