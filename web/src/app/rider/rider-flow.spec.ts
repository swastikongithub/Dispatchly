import {
  dropLine,
  earnedLabel,
  earningsLine,
  itemsOf,
  navigateLink,
  paymentOf,
  readyLabel,
} from './rider-flow';
import type { RiderTask } from './rider-store';

const line = (name: string, quantity: number) => ({
  menuItemId: 'cold-brew',
  name,
  quantity,
  unitPricePaise: 18000,
});

const stops = {
  restaurant: {
    id: 3,
    name: 'Second Pour Café',
    area: 'Paharganj',
    address: 'Shop 7, Main Bazar, Paharganj',
    phone: '+91 00000 10003',
    location: { lat: 28.6448, lng: 77.2167 },
  },
  drop: {
    customerFirstName: 'Rohan',
    label: null,
    address: '11A Ajmal Khan Road',
    area: 'Karol Bagh',
    location: { lat: 28.6517, lng: 77.1907 },
  },
} satisfies Partial<RiderTask>;

describe('rider flow', () => {
  it('reads the day as the earnings pill does', () => {
    expect(earningsLine({ earnedTodayPaise: 124000, tripsToday: 9 })).toBe('₹1,240 · 9 trips');
    expect(earningsLine({ earnedTodayPaise: 4800, tripsToday: 1 })).toBe('₹48 · 1 trip');
  });

  it('counts down to the kitchen’s ready time, then says it’s ready', () => {
    const now = Date.parse('2026-11-27T14:30:00Z');
    expect(readyLabel('2026-11-27T14:31:30Z', now)).toBe('Ready in 2 min');
    expect(readyLabel('2026-11-27T14:30:00Z', now)).toBe('Ready now');
    expect(readyLabel('2026-11-27T14:28:00Z', now)).toBe('Ready now');
  });

  it('lists the items as one line, quantities after the names', () => {
    const items = [line('Cold brew', 2), line('Almond croissant', 1)];
    expect(itemsOf({ items })).toEqual({
      count: '3 items',
      line: 'Cold brew ×2, almond croissant',
    });
  });

  it('says whether there’s cash to collect', () => {
    expect(paymentOf({ payment: 'Online', totalPaise: 64000 })).toEqual({
      title: 'Prepaid',
      detail: 'No cash to collect',
    });
    expect(paymentOf({ payment: 'Cash', totalPaise: 64000 })).toEqual({
      title: 'Cash',
      detail: 'Collect ₹640',
    });
  });

  it('gives the drop’s address and how far it is', () => {
    expect(dropLine({ drop: stops.drop, distanceMeters: 4100 })).toBe(
      '11A Ajmal Khan Road · 4.1 km',
    );
  });

  it('navigates to the restaurant before pickup and to the drop after', () => {
    expect(navigateLink({ status: 'Assigned', ...stops })).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=28.6448,77.2167&travelmode=driving',
    );
    expect(navigateLink({ status: 'InTransit', ...stops })).toContain(
      'destination=28.6517,77.1907',
    );
  });

  it('shows what a delivery earned', () => {
    expect(earnedLabel(4800)).toBe('+₹48');
  });
});
