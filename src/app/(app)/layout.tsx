import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { Separator } from "@/components/ui/separator";
import { AppSidebar } from "@/components/shell/app-sidebar";
import { getCompanyUiSettings } from "@/server/company-settings";
import { getBranding, logoUrl } from "@/server/branding";
import { brandCssVars, brandStyleText } from "@/lib/brand";
import { Breadcrumbs } from "@/components/shell/breadcrumbs";
import { StatusBadge } from "@/components/app/status-badge";
import { CompanySwitcher } from "@/components/shell/company-switcher";
import { GlobalSearch } from "@/components/shell/global-search";
import { NotificationsPopover } from "@/components/shell/notifications-popover";
import { UserMenu } from "@/components/shell/user-menu";
import { RemindersWatcher } from "@/components/shell/reminders-watcher";
import { PresenceBeat } from "@/components/shell/presence-beat";
import { LanguageToggle } from "@/components/shell/language-toggle";
import { ADMIN_AREAS } from "@/lib/permissions";
import { inboxNumberEntries } from "@/lib/inbox-numbers.ts";
import { canAdminAny, dashboardAccess, getViewer, isAnyAdmin, isAnyManager, rolePagesHidden } from "@/server/auth/viewer";
import { createClient } from "@/server/supabase/server";
import { softwareCompanyIds } from "@/server/software";

// Browser tab: "<company name> CRM" (the company the user is working in), and "<page> · <company name> CRM" on the other pages.
export async function generateMetadata(): Promise<Metadata> {
  const viewer = await getViewer();
  const name = viewer.activeCompany?.name ?? viewer.companies[0]?.name;
  if (!name) return {};
  const app = `${name} CRM`;
  return { title: { default: app, template: `%s · ${app}` } };
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const viewer = await getViewer();
  const supabase = await createClient();
  const cookieStore = await cookies();

  // Everything below runs with the user's session; RLS limits each count.
  // One round trip for everything the shell needs (lists, counters, menu settings, colours).
  const [notifications, unreadNotifications, unreadInbox, waNumbers, uiSettings, brand, dashboard, softwareIds] = await Promise.all([
    supabase.from("notifications")
      .select("id, title, body, entity_type, entity_id, read_at, created_at")
      .eq("user_id", viewer.id).order("created_at", { ascending: false }).limit(20),
    supabase.from("notifications").select("id", { count: "exact", head: true })
      .eq("user_id", viewer.id).is("read_at", null),
    // one row per unread conversation (the exact total comes with it); the per-number figures count these rows
    supabase.from("conversations").select("whatsapp_account_id", { count: "exact" })
      .in("company_id", viewer.scopeCompanyIds).gt("unread_count", 0).eq("is_simulated", false).limit(1000),
    // the numbers this person may see (RLS), of the companies being shown
    supabase.from("whatsapp_accounts").select("id, display_name, phone_e164")
      .in("default_company_id", viewer.scopeCompanyIds).neq("status", "disabled").order("created_at"),
    getCompanyUiSettings(supabase, viewer.activeCompany),
    getBranding(supabase, viewer.activeCompany?.id),
    dashboardAccess(viewer),
    softwareCompanyIds(viewer),
  ]);
  const timeZone = viewer.activeCompany?.timezone ?? viewer.companies[0]?.timezone ?? "UTC";
  return (
    <SidebarProvider defaultOpen={cookieStore.get("sidebar_state")?.value !== "false"}>
      <RemindersWatcher />
      {viewer.activeCompany && <PresenceBeat companyId={viewer.activeCompany.id} />}
      {brand.custom && <style dangerouslySetInnerHTML={{ __html: brandStyleText(brandCssVars(brand.colors)) }} />}
      <AppSidebar
        access={{ anyAdmin: isAnyAdmin(viewer), anyManager: isAnyManager(viewer), superAdmin: viewer.isSuperAdmin, adminAreas: ADMIN_AREAS.filter((a) => canAdminAny(viewer, a)), software: softwareIds.length > 0 }}
        unreadInbox={unreadInbox.count ?? 0}
        inboxNumbers={inboxNumberEntries(waNumbers.data ?? [], unreadInbox.data ?? [])}
        hiddenHrefs={[...uiSettings.hiddenNav, ...rolePagesHidden(viewer), ...(dashboard === "none" ? ["/"] : [])]}
        brandLogo={viewer.activeCompany && brand.hasLogo ? { src: logoUrl(viewer.activeCompany.id, brand.version), plate: brand.logoPlate } : brand.logoPlate ? { src: "/mgh-logo.png", plate: true } : null}
      />
      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-20 flex h-14 min-w-0 shrink-0 items-center gap-1.5 border-b bg-background/95 px-2 backdrop-blur sm:gap-2 sm:px-3">
          <SidebarTrigger label={viewer.t.common.toggleSidebar} />
          <Separator orientation="vertical" className="h-5" />
          <CompanySwitcher
            companies={viewer.companies.map((c) => ({ id: c.id, name: c.name, isSandbox: c.isSandbox }))}
            activeId={viewer.activeCompany?.id ?? null}
            canSelectAll={viewer.isSuperAdmin}
          />
          <div className="mx-2 hidden flex-1 justify-center md:flex">
            <Suspense>
              <GlobalSearch />
            </Suspense>
          </div>
          <div className="ms-auto flex shrink-0 items-center gap-1 sm:gap-2">
            <LanguageToggle current={viewer.locale} signedIn />
            <NotificationsPopover items={notifications.data ?? []} unread={unreadNotifications.count ?? 0} timeZone={timeZone} />
            <UserMenu name={viewer.fullName} email={viewer.email} />
          </div>
        </header>
        {viewer.activeCompany?.isSandbox && (
          <div role="status" className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
            <StatusBadge tone="warning" className="me-2">{viewer.t.common.sandbox}</StatusBadge>
            {viewer.t.shell.sandboxBanner}
          </div>
        )}
        <div className="border-b px-4 py-2">
          <Breadcrumbs />
        </div>
        <main className="flex min-w-0 flex-1 flex-col gap-4 p-4 md:p-6">
          {viewer.companies.length === 0 ? <NoCompany text={viewer.t.shell.noCompany} /> : children}
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}

function NoCompany({ text }: { text: string }) {
  return <p className="rounded-lg border border-dashed p-8 text-center text-muted-foreground">{text}</p>;
}
