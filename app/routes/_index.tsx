import type { LoaderFunctionArgs } from "react-router";
import { redirect } from "react-router";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);

  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  // The app is embedded — the storefront entry point is only useful for the
  // shareable results pages (/r/:sessionId) and the public API.
  throw redirect("/app");
};
