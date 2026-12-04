import { Location } from '@angular/common';
import { HttpInterceptorFn } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiClient, BEARER, type Api } from '../api/api-client';

export type Role = Api['Role'];
export type Session = Api['Session'];

/** The pages each role works in; the first is where they start after signing in. */
const PAGES: Record<Role, string[]> = {
  Dispatcher: ['/dispatch'],
  Customer: ['/home', '/order', '/track'],
  Rider: ['/rider'],
};

/** An account's session is kept across visits; a demo session only for the tab. */
const ACCOUNT_KEY = 'dispatchly.account';
const DEMO_KEY = 'dispatchly.session';
/** Renew a demo token with less than this left, so a call never goes out on an expiring one. */
export const MARGIN_MS = 60_000;

function stored(storage: Storage, key: string): Session | null {
  try {
    const raw = storage.getItem(key);
    const session = raw ? (JSON.parse(raw) as Session) : null;
    return session && Date.parse(session.expiresAt) > Date.now() ? session : null;
  } catch {
    return null;
  }
}

/**
 * Who is signed in (PLAN.md §3.4): an account, with an email and password or with Google, or one
 * of the demo roles (PLAN.md §1.3) picked on the sign-in page. Tokens last 12 hours. A demo one is
 * renewed before it runs out; an account's runs out, and then it's back to the sign-in page.
 */
@Injectable({ providedIn: 'root' })
export class AuthSession {
  private readonly api = inject(ApiClient);
  private readonly router = inject(Router);
  private pending?: Promise<Session>;

  /** The tab's demo session if it has one, else the account's; no one's at build time (SSG). */
  readonly current = signal<Session | null>(
    typeof sessionStorage === 'undefined'
      ? null
      : (stored(sessionStorage, DEMO_KEY) ?? stored(localStorage, ACCOUNT_KEY)),
  );

  /** Signed in as `role`, with time left. */
  is(role: Role): boolean {
    const session = this.current();
    return session?.role === role && Date.parse(session.expiresAt) > Date.now();
  }

  /** The token for the next call: the session's, a demo one renewed if it's nearly out. */
  async token(): Promise<string> {
    const session = this.current();
    if (session && Date.parse(session.expiresAt) - Date.now() > MARGIN_MS) return session.token;
    if (session?.demo) return (await this.demo(session.role)).token;
    this.expire();
    throw new Error('Not signed in.');
  }

  /** One click into the live demo as `role`, for this tab. */
  demo(role: Role): Promise<Session> {
    this.pending ??= firstValueFrom(this.api.post('/api/v1/auth/demo', { body: { role } }))
      .then((session) => this.keep(session))
      .finally(() => (this.pending = undefined));
    return this.pending;
  }

  async signIn(email: string, password: string): Promise<Session> {
    const body = { email: email.trim(), password };
    return this.keep(await firstValueFrom(this.api.post('/api/v1/auth/login', { body })));
  }

  /** Sign up: customers only, since a rider's account is made by their dispatcher. */
  async register(body: Api['RegisterRequest']): Promise<Session> {
    return this.keep(await firstValueFrom(this.api.post('/api/v1/auth/register', { body })));
  }

  /** Google's OAuth client for the sign-in popup; null when Google sign-in isn't set up. */
  async googleClientId(): Promise<string | null> {
    return (await firstValueFrom(this.api.get('/api/v1/auth/google'))).clientId ?? null;
  }

  /** Signs in with the code from Google's popup. */
  async google(code: string): Promise<Session> {
    const body = { code };
    return this.keep(await firstValueFrom(this.api.post('/api/v1/auth/google', { body })));
  }

  /**
   * Drops the session the server refused or that ran out, and asks to sign in again, coming
   * back to this page after.
   */
  expire(): void {
    if (this.current()?.demo) sessionStorage.removeItem(DEMO_KEY);
    else localStorage.removeItem(ACCOUNT_KEY);
    this.current.set(null);
    void this.router.navigate(['/signin'], { queryParams: { next: this.router.url } });
  }

  /**
   * Signs out of the account and this tab's demo, and goes to the home page in the place of the
   * page signed out of: Back doesn't return to a page that's no longer theirs, or to the landing.
   */
  signOut(): void {
    sessionStorage.removeItem(DEMO_KEY);
    localStorage.removeItem(ACCOUNT_KEY);
    this.current.set(null);
    void this.router.navigateByUrl('/home', { replaceUrl: true });
  }

  private keep(session: Session): Session {
    if (session.demo) {
      sessionStorage.setItem(DEMO_KEY, JSON.stringify(session));
    } else {
      localStorage.setItem(ACCOUNT_KEY, JSON.stringify(session));
      sessionStorage.removeItem(DEMO_KEY);
    }
    this.current.set(session);
    return session;
  }
}

/** Where to go once signed in as `role`: back to `next` if it's one of the role's pages, else their first. */
export function destinationFor(role: Role, next: string | null | undefined): string {
  const pages = PAGES[role];
  const path = next?.split(/[?#]/)[0] ?? '';
  return next && pages.some((page) => path === page || path.startsWith(`${page}/`))
    ? next
    : pages[0]!;
}

/**
 * Where Back onto `url` lands for someone signed in as `role`: there, unless it's the landing page,
 * which hands them on to their own page (see `landing`).
 */
export function backLandsOn(url: string | null, role: Role): string | null {
  return url === '/' ? PAGES[role][0]! : url;
}

/**
 * Back on a customer's page: to the page before when Back lands on one of `from` (how the customer
 * got here), else to the home page, where they start. Call it in an injection context; it returns
 * what Back does.
 */
export function backWithin(from: readonly string[]): () => void {
  const router = inject(Router);
  const location = inject(Location);
  return () => {
    const before = router.lastSuccessfulNavigation()?.previousNavigation?.finalUrl;
    const path = before ? router.serializeUrl(before).split(/[?#]/)[0]! : null;
    const lands = backLandsOn(path, 'Customer');
    if (lands && from.includes(lands)) location.back();
    else void router.navigateByUrl(PAGES.Customer[0]!);
  };
}

/**
 * The page that opened the one being created, by a link or a redirect, while it's still the entry
 * before in the browser's history: not after Back or Forward, and not when the link took its place.
 * Call it while the page is being created.
 */
export function openedFrom(): string | null {
  const router = inject(Router);
  const navigation = router.currentNavigation();
  const before = navigation?.previousNavigation?.finalUrl;
  if (!navigation || !before || navigation.trigger !== 'imperative') return null;
  const { replaceUrl, skipLocationChange } = navigation.extras;
  return replaceUrl || skipLocationChange ? null : router.serializeUrl(before);
}

/**
 * The landing page isn't part of the app: while someone is signed in, Back or Forward onto it goes
 * to their own page instead, which takes its place in the history. So Back never shows it again.
 */
export const landing: CanActivateFn = () => {
  const router = inject(Router);
  const auth = inject(AuthSession);
  const session = auth.current();
  return session && auth.is(session.role) && router.currentNavigation()?.trigger === 'popstate'
    ? router.parseUrl(PAGES[session.role][0]!)
    : true;
};

/** Lets `role` in; anyone else signs in first, and comes back to the page after. */
export function signedInAs(role: Role): CanActivateFn {
  return (_, state) =>
    inject(AuthSession).is(role) ||
    inject(Router).createUrlTree(['/signin'], { queryParams: { next: state.url } });
}

/**
 * Lets in an account, whatever its role. Anyone else signs in first; a demo session, which has no
 * account to change, goes to its own page.
 */
export const signedInAccount: CanActivateFn = () => {
  const auth = inject(AuthSession);
  const router = inject(Router);
  const session = auth.current();
  if (!session || !auth.is(session.role)) return router.parseUrl('/signin');
  return session.demo ? router.parseUrl(PAGES[session.role][0]!) : true;
};

/**
 * Keeps a signed-in account off the sign-in page: it goes to its own page instead, until it signs
 * out. A demo session may come back, to try another role or sign in for real.
 */
export const signedOut: CanActivateFn = (route) => {
  const auth = inject(AuthSession);
  const session = auth.current();
  if (!session || session.demo || !auth.is(session.role)) return true;
  return inject(Router).parseUrl(destinationFor(session.role, route.queryParamMap.get('next')));
};

/** Sends the session's token with every API call, unless the call brings its own (`BEARER`). */
export const authInterceptor: HttpInterceptorFn = (request, next) => {
  const own = request.context.get(BEARER);
  const token = own === undefined ? inject(AuthSession).current()?.token : own;
  return token && request.url.startsWith('/api/')
    ? next(request.clone({ setHeaders: { Authorization: `Bearer ${token}` } }))
    : next(request);
};
