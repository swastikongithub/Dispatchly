import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { authInterceptor, type Session } from '../core/auth/auth-session';
import type { LiveOrder } from '../order/order-flow';
import { OrderProgress } from './order-progress';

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

  afterEach(() => http.verify());

  /** Follows the customer's orders, which are `orders`. */
  async function followed(orders: LiveOrder[]) {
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
  const shown = async (orders: LiveOrder[]) => (await followed(orders)).pill;

  /** The logo at rest: the dot at the top, leading nowhere, read as the name. */
  function expectAtRest(pill: HTMLAnchorElement) {
    expect(pill.hasAttribute('href')).toBe(false);
    expect(pill.hasAttribute('aria-label')).toBe(false);
    expect(pill.hasAttribute('title')).toBe(false);
    expect(Number(pill.style.getPropertyValue('--progress'))).toBe(0);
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

    expectAtRest(pill);
  });

  it('rides the dot as far as the order has come, and leads to tracking it', async () => {
    const link = (await shown([order('DL-4823', 10, 40)]))!;

    expect(link.getAttribute('href')).toBe('/track/DL-4823');
    expect(link.getAttribute('aria-label')).toMatch(
      /^Order #DL-4823 · Arriving at .+ · 25% of the way$/,
    );
    expect(Number(link.style.getPropertyValue('--progress'))).toBeCloseTo(0.25, 2);
    expect(link.textContent!.trim()).toBe('Dispatchly');
  });

  it('averages more than one, and leads to the order page that lists them', async () => {
    const link = (await shown([order('DL-4823', 10, 40), order('DL-4824', 30, 40)]))!;

    expect(link.getAttribute('href')).toBe('/order');
    expect(link.getAttribute('aria-label')).toBe(
      '2 orders on the way · 50% of the way, on average',
    );
    expect(Number(link.style.getPropertyValue('--progress'))).toBeCloseTo(0.5, 2);
  });
});
