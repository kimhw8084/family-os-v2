"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { navGroups, navItemForPath, pathTitle } from "./navigation";
import { MoreIcon, NavigationIcon } from "./navigation-icon";

function SearchForm() {
  const [value, setValue] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = value.trim();
    if (query) window.location.assign(`/search?q=${encodeURIComponent(query)}`);
  }
  return (
    <form className="search-form" role="search" onSubmit={submit}>
      <span className="search-icon" aria-hidden="true">⌕</span>
      <label className="sr-only" htmlFor="global-search">Search Family OS</label>
      <input
        id="global-search"
        className="search-input"
        type="search"
        placeholder="Search household"
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
    </form>
  );
}

function ThemeButton() {
  const [theme, setTheme] = useState<"light" | "dark">("light");
  useEffect(() => {
    const saved = window.localStorage.getItem("family-os-theme");
    if (saved === "dark" || saved === "light") {
      setTheme(saved);
      document.documentElement.dataset.theme = saved;
    }
  }, []);
  function toggle() {
    const next = theme === "light" ? "dark" : "light";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    window.localStorage.setItem("family-os-theme", next);
  }
  return <button className="button" type="button" aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`} onClick={toggle}>{theme === "light" ? "Dark" : "Light"}</button>;
}

function SignOutButton() {
  const [pending, setPending] = useState(false);
  async function signOut() {
    setPending(true);
    try {
      await fetch("/api/auth/sign-out", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
    } finally {
      window.location.assign("/login");
    }
  }
  return <button className="button sign-out-button" type="button" onClick={signOut} disabled={pending}>{pending ? "Signing out…" : "Sign out"}</button>;
}

function NavigationLinks({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const active = navItemForPath(pathname || "/");
  return <>
    {navGroups.map((group) => (
      <section className="nav-section" key={group.label}>
        <h2 className="nav-label">{group.label}</h2>
        {group.items.map((item) => {
          const selected = active?.href === item.href;
          return (
            <Link className="nav-link" href={item.href} key={item.href} aria-current={selected ? "page" : undefined} onClick={onNavigate}>
              <NavigationIcon href={item.href} />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </section>
    ))}
  </>;
}

export function AppShell({ children, householdName, memberName }: Readonly<{ children: ReactNode; householdName: string; memberName: string }>) {
  const pathname = usePathname() || "/";
  const [menuOpen, setMenuOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const moreButtonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLElement | null>(null);
  const restoreFocusRef = useRef(false);
  const pendingNavigationRef = useRef(false);
  const previousPathRef = useRef(pathname);
  const returnModeOpen = /^\/returns\/trips\/[^/]+\/mode$/.test(pathname);
  const active = navItemForPath(pathname);
  const mobileItems = [
    { label: "Home", href: "/", mark: "⌂" },
    { label: "Cards", href: "/wallet", mark: "▰" },
    { label: "Orders", href: "/orders", mark: "□" },
    { label: "Actions", href: "/actions", mark: "✓" },
  ];

  useEffect(() => { setHydrated(true); }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const menu = menuRef.current;
    const mainColumn = document.querySelector<HTMLElement>(".main-column");
    const mobileNav = document.querySelector<HTMLElement>(".mobile-nav");
    if (mainColumn) mainColumn.inert = true;
    if (mobileNav) mobileNav.inert = true;
    menu?.querySelector<HTMLElement>("a[href], button:not([disabled])")?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        restoreFocusRef.current = true;
        setMenuOpen(false);
        return;
      }
      if (event.key !== "Tab" || !menu) return;
      const focusable = Array.from(menu.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
        .filter((element) => !element.hasAttribute("hidden"));
      if (focusable.length === 0) {
        event.preventDefault();
        menu.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || !menu.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !menu.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (mainColumn) mainColumn.inert = false;
      if (mobileNav) mobileNav.inert = false;
      if (restoreFocusRef.current) {
        moreButtonRef.current?.focus();
        restoreFocusRef.current = false;
      }
    };
  }, [menuOpen]);

  useEffect(() => {
    if (previousPathRef.current !== pathname && pendingNavigationRef.current) {
      const heading = document.querySelector<HTMLElement>("#main-content h1");
      if (heading) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      }
      pendingNavigationRef.current = false;
    }
    previousPathRef.current = pathname;
  }, [pathname]);

  return (
    <div className={`app-frame${returnModeOpen ? " app-frame-return-mode" : ""}`}>
      {!returnModeOpen && <aside className="sidebar" aria-label="Main navigation">
        <Link className="brand" href="/">Family OS <small>v2</small></Link>
        <NavigationLinks />
      </aside>}
      <div className="main-column">
        {!returnModeOpen && <header className="topbar">
          <div className="crumb"><span>Family OS</span><span aria-hidden="true">/</span><strong>{pathname === "/" ? "Overview" : pathTitle(pathname)}</strong></div>
          <div className="topbar-tools">
            <SearchForm />
            <span className="member-chip" role="group" aria-label={`Signed in as ${memberName} · ${householdName}`}><span className="member-dot" aria-hidden="true" /> <span>{householdName}</span></span>
            <ThemeButton />
            <SignOutButton />
          </div>
        </header>}
        <main id="main-content" className="content" data-app-hydrated={hydrated ? "true" : "false"}>{children}</main>
      </div>
      {!returnModeOpen && <nav className="mobile-nav" aria-label="Mobile navigation">
        {mobileItems.map((item) => {
          const selected = item.href === "/" ? pathname === "/" : active?.href === item.href;
          return <Link href={item.href} key={item.href} aria-current={selected ? "page" : undefined}><NavigationIcon href={item.href} />{item.label}</Link>;
        })}
        <button ref={moreButtonRef} type="button" aria-current={active && !mobileItems.some((item) => item.href === active.href) ? "page" : undefined} aria-expanded={menuOpen} aria-controls="mobile-menu" onClick={() => { restoreFocusRef.current = false; setMenuOpen(!menuOpen); }}><MoreIcon />More</button>
      </nav>}
      {menuOpen && <>
        <button className="menu-backdrop" aria-label="Close menu" onClick={() => { restoreFocusRef.current = true; setMenuOpen(false); }} />
        <section ref={menuRef} className="mobile-menu" id="mobile-menu" aria-label="More navigation" aria-modal="true" role="dialog" tabIndex={-1}>
          <h2>Family OS</h2>
          <NavigationLinks onNavigate={() => { restoreFocusRef.current = false; pendingNavigationRef.current = true; setMenuOpen(false); }} />
          <div className="mobile-menu-controls" role="group" aria-label="Household controls">
            <ThemeButton />
            <SignOutButton />
          </div>
        </section>
      </>}
    </div>
  );
}
