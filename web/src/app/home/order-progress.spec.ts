import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { authInterceptor, type Session } from '../core/auth/auth-session';
import type { LiveOrder } from '../order/order-flow';
import { tokens } from '../tokens';
import { OrderProgress } from './order-progress';

/** The logo's dot, up and to the right: an eighth of a turn round from the top. */
const LOGO_TURN = 0.125;
/** Long enough for the dot to have gone back up to the top and set off round. */
const SET_OFF_MS = parseFloat(tokens.motion.duration.base) + 50;
const setOff = () => new Promise((resolve) => setTimeout(resolve, SET_OFF_MS));
/** Long enough for the whole way round, the first time an order is shown. */
const LAP_MS = parseFloat(tokens.motion.duration.progress) + 50;
const lapDone = () => new Promise((resolve) => setTimeout(resolve, LAP_MS));
const LAPPED_KEY = 'dispatchly.lapped';
/** Orders shown here before: the dot doesn't go the whole way round for them again. */
const shownBefore = (...codes: string[]) => localStorage.setItem(LAPPED_KEY, JSON.stringify(codes));

const session: Session = {
  token: 'account-token',
  expiresAt: new Date(Date.now() + 12 * 3_600_000).toISOString(),
  role: 'Customer',
  name: 'Riya Kapoor',
  riderId: null,
  customerId: 7,
  demo: false,
};

/** Placed `ago` minutes before now, expected `span` minutes after placing. */
function order(code: string, ago: number, span: number): LiveOrder {
  const placed = Date.now() - ago * 60_000;
  return {
    code,
    status: 'Assigned',
    createdAt: new Date(placed).toISOString(),
    estimatedDeliveryAt: new Date(placed + span * 60_000).toISOString(),
  } as LiveOrder;
}

describe('OrderProgress', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('dispatchly.account', JSON.stringify(session));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    vi.unstubAllGlobals();
  });

  /** Follows the customer's orders, which are `orders`, as far as the dot setting off. */
  async function arriving(orders: LiveOrder[]) {
    const fixture = TestBed.createComponent(OrderProgress);
    fixture.componentRef.setInput('follow', true);
    fixture.detectChanges();
    const request = http.expectOne('/api/v1/customer/orders');
    expect(request.request.headers.get('Authorization')).toBe('Bearer account-token');
    request.flush(orders);
    await fixture.whenStable();
    fixture.detectChanges();
    const pill = (fixture.nativeElement as HTMLElement).querySelector<HTMLAnchorElement>('a')!;
    return { fixture, pill };
  }
  /** Follows them, shown here before, until the dot has set off round. */
  async function followed(orders: LiveOrder[]) {
    shownBefore(...orders.map((o) => o.code));
    const shown = await arriving(orders);
    await setOff();
    shown.fixture.detectChanges();
    return shown;
  }
  const shown = async (orders: LiveOrder[]) => (await followed(orders)).pill;
  const turn = (pill: HTMLElement) => Number(pill.style.getPropertyValue('--turn'));
  const progress = (pill: HTMLElement) => Number(pill.style.getPropertyValue('--progress'));
  const lap = (pill: HTMLElement) => Number(pill.style.getPropertyValue('--lap'));

  /** The logo at rest: the dot in its place in the logo, no orange, leading nowhere. */
  function expectAtRest(pill: HTMLAnchorElement, laps = 0) {
    expect(pill.dataset['phase']).toBe('rest');
    expect(turn(pill)).toBeCloseTo(laps + LOGO_TURN, 3);
    expect(progress(pill)).toBe(0);
    expect(pill.hasAttribute('href')).toBe(false);
    expect(pill.hasAttribute('aria-label')).toBe(false);
    expect(pill.hasAttribute('title')).toBe(false);
    expect(pill.textContent!.trim()).toBe('Dispatchly');
  }

  it('shows the logo at rest without an order under way', async () => {
    expectAtRest(await shown([]));
  });

  it('shows the logo at rest to anyone else, without asking for orders', async () => {
    const fixture = TestBed.createComponent(OrderProgress);
    fixture.detectChanges();
    await fixture.whenStable();

    expectAtRest((fixture.nativeElement as HTMLElement).querySelector('a')!);
  });

  it('can show the mark without the name, still read as the name', async () => {
    const fixture = TestBed.createComponent(OrderProgress);
    fixture.componentRef.setInput('markOnly', true);
    fixture.detectChanges();
    await fixture.whenStable();

    const pill = (fixture.nativeElement as HTMLElement).querySelector('a')!;
    expect(pill.classList).toContain('mark-only');
    expect(pill.querySelector('.name')!.textContent).toBe('Dispatchly');
  });

  it('comes to rest when it stops following, as on signing out', async () => {
    const { fixture, pill } = await followed([order('DL-4823', 10, 40)]);

    fixture.componentRef.setInput('follow', false);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    // A quarter of the way round: back to the logo's place.
    expectAtRest(pill);
  });

  it('goes on round past the top to rest, the nearer way, from most of the way round', async () => {
    const { fixture, pill } = await followed([order('DL-4823', 36, 40)]);
    expect(turn(pill)).toBeCloseTo(0.9, 2);

    fixture.componentRef.setInput('follow', false);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expectAtRest(pill, 1);
  });

  it('with an order shown before, goes back up to the top, then rides round as far as it has come', async () => {
    shownBefore('DL-4823');
    const { fixture, pill } = await arriving([order('DL-4823', 10, 40)]);

    expect(pill.dataset['phase']).toBe('start');
    expect(turn(pill)).toBe(0);
    expect(progress(pill)).toBe(0);

    await setOff();
    fixture.detectChanges();

    expect(pill.dataset['phase']).toBe('live');
    expect(turn(pill)).toBeCloseTo(0.25, 2);
    expect(progress(pill)).toBeCloseTo(0.25, 2);
    expect(lap(pill)).toBe(0);
  });

  it('the first time an order is shown, goes the whole way round once, then as far as it has come', async () => {
    const { fixture, pill } = await arriving([order('DL-4823', 10, 40)]);
    expect(pill.dataset['phase']).toBe('start');
    expect(turn(pill)).toBe(0);

    await setOff();
    fixture.detectChanges();

    // The whole ring filling behind the dot.
    expect(pill.dataset['phase']).toBe('lap');
    expect(turn(pill)).toBe(1);
    expect(lap(pill)).toBe(1);
    expect(progress(pill)).toBe(0);

    await lapDone();
    fixture.detectChanges();

    // On from the top, as far as it has come; the whole ring lets go.
    expect(pill.dataset['phase']).toBe('live');
    expect(turn(pill)).toBeCloseTo(1.25, 2);
    expect(progress(pill)).toBeCloseTo(0.25, 2);
    expect(lap(pill)).toBe(0);
    expect(JSON.parse(localStorage.getItem(LAPPED_KEY)!)).toEqual(['DL-4823']);
  });

  it('goes the whole way round for a new order among ones shown before, and forgets those gone', async () => {
    shownBefore('DL-4800', 'DL-4823');
    const { fixture, pill } = await arriving([order('DL-4823', 10, 40), order('DL-4824', 1, 40)]);

    await setOff();
    fixture.detectChanges();

    expect(pill.dataset['phase']).toBe('lap');
    expect(JSON.parse(localStorage.getItem(LAPPED_KEY)!)).toEqual(['DL-4823', 'DL-4824']);
  });

  it('goes on round to rest when the order goes part way round the lap, as on signing out', async () => {
    const { fixture, pill } = await arriving([order('DL-4823', 10, 40)]);
    await setOff();
    fixture.detectChanges();
    expect(pill.dataset['phase']).toBe('lap');

    fixture.componentRef.setInput('follow', false);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expectAtRest(pill, 1);
    // And stays at rest: the lap's end doesn't set it going again.
    await lapDone();
    fixture.detectChanges();
    expectAtRest(pill, 1);
  });

  it('with reduced motion, goes straight to as far as it has come, even the first time', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce') }));
    const { pill } = await arriving([order('DL-4823', 10, 40)]);

    expect(pill.dataset['phase']).toBe('live');
    expect(turn(pill)).toBeCloseTo(0.25, 2);
    expect(lap(pill)).toBe(0);
  });

  it('rides the dot as far as the order has come, and leads to tracking it', async () => {
    const link = (await shown([order('DL-4823', 10, 40)]))!;

    expect(link.getAttribute('href')).toBe('/track/DL-4823');
    expect(link.getAttribute('aria-label')).toMatch(
      /^Dispatchly · Order #DL-4823 · Arriving at .+ · 25% of the way$/,
    );
    expect(progress(link)).toBeCloseTo(0.25, 2);
    expect(link.textContent!.trim()).toBe('Dispatchly');
  });

  it('averages more than one, and leads to the order page that lists them', async () => {
    const link = (await shown([order('DL-4823', 10, 40), order('DL-4824', 30, 40)]))!;

    expect(link.getAttribute('href')).toBe('/order');
    expect(link.getAttribute('aria-label')).toBe(
      'Dispatchly · 2 orders on the way · 50% of the way, on average',
    );
    expect(progress(link)).toBeCloseTo(0.5, 2);
  });
});
