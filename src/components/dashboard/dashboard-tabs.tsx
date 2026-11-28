import Link from "next/link";
import { cn } from "@/lib/utils";
import type { Dictionary } from "@/i18n";

/** The two views of the dashboard: what happened in one day, and the figures of a period. */
export function DashboardTabs({ active, t }: { active: "day" | "overview"; t: Dictionary }) {
  return (
    <nav className="inline-flex w-fit rounded-full bg-muted p-1 text-sm" aria-label={t.nav.dashboard}>
      {([["day", "/", t.daily.tabDay], ["overview", "/?view=overview", t.daily.tabOverview]] as const).map(([key, href, label]) => (
        <Link key={key} href={href} aria-current={active === key ? "page" : undefined}
          className={cn("rounded-full px-4 py-1.5 font-medium transition", active === key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>{label}</Link>
      ))}
    </nav>
  );
}
