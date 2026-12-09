/** The main entries of the sidebar, in the order it shows them (components/shell/app-sidebar.tsx). */
const MENU = ["/", "/inbox", "/leads", "/contacts", "/bookings", "/workshops", "/performance", "/tasks", "/reports"] as const;

/** Where a person lands when they open the CRM: the first page their sidebar shows. With none of them, their own profile. */
export function firstVisiblePage(hidden: readonly string[]): string {
  return MENU.find((href) => !hidden.includes(href)) ?? "/profile";
}
