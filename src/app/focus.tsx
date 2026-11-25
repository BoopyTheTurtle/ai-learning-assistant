"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Set on `<html>` once the page's scripts have taken over: from then on a
 * key press or a click is handled by the page. The browser tests wait for it.
 */
const READY = "data-ready";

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
  // True from a press on Back or Forward until the page it leads to is shown.
  const traversing = useRef(false);
  useEffect(() => {
    document.documentElement.setAttribute(READY, "");
    // The skip link, like any link to a place in the page, also raises this
    // event: only a move to another page is a traversal.
    const onTraversal = () => {
      traversing.current = window.location.pathname !== previous.current;
    };
    window.addEventListener("popstate", onTraversal);
    return () => window.removeEventListener("popstate", onTraversal);
  }, []);
  useEffect(() => {
    if (previous.current === pathname) return;
    previous.current = pathname;
    // Back and Forward return to a page as it was left: the browser restores
    // the scroll position, and the focus is not taken from it.
    if (traversing.current) {
      traversing.current = false;
      return;
    }
    const main = document.querySelector("main");
    if (!main || main.contains(document.activeElement)) return;
    const heading = main.querySelector("h1");
    if (!heading) return;
    heading.tabIndex = -1;
    // The new page starts at its top by itself: the focus does not scroll it.
    heading.focus({ preventScroll: true });
  }, [pathname]);
  return null;
}

/**
 * The message a form's action comes back with, on the same page: saved, or
 * refused and why. It takes the focus when the page arrives with it, so
 * that a screen reader reads it whether or not it noticed the page change;
 * `role` keeps it a live region for those that do. `when` is what tells one
 * arrival from the next: the part of the address that carries the outcome.
 */
export function Notice({
  kind,
  when,
  id = "notice",
  children,
}: {
  kind: "status" | "error";
  when: string;
  id?: string;
  children: React.ReactNode;
}) {
  return (
    <>
      <p
        id={id}
        tabIndex={-1}
        role={kind === "error" ? "alert" : "status"}
        className={kind === "error" ? "error" : undefined}
      >
        {children}
      </p>
      <FocusOnArrival target={id} when={when} />
    </>
  );
}
