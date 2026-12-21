import { useCallback, useState } from "react";

/**
 * Downloads a CSV from an authenticated app route while embedded in the
 * Shopify admin iframe. A plain link/`href` navigates the iframe and the
 * browser blocks the attachment (blank page), so fetch with the App Bridge
 * session token and save the response as a Blob instead.
 */
export async function downloadCsv(path: string, fallbackName: string): Promise<boolean> {
  const bridge = (window as unknown as {
    shopify?: { idToken?: () => Promise<string>; toast?: { show: (m: string, o?: { isError?: boolean }) => void } };
  }).shopify;
  try {
    const token = bridge?.idToken ? await bridge.idToken() : undefined;
    const response = await fetch(path, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    if (!response.ok) throw new Error(`Export failed (${response.status})`);
    const disposition = response.headers.get("Content-Disposition") ?? "";
    const filename = /filename="?([^";]+)"?/.exec(disposition)?.[1] ?? fallbackName;
    const url = URL.createObjectURL(await response.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    bridge?.toast?.show(`Downloaded ${filename}`);
    return true;
  } catch (err) {
    bridge?.toast?.show(err instanceof Error ? err.message : "Export failed", { isError: true });
    return false;
  }
}

/** Tracks which export (by key) is running so buttons can show a loader. */
export function useCsvDownload() {
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(
    async (key: string, path: string, fallbackName: string) => {
      if (busy) return;
      setBusy(key);
      try {
        await downloadCsv(path, fallbackName);
      } finally {
        setBusy(null);
      }
    },
    [busy],
  );
  return { busy, run };
}

