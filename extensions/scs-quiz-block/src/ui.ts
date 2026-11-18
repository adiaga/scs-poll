/**
 * DOM helpers: element builder, style/theme injection, a11y utilities.
 * No framework, no dependencies. All quiz markup is created through h()
 * with text nodes, so user/admin content is never parsed as HTML (except
 * the admin-authored rewardHtml, set explicitly in results.ts).
 */

import type { ThemeSettings } from "./types";

export type Attrs = Record<string, string | number | boolean | undefined>;

/** Typed element factory: h("button", { class: "x", type: "button" }, "Save"). */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Attrs | null,
  ...children: Array<Node | string | null | undefined>
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === "class") el.className = String(value);
      else if (key === "text") el.textContent = String(value);
      else el.setAttribute(key, String(value));
    }
  }
  for (const child of children) {
    if (child === null || child === undefined) continue;
    el.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return el;
}

/**
 * The ONLY console statement in the runtime — gated behind
 * window.__SCS_QUIZ_DEBUG__.
 */
export function debugLog(...args: unknown[]): void {
  if (typeof window !== "undefined" && window.__SCS_QUIZ_DEBUG__) {
    // eslint-disable-next-line no-console
    console.warn("[scs-quiz]", ...args);
  }
}

/** Inject the runtime stylesheet once per page. */
export function injectStyles(css: string): void {
  if (document.getElementById("scs-quiz-styles")) return;
  document.head.append(h("style", { id: "scs-quiz-styles", text: css }));
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Apply the block theme (light/dark) plus definition.theme overrides as
 * CSS custom properties. Admin customCss is appended once per page.
 */
export function applyTheme(root: HTMLElement, mode: "light" | "dark", theme: ThemeSettings): void {
  root.classList.toggle("scs-quiz--dark", mode === "dark");
  const style = root.style;
  if (theme.primaryColor) style.setProperty("--scs-primary", theme.primaryColor);
  if (theme.backgroundColor) style.setProperty("--scs-bg", theme.backgroundColor);
  if (theme.textColor) style.setProperty("--scs-text", theme.textColor);
  if (theme.fontFamily) style.setProperty("--scs-font", theme.fontFamily);
  if (theme.customCss && !document.querySelector("style.scs-quiz-custom")) {
    document.head.append(h("style", { class: "scs-quiz-custom", text: theme.customCss }));
  }
}

/** Move focus to a step heading (WCAG: focus follows the new question). */
export function focusHeading(el: HTMLElement): void {
  el.setAttribute("tabindex", "-1");
  el.focus({ preventScroll: false });
}

/** Clipboard copy with a legacy fallback; resolves false on failure. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to legacy path */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "true");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}
