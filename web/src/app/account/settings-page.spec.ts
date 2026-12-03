import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { authInterceptor, type Session } from '../core/auth/auth-session';
import type { Address } from '../order/order-flow';
import { SettingsPage } from './settings-page';

@Component({ template: '' })
class Blank {}

const customer: Session = {
  token: 'account-token',
  expiresAt: new Date(Date.now() + 12 * 3_600_000).toISOString(),
  role: 'Customer',
  name: 'Riya Kapoor',
  riderId: null,
  customerId: 7,
  demo: false,
};

const home: Address = {
  label: 'Home',
  address: '14, Sujan Singh Park',
  area: 'Khan Market',
  location: { lat: 28.6009, lng: 77.2276 },
};

describe('SettingsPage', () => {
  let http: HttpTestingController;

  /** Opens each of `urls` in turn, the last being the settings page. */
  async function open(account: Session, ...urls: string[]) {
    localStorage.setItem('dispatchly.account', JSON.stringify(account));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        provideRouter([
          { path: 'settings', component: SettingsPage },
          { path: '**', component: Blank },
        ]),
        provideLocationMocks(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create(urls[0]);
    for (const url of urls.slice(1)) await harness.navigateByUrl(url);
    const el = harness.routeNativeElement!;
    return { harness, el };
  }

  beforeEach(() => localStorage.clear());
  afterEach(() => http.verify());

  it('shows a customer’s settings in their pages’ light colours', async () => {
    const { harness, el } = await open(customer, '/home', '/settings');
    http
      .expectOne('/api/v1/me')
      .flush({ name: 'Riya Kapoor', email: 'riya@example.com', phone: '+91 98765 43210' });
    http.expectOne('/api/v1/customer/addresses').flush([home]);
    await harness.fixture.whenStable();
    harness.detectChanges();

    expect(el.classList).toContain('theme-light');
    expect(el.querySelector('h1')!.textContent!.trim()).toBe('Settings');
    const who = [...el.querySelectorAll('.who .text > span')].map((s) => s.textContent!.trim());
    expect(who).toEqual(['Riya Kapoor', '+91 98765 43210', 'riya@example.com']);
    const rows = [...el.querySelectorAll('app-address-list .row:not(.add) .title')];
    expect(rows.map((r) => r.textContent!.trim())).toEqual(['Home']);
  });

  it('shows a dispatcher’s in the dark, with no addresses', async () => {
    const dispatcher = { ...customer, role: 'Dispatcher' as const, customerId: null };
    const { harness, el } = await open(dispatcher, '/dispatch', '/settings');
    http.expectOne('/api/v1/me').flush({ name: 'Riya Kapoor', email: 'riya@example.com' });
    await harness.fixture.whenStable();
    harness.detectChanges();

    expect(el.classList).toContain('theme-dark');
    expect(el.querySelector('app-address-list')).toBeNull();
    expect(el.querySelector('app-phone-form')).toBeNull();
  });

  it('goes Back the way the person came', async () => {
    const { el } = await open(customer, '/home', '/settings');
    http.expectOne('/api/v1/me').flush({ name: 'Riya Kapoor', phone: null });
    http.expectOne('/api/v1/customer/addresses').flush([]);
    const back = vi.spyOn(TestBed.inject(Location), 'back');

    el.querySelector<HTMLButtonElement>('button[aria-label="Back"]')!.click();

    expect(back).toHaveBeenCalled();
  });

  it('goes to the person’s own page, in its place, when the app opened on it', async () => {
    const { harness, el } = await open(customer, '/settings');
    http.expectOne('/api/v1/me').flush({ name: 'Riya Kapoor', phone: null });
    http.expectOne('/api/v1/customer/addresses').flush([]);
    const replace = vi.spyOn(TestBed.inject(Location), 'replaceState');

    el.querySelector<HTMLButtonElement>('button[aria-label="Back"]')!.click();
    await harness.fixture.whenStable();

    expect(TestBed.inject(Router).url).toBe('/home');
    expect(replace).toHaveBeenCalledWith('/home', '', expect.anything());
  });
});
