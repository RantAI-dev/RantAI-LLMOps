"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { LogOut, PanelLeftClose, PanelLeftOpen, Search } from "lucide-react";

import { DemoWriteNotice } from "@/components/layout/demo-write-notice";
import { LEARN_NAV, navGroups, searchNav, SETTINGS_NAV, type NavItem } from "@/components/layout/nav";
import { ThemeToggle } from "@/components/theme-toggle";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/modules/auth";
import { cn } from "@/lib/utils";

export function AppShell({ children, duoEnabled = true }: { children: React.ReactNode; duoEnabled?: boolean }) {
  const { user, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const groups = useMemo(() => navGroups({ duo: duoEnabled }), [duoEnabled]);

  // On a phone-width screen start with the icon rail, so the page keeps most of the width.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot read of the viewport on mount
    if (window.matchMedia("(max-width: 767px)").matches) setIsSidebarOpen(false);
  }, []);
  const results = useMemo(() => searchNav(groups, query), [groups, query]);

  const go = (href: string) => {
    setQuery("");
    router.push(href);
  };

  const initials =
    (user?.name ?? "U").replace(/[^a-zA-Z0-9]/g, "").slice(0, 2).toUpperCase() || "U";

  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  const renderNav = (items: NavItem[]) => (
    <div className="space-y-1">
      {items.map((item) => {
        const active = isActive(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            title={item.label}
            aria-current={active ? "page" : undefined}
            className={cn(
              "group relative flex h-9 w-full items-center rounded-lg text-left text-sm leading-5 transition-all",
              isSidebarOpen ? "gap-2 px-3" : "justify-center px-0",
              active
                ? "bg-sidebar-accent font-medium text-sidebar-foreground"
                : "text-sidebar-foreground/70 hover:bg-sidebar-hover hover:text-sidebar-foreground"
            )}
          >
            {isSidebarOpen ? (
              <span
                className={cn(
                  "absolute left-0 top-1/2 w-1 -translate-y-1/2 rounded-r-sm bg-sidebar-foreground transition-all duration-150 ease-in-out",
                  active ? "h-6 opacity-100" : "h-2 opacity-0 group-hover:h-4 group-hover:opacity-100"
                )}
                aria-hidden
              />
            ) : null}
            <item.icon className="size-4 shrink-0" aria-hidden />
            {isSidebarOpen ? (
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
            ) : null}
          </Link>
        );
      })}
    </div>
  );

  return (
    <main className="flex h-dvh overflow-hidden bg-background text-sm leading-5 text-foreground">
      <div className="flex h-full min-h-0 w-full">
        <DemoWriteNotice />
        <aside
          className={cn(
            "flex h-full shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width] duration-200",
            isSidebarOpen ? "w-[214px]" : "w-[70px]"
          )}
        >
          <div className={cn("border-b border-sidebar-border py-3", isSidebarOpen ? "px-4" : "px-3")}>
            <Link
              href="/dashboard"
              title="Home"
              className={cn(
                "flex h-12 w-full items-center rounded-lg transition-colors hover:bg-sidebar-hover",
                isSidebarOpen ? "gap-2 px-1" : "justify-center"
              )}
            >
              <div className="relative grid size-8 shrink-0 place-items-center overflow-hidden rounded bg-card shadow-[0_2px_6px_rgba(0,0,0,0.12)]">
                <Image
                  src="/rantai-logo.png"
                  alt="RantAI"
                  width={32}
                  height={32}
                  className="object-contain p-0.5"
                  priority
                  unoptimized
                />
              </div>
              {isSidebarOpen ? (
                <div className="text-left">
                  <p className="text-sm leading-none font-semibold text-sidebar-foreground">RantAI</p>
                  <p className="mt-1 text-sm leading-none text-sidebar-muted">LLMOps</p>
                </div>
              ) : null}
            </Link>
          </div>

          <div className={cn("min-h-0 flex-1 space-y-4 overflow-y-auto py-3 scrollbar-thin", isSidebarOpen ? "px-2" : "px-3")}>
            {groups.map((g) => (
              <nav key={g.id} aria-label={g.label ?? "Home"}>
                {isSidebarOpen && g.label ? (
                  <p className="px-2 py-1 text-sm leading-5 font-medium text-sidebar-muted">{g.label}</p>
                ) : null}
                {renderNav(g.items)}
              </nav>
            ))}
          </div>

          <div className={cn("border-t border-sidebar-border py-2", isSidebarOpen ? "px-2" : "px-3")}>
            <nav aria-label="Course and settings">{renderNav([LEARN_NAV, SETTINGS_NAV])}</nav>
          </div>

          <div className={cn("p-2", isSidebarOpen ? "" : "px-3")}>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <button
                    type="button"
                    title="Account"
                    className={cn(
                      "flex min-h-12 w-full items-center rounded-lg transition-colors outline-none hover:bg-sidebar-hover",
                      isSidebarOpen ? "gap-2 px-2" : "justify-center"
                    )}
                  >
                    <Avatar>
                      <AvatarFallback className="bg-sidebar-accent text-sidebar-foreground">{initials}</AvatarFallback>
                    </Avatar>
                    {isSidebarOpen ? (
                      <>
                        <div className="min-w-0 flex-1 text-left">
                          <p className="truncate text-sm leading-5 font-semibold text-sidebar-foreground">{user?.name ?? "—"}</p>
                          <p className="truncate text-sm leading-5 text-sidebar-muted">{user?.email ?? ""}</p>
                        </div>
                        <LogOut className="size-4 shrink-0 text-sidebar-muted" aria-hidden />
                      </>
                    ) : null}
                  </button>
                }
              />
              <DropdownMenuContent side="top" align="start" className="w-[200px]">
                <div className="px-2 py-1.5">
                  <p className="truncate text-[13px] font-semibold text-ink">{user?.name ?? "—"}</p>
                  <p className="truncate text-xs font-normal text-ink-soft">{user?.email ?? ""}</p>
                </div>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-destructive" onClick={logout}>
                  <LogOut className="size-4" /> Log out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </aside>

        <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <header className="shrink-0 border-b border-border bg-background px-4 py-3">
            <div className="flex items-center justify-between gap-4">
              <div className="flex min-w-0 items-center gap-3">
                <button
                  type="button"
                  onClick={() => setIsSidebarOpen((previous) => !previous)}
                  className="grid size-8 place-items-center rounded-md border border-input bg-background"
                  aria-label={isSidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
                >
                  {isSidebarOpen ? <PanelLeftClose className="size-4" /> : <PanelLeftOpen className="size-4" />}
                </button>
                <div className="relative w-[260px] sm:w-[372px]">
                  <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-primary" />
                  <Input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    onBlur={() => setQuery("")}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && results[0]) go(results[0].href);
                      if (event.key === "Escape") setQuery("");
                    }}
                    placeholder="Go to a page…"
                    aria-label="Go to a page"
                    role="combobox"
                    aria-expanded={query.trim() !== ""}
                    aria-controls="nav-search-results"
                    className="pl-9"
                  />
                  {query.trim() ? (
                    <ul
                      id="nav-search-results"
                      role="listbox"
                      className="absolute top-full right-0 left-0 z-50 mt-1 overflow-hidden rounded-lg border border-border bg-popover py-1 shadow-lg"
                    >
                      {results.length ? (
                        results.map((r) => (
                          <li key={r.href} role="option" aria-selected={false}>
                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => go(r.href)}
                              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-surface-2"
                            >
                              <r.icon className="size-4 shrink-0 text-ink-soft" aria-hidden />
                              {r.label}
                            </button>
                          </li>
                        ))
                      ) : (
                        <li className="px-3 py-1.5 text-sm text-ink-soft">No page matches “{query.trim()}”.</li>
                      )}
                    </ul>
                  ) : null}
                </div>
              </div>
              <div className="flex items-center gap-1">
                <ThemeToggle />
              </div>
            </div>
          </header>

          <div data-app-scroll className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-background p-4 scrollbar-thin">
            {children}
          </div>
        </section>
      </div>
    </main>
  );
}
