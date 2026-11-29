import type { Api } from '../core/api/api-client';
import { firstName, sentenceOf, stageOf, type OrderDetails } from '../tracking/tracking-flow';

/**
 * The landing page's wording (PLAN.md §5.1, design `landing.png`). The numbers come from the
 * running city; these only say them as the design does.
 */

type LiveStats = Api['LiveStats'];

const count = new Intl.NumberFormat('en-IN');

/** "1,208". */
export function countOf(n: number): string {
  return count.format(n);
}

/** "84 free · 58 on a delivery", under the hero's rider count. */
export function ridersLine(stats: LiveStats): string {
  return `${countOf(stats.ridersFree)} free · ${countOf(stats.ridersOnDelivery)} on a delivery`;
}

/** "24 min", or a dash before the day's first delivery. */
export function averageDelivery(minutes: number | null): string {
  return minutes === null ? '–' : `${minutes} min`;
}

/**
 * The hero card's line: "Aman is on Mathura Road with your order" once the food is on its way,
 * the tracking page's sentence before then and after.
 */
export function heroSentence(
  order: OrderDetails,
  remaining: number | null,
  street: string | null,
): string {
  const stage = stageOf(order, remaining);
  if (stage !== 'picked-up' && stage !== 'on-the-way') return sentenceOf(order, remaining, street);
  const rider = firstName(order.rider?.name ?? 'Your rider');
  return `${rider} is ${street ? `on ${street}` : 'on the way'} with your order`;
}

/**
 * What a number reads before it counts up: each digit a zero, so every column rolls up to its
 * value ("0,000" → "1,208") and the width never changes.
 */
export function zeroed(text: string): string {
  return text.replace(/\d/g, '0');
}
