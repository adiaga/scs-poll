import type { OrderMeta } from "./orderMeta";
import type { QuizDefinition } from "../types/quiz";

/**
 * Shared by the Responses page and its CSV export (Zigpoll "Participants /
 * Answers / Table" parity): one row per respondent, filters + search, and a
 * fixed set of metadata columns plus one column per survey question.
 */

export interface ResponseFilters {
  quizId: string;
  q: string;
  days: number; // 0 = all time
}

export interface QuestionColumn {
  id: string; // questionId
  title: string;
}

export interface ResponseRow {
  id: string;
  submittedAt: string;
  completed: boolean;
  email: string;
  phone: string;
  customerId: string;
  meta: OrderMeta;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  landingUrl: string;
  answers: Record<string, string>;
}

/** Metadata columns (key → header + getter), in display order. */
export const META_COLUMNS: {
  key: string;
  label: string;
  pii?: boolean;
  get: (r: ResponseRow) => string;
}[] = [
  { key: "submitted_at", label: "Submitted", get: (r) => r.submittedAt },
  { key: "status", label: "Status", get: (r) => (r.completed ? "Completed" : "Partial") },
  { key: "order_number", label: "Order", get: (r) => r.meta.orderNumber ?? "" },
  { key: "name", label: "Name", pii: true, get: (r) => r.meta.name ?? [r.meta.firstName, r.meta.lastName].filter(Boolean).join(" ") },
  { key: "email", label: "Email", pii: true, get: (r) => r.email },
  { key: "phone", label: "Phone", pii: true, get: (r) => r.phone },
  { key: "customer_id", label: "Customer ID", pii: true, get: (r) => r.customerId },
  { key: "order_total", label: "Order total", get: (r) => r.meta.orderTotal ?? "" },
  { key: "currency", label: "Currency", get: (r) => r.meta.currencyCode ?? "" },
  { key: "shipping_paid", label: "Shipping paid", get: (r) => r.meta.shippingPaid ?? "" },
  { key: "discount_codes", label: "Discount codes", get: (r) => (r.meta.discountCodes ?? []).join("|") },
  { key: "line_items", label: "Line items", get: (r) => (r.meta.lineItems ?? []).map((l) => `${l.quantity}× ${l.title}`).join("|") },
  { key: "order_tags", label: "Order tags", get: (r) => (r.meta.tags ?? []).join("|") },
  { key: "orders_count", label: "Orders count", get: (r) => (r.meta.ordersCount != null ? String(r.meta.ordersCount) : "") },
  { key: "total_spent", label: "Total spent", get: (r) => r.meta.totalSpent ?? "" },
  { key: "city", label: "City", get: (r) => r.meta.city ?? "" },
  { key: "province", label: "State / province", get: (r) => r.meta.provinceCode ?? r.meta.province ?? "" },
  { key: "zip", label: "ZIP", get: (r) => r.meta.zip ?? "" },
  { key: "country", label: "Country", get: (r) => r.meta.countryCode ?? "" },
  { key: "attribution_source", label: "Tracked source", get: (r) => r.meta.attributionSource ?? "" },
  { key: "days_to_conversion", label: "Days to conversion", get: (r) => (r.meta.daysToConversion != null ? String(r.meta.daysToConversion) : "") },
  { key: "utm_source", label: "utm_source", get: (r) => r.utmSource },
  { key: "utm_medium", label: "utm_medium", get: (r) => r.utmMedium },
  { key: "utm_campaign", label: "utm_campaign", get: (r) => r.utmCampaign },
  { key: "landing_url", label: "Landing page", get: (r) => r.landingUrl },
  { key: "order_source", label: "Order source", get: (r) => r.meta.source ?? "" },
];

/** Default visible metadata columns (the rest are opt-in, like Zigpoll). */
export const DEFAULT_META_COLUMNS = [
  "submitted_at",
  "status",
  "order_number",
  "name",
  "email",
  "order_total",
  "country",
];

export function questionColumns(def: QuizDefinition | null): QuestionColumn[] {
  return (def?.steps ?? []).flatMap((s) =>
    s.type === "question" ? [{ id: s.questionId, title: s.title ?? s.questionId }] : [],
  );
}

