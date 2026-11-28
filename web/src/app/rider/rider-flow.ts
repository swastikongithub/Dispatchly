import { km } from '../dispatch/queue';
import { itemsLabel, rupees } from '../order/order-flow';
import type { RiderSelf, RiderTask } from './rider-store';

/** "₹1,240 · 9 trips", the earnings pill. */
export function earningsLine(self: Pick<RiderSelf, 'earnedTodayPaise' | 'tripsToday'>): string {
  const trips = self.tripsToday === 1 ? 'trip' : 'trips';
  return `${rupees(self.earnedTodayPaise)} · ${self.tripsToday} ${trips}`;
}

/** "Ready in 2 min", counting down to the kitchen's time; "Ready now" once it's passed. */
export function readyLabel(readyAt: string, now: number): string {
  const minutes = Math.ceil((Date.parse(readyAt) - now) / 60_000);
  return minutes > 0 ? `Ready in ${minutes} min` : 'Ready now';
}

/** "3 items" and "Cold brew ×2, almond croissant": the first name as it is, the rest in lower case. */
export function itemsOf(task: Pick<RiderTask, 'items'>): { count: string; line: string } {
  const count = task.items.reduce((sum, line) => sum + line.quantity, 0);
  const line = task.items
    .map((item, i) => {
      const name = i === 0 ? item.name : item.name.charAt(0).toLowerCase() + item.name.slice(1);
      return item.quantity > 1 ? `${name} ×${item.quantity}` : name;
    })
    .join(', ');
  return { count: itemsLabel(count), line };
}

/** "Prepaid · No cash to collect", or the cash to collect on delivery. */
export function paymentOf(task: Pick<RiderTask, 'payment' | 'totalPaise'>): {
  title: string;
  detail: string;
} {
  return task.payment === 'Cash'
    ? { title: 'Cash', detail: `Collect ${rupees(task.totalPaise)}` }
    : { title: 'Prepaid', detail: 'No cash to collect' };
}

/** "11A Ajmal Khan Road · 4.1 km". */
export function dropLine(task: Pick<RiderTask, 'drop' | 'distanceMeters'>): string {
  return `${task.drop.address} · ${km(task.distanceMeters)}`;
}

/** Google Maps directions to the next stop: the restaurant before pickup, then the drop. */
export function navigateLink(task: Pick<RiderTask, 'status' | 'restaurant' | 'drop'>): string {
  const { lat, lng } = task.status === 'Assigned' ? task.restaurant.location : task.drop.location;
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;
}

/** "+₹48" after a delivery. */
export function earnedLabel(paise: number): string {
  return `+${rupees(paise)}`;
}
