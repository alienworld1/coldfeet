"use client";

import { Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ThemeControl } from "./theme-control";

const links = [
  { href: "/blind", label: "Blind Thaw" },
  { href: "/iceboxes", label: "Iceboxes" },
  { href: "/telegram", label: "Telegram" },
  { href: "/record", label: "My Record" },
];

export function SiteNav() {
  const pathname = usePathname();
  const [expanded, setExpanded] = useState(false);
  const navRef = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!expanded) return;
    function onPointerDown(event: PointerEvent) {
      if (
        navRef.current &&
        event.target instanceof Node &&
        !navRef.current.contains(event.target)
      ) {
        setExpanded(false);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [expanded]);

  return (
    <nav
      ref={navRef}
      aria-label="Main"
      className="relative flex items-center gap-2 sm:gap-3"
      onKeyDown={(event) => {
        if (event.key === "Escape" && expanded && toggle.current?.offsetWidth) {
          setExpanded(false);
          toggle.current.focus();
        }
      }}
    >
      <button
        ref={toggle}
        type="button"
        className="action action-secondary site-nav-toggle min-h-11 px-3 text-sm"
        aria-controls="site-nav-links"
        aria-expanded={expanded}
        aria-label="Menu"
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? (
          <X size={16} aria-hidden="true" />
        ) : (
          <Menu size={16} aria-hidden="true" />
        )}
        <span>Menu</span>
      </button>
      <ul
        id="site-nav-links"
        data-expanded={expanded}
        className="site-nav-links"
      >
        {links.map(({ href, label }) => {
          const current =
            pathname === href || (href !== "/" && pathname.startsWith(href));
          return (
            <li key={href}>
              <Link
                className="nav-link"
                href={href}
                prefetch={false}
                aria-current={current ? "page" : undefined}
                onClick={() => setExpanded(false)}
              >
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
      <ThemeControl />
    </nav>
  );
}
