import { requestI18n } from "@/server/i18n";
import { LanguageToggle } from "@/components/shell/language-toggle";

/** Sign-in pages: the brand on one side (navy, with a soft gold glow) and the form on the other; on phones the brand sits on top. */
export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const { t, locale } = await requestI18n();
  return (
    <main className="relative grid min-h-svh lg:grid-cols-[1.05fr_1fr]">
      <section className="relative isolate flex flex-col items-center justify-center gap-5 overflow-hidden bg-sidebar px-6 py-10 text-center text-sidebar-foreground lg:py-0">
        <div aria-hidden className="pointer-events-none absolute -top-32 start-1/2 -z-10 size-[28rem] -translate-x-1/2 rounded-full bg-brand/15 blur-3xl rtl:translate-x-1/2" />
        <div aria-hidden className="pointer-events-none absolute -bottom-40 -end-24 -z-10 size-[26rem] rounded-full bg-primary/40 blur-3xl" />
        <div aria-hidden className="absolute inset-0 -z-10 opacity-[0.07] [background-image:radial-gradient(circle,#fff_1px,transparent_1px)] [background-size:22px_22px]" />
        {/* eslint-disable-next-line @next/next/no-img-element -- static brand asset, transparent PNG */}
        <img src="/mgh-logo.png" alt="MGH Marketing Consultancy" className="h-16 w-auto object-contain lg:h-24" />
        <div className="flex flex-col items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight text-white lg:text-3xl">{t.app.name}</h1>
          <span className="h-1 w-12 rounded-full bg-brand" />
          <p className="mt-1 max-w-xs text-sm text-sidebar-foreground/80 lg:text-base">{t.app.tagline}</p>
        </div>
      </section>
      <section className="relative flex flex-col items-center justify-center gap-6 bg-background p-6 lg:p-12">
        <div className="absolute end-4 top-4"><LanguageToggle current={locale} signedIn={false} /></div>
        <div className="w-full max-w-sm [&_[data-slot=card]]:shadow-lg [&_[data-slot=card]]:ring-1 [&_[data-slot=card]]:ring-foreground/10">{children}</div>
      </section>
    </main>
  );
}
