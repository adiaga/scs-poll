import { useEffect, useState } from "preact/hooks";
import type { SignalLike } from "./api";

/**
 * Reads a signal's current value and re-renders the component on change.
 *
 * The 2026-10 extension APIs expose reactive values as
 * `SubscribableSignalLike` (`.value` + `.subscribe()`). Subscribing
 * explicitly keeps this working with or without the optional
 * `@preact/signals` runtime integration, e.g. when the order confirmation
 * arrives after first render.
 */
export function useSignalValue<T>(signal: SignalLike<T> | undefined): T | undefined {
  const [, forceUpdate] = useState(0);

  useEffect(() => {
    if (!signal || typeof signal.subscribe !== "function") return;
    return signal.subscribe(() => forceUpdate((count: number) => count + 1));
  }, [signal]);

  return signal ? signal.value : undefined;
}
