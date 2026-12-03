import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { ApiClient } from '../core/api/api-client';
import {
  DeliveryRefused,
  RiderStore,
  type RiderSelf,
  type RiderTask,
  type RiderTaskView,
} from './rider-store';

const t0 = Date.parse('2026-11-27T14:30:00Z');
const iso = (offsetMs: number) => new Date(t0 + offsetMs).toISOString();

function self(overrides: Partial<RiderSelf> = {}): RiderSelf {
  return {
    id: 7,
    name: 'Neha Gupta',
    status: 'Available',
    onlineSince: iso(-3_600_000),
    tripsToday: 9,
    earnedTodayPaise: 124000,
    location: { lat: 28.645, lng: 77.215 },
    bearing: 90,
    ...overrides,
  };
}

function task(overrides: Partial<RiderTask> = {}): RiderTask {
  return {
    code: 'DL-4810',
    status: 'Assigned',
    restaurant: {
      id: 3,
      name: 'Second Pour Café',
      area: 'Paharganj',
      address: 'Shop 7, Main Bazar, Paharganj',
      phone: '+91 00000 10003',
      location: { lat: 28.6448, lng: 77.2167 },
    },
    readyAt: iso(120_000),
    items: [],
    totalPaise: 52000,
    payment: 'Online',
    drop: {
      customerFirstName: 'Rohan',
      label: null,
      address: '11A Ajmal Khan Road',
      area: 'Karol Bagh',
      location: { lat: 28.6517, lng: 77.1907 },
    },
    distanceMeters: 4100,
    dropRideMinutes: 14,
    riderPayPaise: 4800,
    route: [],
    pickupRoute: null,
    ...overrides,
  };
}

const view = (t: RiderTask | null = task(), s: Partial<RiderSelf> = {}): RiderTaskView => ({
  rider: self({ status: t ? 'Assigned' : 'Available', ...s }),
  task: t,
});

describe('RiderStore', () => {
  let response: Subject<unknown>;
  let api: {
    get: () => Subject<unknown>;
    put: () => Subject<unknown>;
    post: () => Subject<unknown>;
  };

  function setup() {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval'] });
    vi.setSystemTime(t0);
    // A fresh response for each request, completed by the test.
    const next = () => (response = new Subject<unknown>());
    api = { get: next, put: next, post: next };
    TestBed.configureTestingModule({
      providers: [RiderStore, { provide: ApiClient, useValue: api }],
    });
    return TestBed.inject(RiderStore);
  }

  function answer(value: unknown) {
    response.next(value);
    response.complete();
  }

  async function loaded(store: RiderStore, data = view()) {
    const loading = store.load();
    answer(data);
    await loading;
  }

  afterEach(() => vi.useRealTimers());

  it('starts from the rider’s day and task', async () => {
    const store = setup();
    expect(store.phase()).toBe('loading');
    await loaded(store);

    expect(store.phase()).toBe('ready');
    expect(store.self()?.tripsToday).toBe(9);
    expect(store.task()?.code).toBe('DL-4810');
  });

  it('says a first load failed, and loads again on retry', async () => {
    const store = setup();
    const loading = store.load();
    response.error(new HttpErrorResponse({ status: 0 }));
    await loading;
    expect(store.phase()).toBe('failed');

    await loaded(store);
    expect(store.phase()).toBe('ready');
  });

  it('applies task messages that came in while it loaded only if they are newer', async () => {
    const store = setup();
    store.holdMessages();
    const loading = store.load();
    // Built before the request went out (already in the answer), then after it.
    store.onTask(view(task({ code: 'DL-4799' })), iso(-500));
    store.onTask(view(task({ status: 'PickedUp' })), iso(800));
    answer(view());
    await loading;

    expect(store.task()?.code).toBe('DL-4810');
    expect(store.task()?.status).toBe('PickedUp');

    // Out of order: an older message is dropped.
    store.onTask(view(null), iso(2800));
    store.onTask(view(task()), iso(1800));
    expect(store.task()).toBeNull();
  });

  it('moves the switch straight away, and back if going online fails', async () => {
    const store = setup();
    await loaded(store, view(null, { status: 'Offline' }));

    const going = store.setOnline(true);
    expect(store.self()?.status).toBe('Available');
    response.error(new HttpErrorResponse({ status: 503 }));
    await expect(going).rejects.toBeInstanceOf(HttpErrorResponse);
    expect(store.self()?.status).toBe('Offline');
  });

  it('tells a wrong delivery code from other failures', async () => {
    const store = setup();
    await loaded(store, view(task({ status: 'InTransit' })));

    let delivering = store.deliver('1234');
    response.error(new HttpErrorResponse({ status: 422 }));
    await expect(delivering).rejects.toEqual(new DeliveryRefused(true));

    delivering = store.deliver('4821');
    response.error(new HttpErrorResponse({ status: 0 }));
    await expect(delivering).rejects.toEqual(new DeliveryRefused(false));
    expect(store.task()?.code).toBe('DL-4810');
  });

  it('goes back to waiting after a delivery, with what it earned', async () => {
    const store = setup();
    await loaded(store, view(task({ status: 'InTransit' })));

    const delivering = store.deliver('4821');
    answer({ code: 'DL-4810', earnedPaise: 4800, rider: self({ tripsToday: 10 }) });

    expect(await delivering).toEqual({ code: 'DL-4810', paise: 4800 });
    expect(store.task()).toBeNull();
    expect(store.self()?.tripsToday).toBe(10);
    expect(store.earned()).toEqual({ code: 'DL-4810', paise: 4800 });

    // The next task clears it.
    store.onTask(view(task({ code: 'DL-4822' })), iso(5000));
    expect(store.earned()).toBeNull();
  });

  it('follows its own rider in the city’s batches, newest first', async () => {
    const store = setup();
    await loaded(store);
    const batch = (at: number, riders: [number, number, number, number, string][]) => ({
      at: iso(at),
      riders,
    });

    store.onBatch(batch(1000, [[9, 28.6, 77.2, 0, 'Available']]), 0);
    expect(store.motion.has(7)).toBe(false);
    store.onBatch(batch(2000, [[7, 28.646, 77.216, 90, 'Assigned']]), 0);
    expect(store.motion.has(7)).toBe(true);
  });
});
