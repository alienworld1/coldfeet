"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useState } from "react";
import { ThemeControl } from "./theme-control";

const links = [
  { href: "/blind", label: "Blind Thaw" },
  { href: "/iceboxes", label: "Iceboxes" },
  { href: "/record", label: "My Record" },
];

export function SiteNav() {
  const pathname = usePathname();
  const [expanded, setExpanded] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  return (
    <nav
      aria-label="Main"
      className="relative flex items-center gap-2 sm:gap-5"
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
        className="action action-secondary site-nav-toggle"
        aria-controls="site-nav-links"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        Menu
      </button>
      <ul
        id="site-nav-links"
        data-expanded={expanded}
        className="site-nav-links"
      >
        {links.map(({ href, label }) => (
          <li key={href}>
            <Link
              className="text-action"
              href={href}
              prefetch={false}
              aria-current={pathname === href ? "page" : undefined}
              onClick={() => setExpanded(false)}
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
      <ThemeControl />
    </nav>
  );
}
