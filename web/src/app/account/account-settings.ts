import { Component, inject, model, output, signal, type OnInit } from '@angular/core';
import { Router } from '@angular/router';
import { LucideLogOut } from '@lucide/angular';
import { firstValueFrom } from 'rxjs';
import { ApiClient } from '../core/api/api-client';
import { AuthSession } from '../core/auth/auth-session';
import { MAX_ADDRESSES, type Address } from '../order/order-flow';
import { Avatar, Button, Loader, Skeleton } from '../ui';
import { AddressList } from './address-list';
import { PhoneForm, type Profile } from './phone-form';

/**
 * An account's settings (PLAN.md §5.5, for approval): the name with the phone number and email
 * under it, a customer's phone number and saved addresses, and Sign out. In the account menu on
 * desktop, and a page of their own on phones (`/settings`). An address opens on the order page's
 * map, where its pin is moved. Built from the avatar, the sign-in page's field, and the support
 * panel's rows.
 */
@Component({
  selector: 'app-account-settings',
  imports: [AddressList, Avatar, Button, Loader, LucideLogOut, PhoneForm, Skeleton],
  template: `
    <div class="who">
      <ui-avatar [name]="name" aria-hidden="true" />
      <span class="text">
        <span class="name">{{ name }}</span>
        @if (profile(); as profile) {
          <span class="sub">{{ profile.phone || 'No phone number yet' }}</span>
          @if (profile.email) {
            <span class="sub">{{ profile.email }}</span>
          }
        } @else if (failed()) {
          <span class="sub">
            Couldn’t load your details.
            <button type="button" class="retry" (click)="load()">Try again</button>
          </span>
        } @else {
          <span class="sub" uiSkeleton>+91 98765 43210</span>
          <span class="sub" uiSkeleton>name@example.com</span>
        }
      </span>
    </div>

    @if (customerAccount && profile(); as me) {
      <app-phone-form
        class="section"
        fieldId="account-phone"
        [current]="me.phone"
        (saved)="profile.set($event)"
      />
    }

    @if (customerAccount) {
      <section class="section addresses" aria-labelledby="account-addresses-title">
        <h3 class="section-title" id="account-addresses-title">Saved addresses</h3>
        @if (addresses(); as addresses) {
          @if (addresses.length === 0) {
            <p class="quiet">No saved addresses yet.</p>
          }
          <app-address-list
            mode="edit"
            label="Saved addresses"
            [addresses]="addresses"
            [canAdd]="addresses.length < maxAddresses"
            (pick)="openAddress($event.label)"
            (add)="openAddress(null)"
          />
        } @else if (addressesFailed()) {
          <p class="quiet" role="alert">
            Couldn’t load your addresses.
            <button type="button" uiButton="menu" (click)="loadAddresses()">Try again</button>
          </p>
        } @else {
          <ui-loader class="addresses-loading" label="Loading your addresses" />
        }
      </section>
    }

    <ul class="rows">
      <li>
        <button type="button" class="row" (click)="session.signOut()">
          <svg lucideLogOut aria-hidden="true"></svg>Sign out
        </button>
      </li>
    </ul>
  `,
  styleUrl: './account.css',
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--spacing-14);
    }
    .retry {
      padding: 0;
      border: 0;
      background: none;
      color: var(--ui-accent-text);
      font: inherit;
      font-weight: var(--font-weight-semibold);
      cursor: pointer;
    }

    /* Each part under a hairline, as the menu's rows are. */
    .section {
      padding: var(--spacing-14) var(--spacing-4) 0;
      border-top: var(--border-width-hairline) solid var(--ui-divider);
    }
    .addresses {
      padding-left: 0;
      padding-right: 0;
    }
    .section-title {
      margin: 0 var(--spacing-4) var(--spacing-4);
      font-size: var(--text-ui);
      font-weight: var(--font-weight-medium);
      color: var(--ui-text-secondary);
    }
    /*
     * The list's rows reach past its edges by their padding, as in the order page's sheet; here
     * they line up with the menu's own rows instead.
     */
    app-address-list {
      margin: 0 var(--spacing-8);
    }
    .quiet {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--spacing-8);
      margin: 0;
      padding: var(--spacing-8) var(--spacing-4);
      font-size: var(--text-ui);
      color: var(--ui-text-secondary);
    }
    .addresses-loading {
      padding: var(--spacing-16) 0;
    }
  `,
})
export class AccountSettings implements OnInit {
  protected readonly session = inject(AuthSession);
  private readonly api = inject(ApiClient);
  private readonly router = inject(Router);

  /** The account's details: the menu passes what it already has, so they don't load again. */
  readonly profile = model<Profile | null>(null);
  /** An address opened on the order page: the menu closes. */
  readonly leave = output<void>();

  /** As they opened: signing out doesn't empty them while the page goes. */
  private readonly account = this.session.current();
  protected readonly name = this.account?.name ?? '';
  protected readonly customerAccount = this.account?.role === 'Customer' && !this.account.demo;
  protected readonly failed = signal(false);
  /** A customer's saved addresses: null until they're in. */
  protected readonly addresses = signal<Address[] | null>(null);
  protected readonly addressesFailed = signal(false);
  protected readonly maxAddresses = MAX_ADDRESSES;

  ngOnInit(): void {
    if (!this.profile()) void this.load();
    if (this.customerAccount) void this.loadAddresses();
  }

  protected async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.profile.set(await firstValueFrom(this.api.get('/api/v1/me')));
    } catch {
      if (!this.profile()) this.failed.set(true);
    }
  }

  protected async loadAddresses(): Promise<void> {
    this.addressesFailed.set(false);
    try {
      this.addresses.set(await firstValueFrom(this.api.get('/api/v1/customer/addresses')));
    } catch {
      if (!this.addresses()) this.addressesFailed.set(true);
    }
  }

  /**
   * An address (or a new one, `null`) opens on the order page's map, to move its pin, rename or
   * delete it. On the order page it takes the place of the step; from anywhere else it's a page on.
   */
  protected openAddress(label: string | null): void {
    this.leave.emit();
    void this.router.navigate(['/order'], {
      queryParams: label === null ? { add: 1 } : { edit: label },
      replaceUrl: this.router.url.split(/[?#]/)[0] === '/order',
    });
  }
}
