import { AppNotices } from "@/components/layout/app-notices";
import { SiteFooter } from "@/components/layout/site-footer";
import { SiteHeader } from "@/components/layout/site-header";
import { TabBar } from "@/components/layout/tab-bar";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SiteHeader />
      <main id="main" className="mx-auto w-full max-w-[76rem] px-5 pt-8 sm:px-8 sm:pt-12">
        <AppNotices />
        <div className="animate-enter">{children}</div>
      </main>
      <SiteFooter />
      <TabBar />
    </>
  );
}
