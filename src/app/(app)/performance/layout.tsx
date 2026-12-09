import { getViewer, guardSection } from "@/server/auth/viewer";

/** A custom role can hide this section: its pages then send the person to their first page (see company_roles.hidden_nav). */
export default async function SectionLayout({ children }: { children: React.ReactNode }) {
  guardSection(await getViewer(), "/performance");
  return children;
}
