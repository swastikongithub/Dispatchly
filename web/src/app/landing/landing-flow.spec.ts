import type { OrderDetails } from '../tracking/tracking-flow';
import { averageDelivery, countOf, heroSentence, ridersLine, zeroed } from './landing-flow';

/** The parts of the hero order (PLAN.md §12) the card's sentence reads. */
const order = (status: OrderDetails['status'], extra: Partial<OrderDetails> = {}) =>
  ({
    code: 'DL-4817',
    status,
    restaurant: { name: 'Saffron & Smoke' },
    rider: { name: 'Aman Verma', status: 'Delivering' },
    pickedUpAt: '2026-11-27T14:21:00Z',
    deliveredAt: null,
    ...extra,
  }) as OrderDetails;

describe('landing copy', () => {
  it('counts as the design does', () => {
    expect(countOf(1208)).toBe('1,208');
    expect(countOf(60)).toBe('60');
  });

  it('splits the riders into free and on a delivery', () => {
    const stats = { ridersFree: 84, ridersOnDelivery: 58 } as Parameters<typeof ridersLine>[0];
    expect(ridersLine(stats)).toBe('84 free · 58 on a delivery');
  });

  it('shows the average delivery, or a dash before the first one', () => {
    expect(averageDelivery(24)).toBe('24 min');
    expect(averageDelivery(null)).toBe('–');
  });

  it('says where the rider is with the order once it is on its way', () => {
    expect(heroSentence(order('InTransit'), 3100, 'Mathura Road')).toBe(
      'Aman is on Mathura Road with your order',
    );
    expect(heroSentence(order('PickedUp'), 6900, null)).toBe('Aman is on the way with your order');
  });

  it('uses the tracking page’s sentence before the pickup and at the door', () => {
    expect(heroSentence(order('Searching', { rider: null }), null, null)).toBe(
      'Finding the nearest rider…',
    );
    expect(heroSentence(order('InTransit'), 300, 'Mathura Road')).toBe('Aman is around the corner');
    expect(heroSentence(order('Delivered', { deliveredAt: '2026-11-27T14:34:00Z' }), 0, null)).toBe(
      'Delivered at 8:04\u00a0PM',
    );
  });

  it('zeroes every digit so a number rolls up at its full width', () => {
    expect(zeroed('1,208')).toBe('0,000');
    expect(zeroed('24 min')).toBe('00 min');
    expect(zeroed('–')).toBe('–');
  });
});
