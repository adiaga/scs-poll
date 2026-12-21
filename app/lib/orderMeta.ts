/** Order details saved with a survey response (Zigpoll "response metadata"). */
export interface OrderMeta {
  orderNumber?: string;
  confirmationNumber?: string;
  orderTotal?: string;
  currencyCode?: string;
  shippingPaid?: string;
  discountCodes?: string[];
  tags?: string[];
  source?: string;
  lineItems?: { title: string; quantity: number; sku?: string | null }[];
  name?: string;
  firstName?: string;
  lastName?: string;
  city?: string;
  province?: string;
  provinceCode?: string;
  zip?: string;
  country?: string;
  countryCode?: string;
  ordersCount?: number;
  totalSpent?: string;
  daysToConversion?: number;
  attributionSource?: string;
  attributionSourceType?: string;
  attributionSourceDescription?: string;
  landingPage?: string;
  referrerUrl?: string;
  placedAt?: string;
}
