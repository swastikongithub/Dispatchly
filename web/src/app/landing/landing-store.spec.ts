import { TestBed } from '@angular/core/testing';
import { ApiClient, type Api } from '../core/api/api-client';
import { DemoCustomer } from '../core/auth/demo-customer';
import { tokens } from '../tokens';
import type { OrderDetails } from '../tracking/tracking-flow';
import { TrackingStore } from '../tracking/tracking-store';
import { ms } from '../ui/motion';
import { LandingStore, redate } from './landing-store';

const t0 = Date.parse('2026-11-29T14:30:00Z');
const iso = (offsetMs: number) => new Date(t0 + offsetMs).toISOString();

function stats(ridersOnline: number): Api['LiveStats'] {
  return {
    ridersOnline,
    activeOrders: 58,
    averageDeliveryMinutes: 24,
    runningLate: 3,
    needsRider: 1,
    ridersFree: 84,
    ridersOnDelivery: 58,
    deliveredToday: 1204,
  };
}

describe('LandingStore', () => {
  function setup() {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(t0);
    TestBed.configureTestingModule({
      providers: [
        LandingStore,
        TrackingStore,
        { provide: ApiClient, useValue: {} },
        { provide: DemoCustomer, useValue: {} },
      ],
    });
    return TestBed.inject(LandingStore);
  }

  afterEach(() => vi.useRealTimers());

  it('shows the newest stats, ignoring ones that arrive late', () => {
    const store = setup();
    store.onStats(stats(142), iso(2000));
    store.onStats(stats(139), iso(0));

    expect(store.stats()?.ridersOnline).toBe(142);
  });

  it('pings each new order, then lets the toast go', () => {
    const store = setup();
    store.onPlaced('DL-4817', iso(0));
    store.onPlaced('DL-4817', iso(1000));

    // The same code twice is two pings, so each one slides in.
    expect(store.newOrder()).toEqual({ code: 'DL-4817', key: 2 });
    vi.advanceTimersByTime(ms(tokens.motion.duration.toastDismiss));
    expect(store.newOrder()).toBeNull();
  });

  it('moves each batch of riders along', () => {
    const store = setup();
    store.onBatch({ at: iso(0), riders: [[17, 28.6, 77.22, 90, 'Available']] }, 0);

    expect(store.motion.sample(0)).toEqual([
      { id: 17, lat: 28.6, lng: 77.22, bearing: 90, status: 'Available' },
    ]);
  });

  it('re-dates the recorded order as if it were placed just now', () => {
    const recorded = {
      createdAt: iso(0),
      readyAt: iso(600_000),
      promisedBy: iso(1_800_000),
      estimatedDeliveryAt: iso(1_500_000),
      assignedAt: iso(30_000),
      pickedUpAt: null,
      deliveredAt: null,
      timeline: [{ type: 'Placed', at: iso(0) }],
    } as unknown as OrderDetails;

    const order = redate(recorded, 3_600_000);

    expect(order.createdAt).toBe(iso(3_600_000));
    expect(order.estimatedDeliveryAt).toBe(iso(5_100_000));
    expect(order.assignedAt).toBe(iso(3_630_000));
    expect(order.pickedUpAt).toBeNull();
    expect(order.timeline[0]!.at).toBe(iso(3_600_000));
  });
});
