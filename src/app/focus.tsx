"use client";

import { useEffect } from "react";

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
