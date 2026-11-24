"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Moves the keyboard focus to an element when the page arrives, and again
 * whenever `when` changes: after a redirect, a screen reader starts from
 * what has just changed. The target needs `tabIndex={-1}`.
 */
export function FocusOnArrival({ target, when }: { target: string; when: string }) {
  useEffect(() => {
    document.getElementById(target)?.focus();
  }, [target, when]);
  return null;
}

/**
 * After a move to another page without a full load, puts the keyboard focus
 * on the page's main heading: the next Tab starts from the new content, and
 * a screen reader reads where the student now is. A page that places the
 * focus itself (`FocusOnArrival`, whose effect runs first) keeps its choice.
 * The first page of a visit is left alone: the browser starts at the top,
 * where the skip link is.
 */
export function RouteFocus() {
  const pathname = usePathname();
  const previous = useRef(pathname);
  useEffect(() => {
    if (previous.current === pathname) return;
    previous.current = pathname;
    const main = document.querySelector("main");
    if (!main || main.contains(document.activeElement)) return;
    const heading = main.querySelector("h1");
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus();
  }, [pathname]);
  return null;
}
