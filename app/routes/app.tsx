import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useEffect } from "react";
import { Outlet, useLoaderData, useLocation, useNavigation, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AppProvider } from "@shopify/shopify-app-react-router/react";

import { authenticate } from "../shopify.server";
import { PageSkeleton } from "../components/PageSkeleton";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);

  return { apiKey: process.env.SHOPIFY_API_KEY || "" };
};

export default function App() {
  const { apiKey } = useLoaderData<typeof loader>();
  const navigation = useNavigation();
  const location = useLocation();
  // Show a page-shaped skeleton while navigating to a different page; keep the
  // current page (dimmed) for same-page changes such as filters.
  const target = navigation.state === "loading" ? navigation.location : undefined;
  const switching = Boolean(target && target.pathname !== location.pathname);
  const refreshing = Boolean(target) && !switching;
  // New page starts at the top (the skeleton and the next page share one scroll position).
  const targetPath = switching ? target?.pathname : undefined;
  useEffect(() => {
    if (targetPath) window.scrollTo({ top: 0 });
  }, [targetPath]);
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [location.pathname]);

  return (
    <AppProvider apiKey={apiKey}>
      <s-app-nav>
        <s-link href="/app">Dashboard</s-link>
        <s-link href="/app/quizzes">Surveys</s-link>
        <s-link href="/app/participants">Participants</s-link>
        <s-link href="/app/responses">Table</s-link>
        {/* Scheduled Exports is hidden for now; uncomment to bring it back. */}
        {/* <s-link href="/app/exports">Scheduled Exports</s-link> */}
        <s-link href="/app/charts">Charts</s-link>
        <s-link href="/app/insights">Insights</s-link>
      </s-app-nav>
      {switching && target ? (
        <PageSkeleton path={target.pathname} />
      ) : (
        <div style={{ opacity: refreshing ? 0.6 : 1, transition: "opacity .15s" }}>
          <Outlet />
        </div>
      )}
    </AppProvider>
  );
}

// Shopify needs React Router to catch some thrown responses, so that their headers are included in the response.
export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
