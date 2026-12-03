import type { Api } from '../core/api/api-client';
import { clockTime } from '../dispatch/queue';
import { distance, type LngLat } from '../dispatch/route-geometry';

/**
 * The order page's rules (PLAN.md §1.2: pick a restaurant → set the drop pin → place the order).
 * The server prices the order and decides everything after it; these only keep the cart and word
 * what the customer is about to send.
 */

export type Restaurant = Api['NearbyRestaurant'];
export type MenuEntry = Api['MenuEntry'];
export type Address = Api['CustomerAddress'];
export type Payment = Api['PaymentMethod'];
export type PlaceOrder = Api['PlaceOrderRequest'];
/** One of the customer's orders still under way. */
export type LiveOrder = Api['OrderSummary'];

/** Quantities by menu item id. Items not in it aren't in the order. */
export type Cart = Readonly<Record<string, number>>;

/** The most of one item the server takes (Order.MaxQuantity). */
export const MAX_QUANTITY = 20;

/** The most addresses a customer keeps (Customer.MaxAddresses). */
export const MAX_ADDRESSES = 10;

/** Address names match in any case, as the server matches them. */
export function sameLabel(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** `cart` with `id` set to `quantity` (0 takes it out), kept within what the server takes. */
export function withQuantity(cart: Cart, id: string, quantity: number): Cart {
  const { [id]: _, ...rest } = cart;
  const kept = Math.min(MAX_QUANTITY, Math.max(0, Math.round(quantity)));
  return kept > 0 ? { ...rest, [id]: kept } : rest;
}

export function itemCount(cart: Cart): number {
  return Object.values(cart).reduce((sum, quantity) => sum + quantity, 0);
}

/** The total at the menu's prices, as the server will charge it. */
export function totalPaise(menu: readonly MenuEntry[], cart: Cart): number {
  return menu.reduce((sum, item) => sum + item.pricePaise * (cart[item.id] ?? 0), 0);
}

const indian = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });

/** "₹640", "₹1,23,456": rupees, grouped the Indian way. */
export function rupees(paise: number): string {
  return `₹${indian.format(paise / 100)}`;
}

/** "1 item", "2 items", as in the tracking summary. */
export function itemsLabel(count: number): string {
  return `${count} ${count === 1 ? 'item' : 'items'}`;
}

/**
 * Under an order still under way, on the order page: "Order #DL-4823 · Arriving at 8:42 PM", or
 * tracking's "Finding the nearest rider…" until one takes it.
 */
export function liveOrderLine(order: LiveOrder): string {
  const where =
    order.status === 'Searching'
      ? 'Finding the nearest rider…'
      : `Arriving at ${clockTime(order.estimatedDeliveryAt)}`;
  return `Order #${order.code} · ${where}`;
}

/**
 * How far the orders under way have come, 0 to 1: each from when it was placed to when it's
 * expected, then the average of them. One past its time counts as there.
 */
export function ordersProgress(orders: readonly LiveOrder[], now: number): number {
  if (orders.length === 0) return 0;
  const sum = orders.reduce((total, order) => {
    const placed = Date.parse(order.createdAt);
    const span = Date.parse(order.estimatedDeliveryAt) - placed;
    return total + (span > 0 ? Math.min(1, Math.max(0, (now - placed) / span)) : 1);
  }, 0);
  return sum / orders.length;
}

/** What the home page's progress mark reads out: the order, or how many and how far on average. */
export function ordersProgressLabel(orders: readonly LiveOrder[], progress: number): string {
  const percent = `${Math.round(progress * 100)}% of the way`;
  return orders.length === 1
    ? `${liveOrderLine(orders[0])} · ${percent}`
    : `${orders.length} orders on the way · ${percent}, on average`;
}

/** `POST /orders`: the cart's lines in menu order, delivered to `pin` at the saved `address`. */
export function placeRequest(
  restaurant: Restaurant,
  cart: Cart,
  address: Address,
  pin: LngLat,
  payment: Payment,
): PlaceOrder {
  return {
    restaurantId: restaurant.id,
    items: restaurant.menu
      .filter((item) => (cart[item.id] ?? 0) > 0)
      .map((item) => ({ menuItemId: item.id, quantity: cart[item.id]! })),
    drop: {
      lat: pin[1],
      lng: pin[0],
      address: address.address,
      area: address.area,
      label: address.label,
    },
    payment,
  };
}

/**
 * The drop pin fine-tunes a saved address, so it stays within `radius` metres of it: a pin moved
 * further is pulled back to the edge, along the way it was moved. Over a few hundred metres a flat
 * projection is plenty.
 */
export function clampPin(saved: LngLat, pin: LngLat, radius: number): LngLat {
  const away = distance(saved, pin);
  if (away <= radius) return pin;
  const k = radius / away;
  return [saved[0] + (pin[0] - saved[0]) * k, saved[1] + (pin[1] - saved[1]) * k];
}
