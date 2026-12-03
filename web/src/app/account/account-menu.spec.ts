import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { authInterceptor, type Session } from '../core/auth/auth-session';
import type { Address } from '../order/order-flow';
import { AccountMenu } from './account-menu';

@Component({ template: '' })
class Blank {}

@Component({
  imports: [AccountMenu],
  template: `<app-account-menu [floating]="true" />`,
})
class Host {}

const session: Session = {
  token: 'account-token',
  expiresAt: new Date(Date.now() + 12 * 3_600_000).toISOString(),
  role: 'Customer',
  name: 'Riya Kapoor',
  riderId: null,
  customerId: 7,
  demo: false,
};

const addresses: Address[] = [
  {
    label: 'Home',
    address: '14, Sujan Singh Park',
    area: 'Khan Market',
    location: { lat: 28.6009, lng: 77.2276 },
  },
  {
    label: 'Work',
    address: 'B-14, Lajpat Nagar II',
    area: 'Lajpat Nagar II',
    location: { lat: 28.5677, lng: 77.2433 },
  },
];

describe('AccountMenu', () => {
  let http: HttpTestingController;
  /** Whether the screen is a phone's (jsdom has no media queries). */
  let phone = false;

  beforeEach(() => {
    phone = false;
    vi.stubGlobal('matchMedia', () => ({ matches: phone }));
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('dispatchly.account', JSON.stringify(session));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        provideRouter([{ path: '**', component: Blank }]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    vi.unstubAllGlobals();
  });

  async function openMenu() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const button = (text: string) =>
      [...el.querySelectorAll<HTMLButtonElement>('app-account-menu button')].find(
        (b) => b.textContent!.trim() === text,
      )!;
    el.querySelector<HTMLButtonElement>('button[aria-haspopup]')!.click();
    fixture.detectChanges();
    http
      .expectOne('/api/v1/me')
      .flush({ name: 'Riya Kapoor', email: 'riya@example.com', phone: '+91 98765 43210' });
    await fixture.whenStable();
    return { fixture, el, button };
  }

  async function openSettings() {
    const { fixture, el, button } = await openMenu();
    button('Settings').click();
    fixture.detectChanges();
    http.expectOne('/api/v1/customer/addresses').flush(addresses);
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, el };
  }

  it('opens the settings in the menu: the phone number under the name, and the addresses', async () => {
    const { el } = await openSettings();

    expect(el.querySelector('#account-settings-title')!.textContent!.trim()).toBe('Settings');
    const who = [...el.querySelectorAll('.who .text > span')].map((s) => s.textContent!.trim());
    expect(who).toEqual(['Riya Kapoor', '+91 98765 43210', 'riya@example.com']);
    const rows = [...el.querySelectorAll('app-address-list .row:not(.add) .title')];
    expect(rows.map((r) => r.textContent!.trim())).toEqual(['Home', 'Work']);
    expect(TestBed.inject(Router).url).toBe('/');
  });

  it('opens the settings as a page of their own on a phone, and closes', async () => {
    phone = true;
    const { fixture, el, button } = await openMenu();

    button('Settings').click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(TestBed.inject(Router).url).toBe('/settings');
    expect(el.querySelector('.menu')).toBeNull();
  });

  it('steps back to the menu on Esc', async () => {
    const { fixture, el } = await openSettings();

    el.querySelector('.menu')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    fixture.detectChanges();
    expect(el.querySelector('#account-settings-title')).toBeNull();
    expect(el.querySelector('#account-name')!.textContent!.trim()).toBe('Riya Kapoor');
  });

  it('opens an address on the order page’s map, or a new one, and closes', async () => {
    const { fixture, el } = await openSettings();

    [...el.querySelectorAll<HTMLButtonElement>('app-address-list .row')]
      .find((r) => r.textContent!.includes('Work'))!
      .click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(TestBed.inject(Router).url).toBe('/order?edit=Work');
    expect(el.querySelector('.menu')).toBeNull();
  });
});
