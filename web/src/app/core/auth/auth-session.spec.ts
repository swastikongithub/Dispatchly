import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, convertToParamMap, provideRouter, type UrlTree } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiClient } from '../api/api-client';
import {
  AuthSession,
  authInterceptor,
  backWithin,
  destinationFor,
  signedInAs,
  signedOut,
  type Session,
} from './auth-session';
import { DemoCustomer, provideDemoCustomer } from './demo-customer';

@Component({ template: '' })
class Blank {}

const HOUR = 3_600_000;

function session(change: Partial<Session> = {}): Session {
  return {
    token: 'account-token',
    expiresAt: new Date(Date.now() + 12 * HOUR).toISOString(),
    role: 'Customer',
    name: 'Rahul Mehta',
    riderId: null,
    customerId: 7,
    demo: false,
    ...change,
  };
}

describe('AuthSession', () => {
  let http: HttpTestingController;

  function setup(): AuthSession {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        provideRouter([{ path: '**', component: Blank }]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    return TestBed.inject(AuthSession);
  }

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => http.verify());

  it('keeps an account across visits and a demo only for the tab', async () => {
    const auth = setup();
    const signingIn = auth.signIn(' rahul@example.com ', 'a long password');
    const login = http.expectOne('/api/v1/auth/login');
    expect(login.request.body).toEqual({ email: 'rahul@example.com', password: 'a long password' });
    login.flush(session());
    await signingIn;
    expect(JSON.parse(localStorage.getItem('dispatchly.account')!).token).toBe('account-token');

    const demo = auth.demo('Dispatcher');
    http
      .expectOne('/api/v1/auth/demo')
      .flush(session({ token: 'demo-token', role: 'Dispatcher', customerId: null, demo: true }));
    await demo;
    expect(auth.is('Dispatcher')).toBe(true);
    expect(JSON.parse(sessionStorage.getItem('dispatchly.session')!).token).toBe('demo-token');
    // The account is still there for the next visit.
    expect(localStorage.getItem('dispatchly.account')).not.toBeNull();
  });

  it('starts from the tab’s demo, else the account, and never from one that ran out', () => {
    localStorage.setItem('dispatchly.account', JSON.stringify(session()));
    sessionStorage.setItem(
      'dispatchly.session',
      JSON.stringify(session({ token: 'old', demo: true, expiresAt: new Date(0).toISOString() })),
    );

    expect(setup().current()?.token).toBe('account-token');
  });

  it('renews a demo token that is nearly out', async () => {
    const soon = new Date(Date.now() + 30_000).toISOString();
    sessionStorage.setItem(
      'dispatchly.session',
      JSON.stringify(session({ token: 'old', role: 'Rider', demo: true, expiresAt: soon })),
    );
    const auth = setup();

    const token = auth.token();
    const renew = http.expectOne('/api/v1/auth/demo');
    expect(renew.request.body).toEqual({ role: 'Rider' });
    renew.flush(session({ token: 'new', role: 'Rider', demo: true }));
    expect(await token).toBe('new');
  });

  it('sends whoever ran out back to sign in, to come back after', async () => {
    const auth = setup();
    await TestBed.inject(Router).navigateByUrl('/dispatch');

    await expect(auth.token()).rejects.toThrow();
    await vi.waitFor(() => expect(TestBed.inject(Router).url).toBe('/signin?next=%2Fdispatch'));
  });

  it('signs out of the account and the tab’s demo, to the home page', async () => {
    localStorage.setItem('dispatchly.account', JSON.stringify(session()));
    sessionStorage.setItem('dispatchly.session', JSON.stringify(session({ demo: true })));
    const auth = setup();
    await TestBed.inject(Router).navigateByUrl('/order');

    auth.signOut();

    expect(auth.current()).toBeNull();
    expect(localStorage.getItem('dispatchly.account')).toBeNull();
    expect(sessionStorage.getItem('dispatchly.session')).toBeNull();
    await vi.waitFor(() => expect(TestBed.inject(Router).url).toBe('/home'));
  });

  it('lets only the role in, and sends anyone else to sign in first', () => {
    localStorage.setItem('dispatchly.account', JSON.stringify(session()));
    setup();
    const guard = (role: 'Customer' | 'Dispatcher') =>
      TestBed.runInInjectionContext(() =>
        signedInAs(role)({} as never, { url: '/dispatch' } as never),
      );

    expect(guard('Customer')).toBe(true);
    expect(TestBed.inject(Router).serializeUrl(guard('Dispatcher') as UrlTree)).toBe(
      '/signin?next=%2Fdispatch',
    );
  });

  it('keeps a signed-in account off the sign-in page, but lets a demo or no one in', () => {
    const guard = (next?: string) =>
      TestBed.runInInjectionContext(() =>
        signedOut({ queryParamMap: convertToParamMap(next ? { next } : {}) } as never, {} as never),
      );
    const url = (tree: unknown) => TestBed.inject(Router).serializeUrl(tree as UrlTree);

    sessionStorage.setItem('dispatchly.session', JSON.stringify(session({ demo: true })));
    setup();
    expect(guard()).toBe(true);

    sessionStorage.clear();
    localStorage.setItem('dispatchly.account', JSON.stringify(session()));
    TestBed.resetTestingModule();
    setup();
    expect(url(guard())).toBe('/home');
    expect(url(guard('/track/DL-4823'))).toBe('/track/DL-4823');
    expect(url(guard('/dispatch'))).toBe('/home');

    localStorage.clear();
    TestBed.resetTestingModule();
    setup();
    expect(guard()).toBe(true);
  });

  it('sends the token, except where a page brings its own', async () => {
    localStorage.setItem('dispatchly.account', JSON.stringify(session()));
    setup();
    void firstValueFrom(TestBed.inject(HttpClient).get('/api/v1/me'));
    expect(http.expectOne('/api/v1/me').request.headers.get('Authorization')).toBe(
      'Bearer account-token',
    );

    // The landing page follows the demo order as the demo customer, not as the visitor.
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
        provideDemoCustomer(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const demo = TestBed.inject(DemoCustomer);
    const token = demo.token();
    const signIn = http.expectOne('/api/v1/auth/demo');
    expect(signIn.request.headers.has('Authorization')).toBe(false);
    signIn.flush(session({ token: 'demo-customer', demo: true }));
    await token;
    void firstValueFrom(
      TestBed.inject(ApiClient).get('/api/v1/restaurants', { query: { near: '28.6,77.2' } }),
    );
    expect(
      http.expectOne((r) => r.url === '/api/v1/restaurants').request.headers.get('Authorization'),
    ).toBe('Bearer demo-customer');
  });
});

describe('destinationFor', () => {
  it('goes back to the page that asked when it is the role’s, else to where the role starts', () => {
    expect(destinationFor('Customer', '/track/DL-4823')).toBe('/track/DL-4823');
    expect(destinationFor('Dispatcher', '/dispatch?order=DL-4810')).toBe('/dispatch?order=DL-4810');
    expect(destinationFor('Rider', '/dispatch')).toBe('/rider');
    expect(destinationFor('Customer', '/order?restaurant=7')).toBe('/order?restaurant=7');
    expect(destinationFor('Customer', undefined)).toBe('/home');
    expect(destinationFor('Dispatcher', '/dispatcher-evil')).toBe('/dispatch');
    expect(destinationFor('Customer', 'https://example.com/order')).toBe('/home');
  });
});

describe('backWithin', () => {
  let router: Router;
  let location: Location;

  async function visit(...urls: string[]): Promise<() => void> {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: '', component: Blank },
          { path: 'home', component: Blank },
          { path: 'order', component: Blank },
          { path: 'track/:code', component: Blank },
        ]),
        provideLocationMocks(),
      ],
    });
    router = TestBed.inject(Router);
    location = TestBed.inject(Location);
    for (const url of urls) await router.navigateByUrl(url);
    return TestBed.runInInjectionContext(() => backWithin(['/home', '/order']));
  }

  it('goes back to the page of the app the customer came from', async () => {
    const back = await visit('/home', '/order?restaurant=7', '/track/DL-4823');
    const leave = vi.spyOn(location, 'back');

    back();

    expect(leave).toHaveBeenCalled();
    expect(location.path()).toBe('/order?restaurant=7');
  });

  it('goes to the home page from the landing page, never back to it', async () => {
    const back = await visit('/', '/track/DL-4823');
    const leave = vi.spyOn(location, 'back');

    back();

    expect(leave).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(router.url).toBe('/home'));
  });

  it('goes to the home page when the link was opened on its own', async () => {
    const back = await visit('/track/DL-4823');

    back();

    await vi.waitFor(() => expect(router.url).toBe('/home'));
  });
});
