import { distance, type LngLat } from '../dispatch/route-geometry';
import {
  clampPin,
  itemCount,
  itemsLabel,
  liveOrderLine,
  ordersProgress,
  ordersProgressLabel,
  placeRequest,
  rupees,
  totalPaise,
  withQuantity,
  type Address,
  type LiveOrder,
  type Restaurant,
} from './order-flow';

const saffron: Restaurant = {
  id: 7,
  name: 'Saffron & Smoke',
  area: 'Khan Market',
  address: 'Shop 21, Middle Lane, Khan Market',
  location: { lat: 28.6003, lng: 77.2271 },
  prepMinutes: 12,
  distanceMeters: 3412,
  menu: [
    { id: 'smoked-butter-chicken', name: 'Smoked butter chicken', pricePaise: 46000 },
    { id: 'dal-makhani', name: 'Dal makhani', pricePaise: 18000 },
    { id: 'garlic-naan', name: 'Garlic naan', pricePaise: 6000 },
  ],
};

const home: Address = {
  label: 'Home',
  address: 'B-14, Lajpat Nagar II',
  area: 'Lajpat Nagar II',
  location: { lat: 28.5677, lng: 77.2433 },
};

describe('the cart', () => {
  it('adds, changes and removes quantities without touching the old cart', () => {
    const empty = {};
    const one = withQuantity(empty, 'dal-makhani', 1);
    const two = withQuantity(one, 'garlic-naan', 2);

    expect(empty).toEqual({});
    expect(one).toEqual({ 'dal-makhani': 1 });
    expect(two).toEqual({ 'dal-makhani': 1, 'garlic-naan': 2 });
    expect(withQuantity(two, 'garlic-naan', 0)).toEqual({ 'dal-makhani': 1 });
  });

  it('keeps each quantity between 0 and the 20 the server takes', () => {
    expect(withQuantity({}, 'dal-makhani', 25)).toEqual({ 'dal-makhani': 20 });
    expect(withQuantity({ 'dal-makhani': 1 }, 'dal-makhani', -1)).toEqual({});
  });

  it('counts items and totals them at menu prices', () => {
    const cart = { 'smoked-butter-chicken': 1, 'dal-makhani': 1, 'garlic-naan': 2 };

    expect(itemCount(cart)).toBe(4);
    expect(totalPaise(saffron.menu, cart)).toBe(46000 + 18000 + 2 * 6000);
  });

  it('ignores items the menu no longer has', () => {
    expect(totalPaise(saffron.menu, { 'dal-makhani': 1, 'cold-brew': 2 })).toBe(18000);
  });
});

describe('wording', () => {
  it('writes rupees without paise, grouped the Indian way', () => {
    expect(rupees(64000)).toBe('₹640');
    expect(rupees(6000)).toBe('₹60');
    expect(rupees(12345600)).toBe('₹1,23,456');
    expect(rupees(0)).toBe('₹0');
  });

  it('counts items as the tracking summary does', () => {
    expect(itemsLabel(1)).toBe('1 item');
    expect(itemsLabel(2)).toBe('2 items');
  });

  it('says when an order under way arrives, or that it’s finding a rider', () => {
    const order = {
      code: 'DL-4823',
      status: 'Assigned',
      estimatedDeliveryAt: '2026-12-02T15:12:00Z',
    } as Parameters<typeof liveOrderLine>[0];
    expect(liveOrderLine(order)).toBe('Order #DL-4823 · Arriving at 8:42\u00a0PM');
    expect(liveOrderLine({ ...order, status: 'Searching' })).toBe(
      'Order #DL-4823 · Finding the nearest rider…',
    );
  });

  it('measures how far the orders have come, on average, from placing to their time', () => {
    const order = (code: string, createdAt: string, estimatedDeliveryAt: string) =>
      ({ code, status: 'Assigned', createdAt, estimatedDeliveryAt }) as LiveOrder;
    const now = Date.parse('2026-12-02T15:00:00Z');
    const halfway = order('DL-4823', '2026-12-02T14:40:00Z', '2026-12-02T15:20:00Z');
    const justPlaced = order('DL-4824', '2026-12-02T15:00:00Z', '2026-12-02T15:30:00Z');
    const late = order('DL-4825', '2026-12-02T14:00:00Z', '2026-12-02T14:30:00Z');

    expect(ordersProgress([], now)).toBe(0);
    expect(ordersProgress([halfway], now)).toBe(0.5);
    expect(ordersProgress([halfway, justPlaced], now)).toBe(0.25);
    expect(ordersProgress([late], now)).toBe(1);
    expect(ordersProgressLabel([halfway], 0.5)).toBe(
      'Order #DL-4823 · Arriving at 8:50\u00a0PM · 50% of the way',
    );
    expect(ordersProgressLabel([halfway, justPlaced], 0.25)).toBe(
      '2 orders on the way · 25% of the way, on average',
    );
  });
});

describe('the request', () => {
  it('sends the lines in menu order, the pin and the saved address', () => {
    const request = placeRequest(
      saffron,
      { 'garlic-naan': 2, 'smoked-butter-chicken': 1 },
      home,
      [77.2436, 28.5679],
      'Online',
    );

    expect(request).toEqual({
      restaurantId: 7,
      items: [
        { menuItemId: 'smoked-butter-chicken', quantity: 1 },
        { menuItemId: 'garlic-naan', quantity: 2 },
      ],
      drop: {
        lat: 28.5679,
        lng: 77.2436,
        address: 'B-14, Lajpat Nagar II',
        area: 'Lajpat Nagar II',
        label: 'Home',
      },
      payment: 'Online',
    });
  });
});

describe('the drop pin', () => {
  const saved: LngLat = [home.location.lng, home.location.lat];

  it('stays where it is near the saved address', () => {
    const near: LngLat = [77.2445, 28.5684];

    expect(clampPin(saved, near, 250)).toEqual(near);
  });

  it('is pulled back to the edge of the radius when moved too far', () => {
    const far: LngLat = [77.26, 28.58];

    const pin = clampPin(saved, far, 250);

    expect(distance(saved, pin)).toBeCloseTo(250, 0);
    // Along the same direction it was moved in.
    const along = (pin[0] - saved[0]) / (far[0] - saved[0]);
    expect((pin[1] - saved[1]) / (far[1] - saved[1])).toBeCloseTo(along, 6);
  });
});
