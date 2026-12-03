import { Injectable, Injector, inject, type Provider } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API_BEARER, ApiClient } from '../api/api-client';
import { MARGIN_MS, type Session } from './auth-session';

/**
 * The demo customer behind the landing hero's order card and the sign-in page's city: their
 * token follows the demo order without signing the visitor in, so the demo roles stay on the
 * sign-in page and whoever is signed in stays signed in. Provided with `provideDemoCustomer()`.
 */
@Injectable()
export class DemoCustomer {
  private readonly api = inject(ApiClient);
  private session: Session | null = null;
  private pending?: Promise<Session>;

  /** The token held, or null before the first `token()`. */
  held(): string | null {
    return this.session?.token ?? null;
  }

  /** The demo customer's token, renewed when it's nearly out. */
  async token(): Promise<string> {
    if (this.session && Date.parse(this.session.expiresAt) - Date.now() > MARGIN_MS) {
      return this.session.token;
    }
    const body = { role: 'Customer' } as const;
    this.pending ??= firstValueFrom(this.api.post('/api/v1/auth/demo', { body })).finally(
      () => (this.pending = undefined),
    );
    this.session = await this.pending;
    return this.session.token;
  }

  /** Drops the token the server refused; the next `token()` gets a new one. */
  expire(): void {
    this.session = null;
  }
}

/** The demo customer, and an `ApiClient` whose calls carry their token, for one page. */
export function provideDemoCustomer(): Provider[] {
  return [
    DemoCustomer,
    ApiClient,
    {
      provide: API_BEARER,
      // Read at call time: the demo customer's own client is made before they are.
      useFactory: () => {
        const injector = inject(Injector);
        return () => injector.get(DemoCustomer).held();
      },
    },
  ];
}
