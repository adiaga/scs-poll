/**
 * Narrow, self-contained views of the extension APIs the survey consumes.
 *
 * The Shopify runtime injects a global `shopify` object whose shape depends on
 * the extension target (2026-10 API). We type only the members we actually
 * use, so this module never depends on the exact generated API surface and
 * the extension bundle stays tiny.
 *
 * Shapes verified against:
 *  - https://shopify.dev/docs/api/checkout-ui-extensions/latest/target-apis/checkout-apis/order-api
 *  - https://shopify.dev/docs/api/checkout-ui-extensions/latest/target-apis/platform-apis/shop-api
 *  - https://shopify.dev/docs/api/checkout-ui-extensions/latest/target-apis/platform-apis/settings-api
 *  - https://shopify.dev/docs/api/checkout-ui-extensions/latest/target-apis/platform-apis/storage-api
 *  - https://shopify.dev/docs/api/customer-account-ui-extensions/latest/target-apis/order-apis/order-api
 *  - https://shopify.dev/docs/api/customer-account-ui-extensions/latest/target-apis/order-apis/shop-api
 *  - https://shopify.dev/docs/api/customer-account-ui-extensions/latest/target-apis/order-apis/cost-api
 */

/** Reactive signal, as exposed by the 2026-10 extension APIs (`SubscribableSignalLike`). */
export interface SignalLike<T> {
  /** Current value. Reading it during render also subscribes when the signals runtime is active. */
  readonly value: T;
  /** Subscribes to value changes; returns an unsubscribe function. */
  subscribe(listener: (value: T) => void): () => void;
}

export interface Money {
  /**
   * The 2026-10 docs type this as a number, but checkout runtimes have
   * historically delivered decimal strings — accept both.
   */
  readonly amount: number | string;
  readonly currencyCode: string;
}

export interface Shop {
  readonly id: string;
  /** Permanent `*.myshopify.com` subdomain, e.g. `scs.myshopify.com`. */
  readonly myshopifyDomain: string;
  readonly name: string;
  readonly storefrontUrl: string;
}

/** `shopify.orderConfirmation` — Order API on the purchase.thank-you targets. */
export interface OrderConfirmation {
  readonly isFirstOrder: boolean;
  readonly number?: string;
  readonly order: { readonly id: string };
}

/** `shopify.order` — Order API on the customer-account.order-status targets. */
export interface CustomerAccountOrder {
  /** Order GID, e.g. `gid://shopify/Order/123`. */
  readonly id: string;
  readonly name?: string;
  readonly confirmationNumber?: string;
  readonly processedAt?: string;
}

/**
 * Extension storage: localStorage-backed, scoped to this extension, and
 * session-scoped (cleared when the buyer starts a new checkout; persistence
 * is not guaranteed — see the Storage API limitations).
 */
export interface StorageApi {
  read<T = unknown>(key: string): Promise<T | null>;
  write(key: string, data: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

export type SettingValue = string | number | boolean | undefined;

/** Values defined by the [extensions.settings] block in shopify.extension.toml. */
export type SettingsRecord = Record<string, SettingValue>;

/** Global API view for the `purchase.thank-you.block.render` target. */
export interface ThankYouShopify {
  readonly shop: Shop;
  readonly orderConfirmation: SignalLike<OrderConfirmation | undefined>;
  readonly cost: { readonly totalAmount: SignalLike<Money> };
  readonly settings: SignalLike<SettingsRecord>;
  readonly storage: StorageApi;
}

/** Global API view for the `customer-account.order-status.block.render` target. */
export interface OrderStatusShopify {
  readonly shop: Shop;
  readonly order: SignalLike<CustomerAccountOrder | undefined>;
  readonly cost: { readonly totalAmount: SignalLike<Money> };
  readonly settings: SignalLike<SettingsRecord>;
  readonly storage: StorageApi;
}

/** Target-independent inputs the shared survey UI needs. */
export interface SurveyContext {
  /** Shop's permanent myshopify.com domain (identifies the store to the backend). */
  readonly shopDomain: string;
  /** Order GID from the order API; undefined until the runtime provides it. */
  readonly orderId: string | undefined;
  /** Order total as a plain decimal string, e.g. "129.00". */
  readonly orderTotal: string | undefined;
  /**
   * `shopify.orderConfirmation.isFirstOrder` on the Thank you target.
   * `null` on the Order status target — the signal is not available there,
   * so firstOrderOnly/returningOnly targeting rules are ignored (docs.md §6).
   */
  readonly isFirstOrder: boolean | null;
  readonly settings: SettingsRecord;
  readonly storage: StorageApi;
}

/** Reads the runtime-provided `shopify` global, narrowed to one of the views above. */
export function getGlobalShopify<TView>(): TView {
  const runtimeGlobal = globalThis as unknown as { shopify?: TView };
  return runtimeGlobal.shopify as TView;
}

/** Shopify session token of the running extension (both targets expose it). */
export function getSessionToken(): Promise<string> {
  return getGlobalShopify<{ sessionToken: { get(): Promise<string> } }>().sessionToken.get();
}

/** Formats a Money value as a plain decimal string (e.g. "129.00"). */
export function formatMoney(money: Money | undefined): string | undefined {
  if (!money) return undefined;
  return typeof money.amount === "number" ? money.amount.toFixed(2) : money.amount;
}
