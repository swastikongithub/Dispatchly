import {
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import {
  LucideChevronLeft,
  LucideChevronRight,
  LucideLogOut,
  LucideSettings,
  LucideUserPlus,
} from '@lucide/angular';
import { firstValueFrom } from 'rxjs';
import { API_BEARER, ApiClient } from '../core/api/api-client';
import { AuthSession } from '../core/auth/auth-session';
import { MAX_ADDRESSES, type Address } from '../order/order-flow';
import { Avatar, Button, IconButton, Loader } from '../ui';
import { AddressList } from './address-list';
import { PhoneForm, type Profile } from './phone-form';

/** The menu, or its settings in the same place. */
type View = 'menu' | 'settings';

/**
 * The signed-in account (PLAN.md §5.5, for approval): who it is, a dispatcher's Add rider,
 * Settings and Sign out. Settings open in the menu itself: the name with the phone number and email
 * under it, a customer's phone number and saved addresses, and Sign out. An address opens on the
 * order page's map, where its pin is moved. Built from the avatar, the panel, the sign-in page's
 * field, and the support panel's head and rows. It opens below its avatar and closes on Esc or a
 * click outside.
 */
@Component({
  selector: 'app-account-menu',
  imports: [
    AddressList,
    Avatar,
    Button,
    IconButton,
    Loader,
    LucideChevronLeft,
    LucideChevronRight,
    LucideLogOut,
    LucideSettings,
    LucideUserPlus,
    PhoneForm,
  ],
  // Its own client, so on a page whose calls go as the demo customer it still asks as the visitor.
  providers: [ApiClient, { provide: API_BEARER, useValue: null }],
  template: `
    @if (floating()) {
      <button
        #trigger
        type="button"
        uiIconButton="floating"
        aria-haspopup="dialog"
        [attr.aria-expanded]="open()"
        [attr.aria-label]="label()"
        (click)="toggle()"
      >
        <ui-avatar size="sm" [name]="name()" aria-hidden="true" />
      </button>
    } @else {
      <button
        #trigger
        type="button"
        uiAvatar
        size="button"
        aria-haspopup="dialog"
        [attr.aria-expanded]="open()"
        [attr.aria-label]="label()"
        [name]="name()"
        (click)="toggle()"
      ></button>
    }

    @if (open()) {
      <div
        class="menu ui-panel"
        role="dialog"
        [attr.aria-labelledby]="view() === 'settings' ? 'account-settings-title' : 'account-name'"
      >
        @if (view() === 'settings') {
          <div class="view" animate.enter="view-in">
            <div class="head">
              <button
                #back
                type="button"
                uiIconButton="raised"
                shape="square"
                aria-label="Back to the account menu"
                (click)="showMenu()"
              >
                <svg lucideChevronLeft aria-hidden="true"></svg>
              </button>
              <h2 class="title" id="account-settings-title">Settings</h2>
            </div>

            <div class="who">
              <ui-avatar [name]="name()" aria-hidden="true" />
              <span class="text">
                <span class="name">{{ name() }}</span>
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
                  <span class="sub ui-skeleton">+91 98765 43210</span>
                  <span class="sub ui-skeleton">name@example.com</span>
                }
              </span>
            </div>

            @if (customerAccount() && profile(); as me) {
              <app-phone-form
                class="section"
                fieldId="account-phone"
                [current]="me.phone"
                (saved)="profile.set($event)"
              />
            }

            @if (customerAccount()) {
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
                    <button type="button" uiButton="menu" (click)="loadAddresses()">
                      Try again
                    </button>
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
          </div>
        } @else {
          <div class="view" [animate.enter]="settled() ? 'view-in' : ''">
            <div class="who">
              <ui-avatar [name]="name()" aria-hidden="true" />
              <span class="text">
                <span class="name" id="account-name">{{ name() }}</span>
                @if (demo()) {
                  <span class="sub wrap"
                    >Demo {{ roleLabel() }} · ends when you close this tab</span
                  >
                } @else if (profile(); as profile) {
                  <span class="sub">{{ profile.email }}</span>
                } @else if (failed()) {
                  <span class="sub">Couldn’t load your details.</span>
                } @else {
                  <span class="sub ui-skeleton">name@example.com</span>
                }
              </span>
            </div>

            <ul class="rows">
              @if (dispatcherAccount()) {
                <li>
                  <button type="button" class="row" (click)="add()">
                    <svg lucideUserPlus aria-hidden="true"></svg>Add rider
                  </button>
                </li>
              }
              @if (!demo()) {
                <li>
                  <button #settingsRow type="button" class="row" (click)="showSettings()">
                    <svg lucideSettings aria-hidden="true"></svg>Settings
                    <svg lucideChevronRight class="end" aria-hidden="true"></svg>
                  </button>
                </li>
              }
              <li>
                <button type="button" class="row" (click)="session.signOut()">
                  <svg lucideLogOut aria-hidden="true"></svg>Sign out
                </button>
              </li>
            </ul>
          </div>
        }
      </div>
    }
  `,
  styles: `
    :host {
      position: relative;
      display: inline-flex;
    }
    /* Below its button; on the dashboard, where Support opens: below the top bar, on the right. */
    .menu {
      position: absolute;
      z-index: 3;
      top: calc(100% + var(--spacing-8));
      right: 0;
      width: min(var(--spacing-rider-card-width), 100vw - var(--spacing-dashboard-padding) * 2);
      /* Settings can run longer than the screen: then they scroll in the menu. */
      max-height: calc(
        100dvh - var(--spacing-phone-overlay-inset) * 3 - var(--spacing-floating-button)
      );
      overflow-y: auto;
      overscroll-behavior: contain;
      box-sizing: border-box;
      padding: var(--spacing-16) var(--spacing-12) var(--spacing-12);
      border-radius: var(--radius-panel);
      text-align: left;
      animation: menu-in var(--duration-base) var(--ease-enter);
    }
    :host(.dashboard) {
      position: static;
    }
    :host(.dashboard) .menu {
      top: calc(var(--panel-top) + var(--spacing-12));
      right: var(--spacing-dashboard-padding);
      max-height: calc(
        100dvh - var(--panel-top) - var(--spacing-12) - var(--spacing-dashboard-padding)
      );
    }
    .view {
      display: flex;
      flex-direction: column;
      gap: var(--spacing-14);
    }
    /* Settings open in place of the menu, and the menu comes back the same way. */
    .view-in {
      animation: view-in var(--duration-base) var(--ease-enter);
    }
    @keyframes menu-in {
      from {
        opacity: 0;
        transform: translateY(calc(var(--spacing-8) * -1));
      }
    }
    @keyframes view-in {
      from {
        opacity: 0;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .menu,
      .view-in {
        animation: none;
      }
    }

    /* Settings: the support panel's head. */
    .head {
      display: flex;
      align-items: center;
      gap: var(--spacing-8);
    }
    .title {
      margin: 0;
      font-family: var(--font-display);
      font-size: var(--text-panel-title);
      font-weight: var(--text-panel-title--font-weight);
      letter-spacing: var(--text-panel-title--letter-spacing);
    }

    .who {
      display: flex;
      align-items: center;
      gap: var(--spacing-12);
      padding: 0 var(--spacing-4);
    }
    .text {
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: var(--spacing-2);
    }
    .name {
      font-size: var(--text-body-small);
      font-weight: var(--font-weight-semibold);
      color: var(--ui-text-primary);
    }
    .sub {
      width: fit-content;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: var(--text-meta);
      color: var(--ui-text-secondary);
    }
    /* The demo line is read in full; only an email that doesn't fit is cut. */
    .sub.wrap {
      white-space: normal;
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

    .rows {
      list-style: none;
      margin: 0;
      padding: var(--spacing-8) 0 0;
      border-top: var(--border-width-hairline) solid var(--ui-divider);
    }
    .row {
      display: flex;
      align-items: center;
      gap: var(--spacing-10);
      width: 100%;
      min-height: var(--spacing-min-touch-target);
      padding: 0 var(--spacing-8);
      border: 0;
      border-radius: var(--radius-item);
      background: none;
      color: var(--ui-text-primary);
      font: inherit;
      font-size: var(--text-ui);
      font-weight: var(--font-weight-medium);
      text-decoration: none;
      cursor: pointer;
      transition: background-color var(--duration-fast) var(--ease-standard);
    }
    .row:hover {
      background: var(--ui-raised-hover);
    }
    .row:focus-visible {
      outline: var(--focus-width) solid var(--ui-focus);
      outline-offset: calc(var(--focus-width) * -1);
    }
    .row svg {
      flex: none;
      width: var(--icon-size-18);
      height: var(--icon-size-18);
      color: var(--ui-text-secondary);
    }
    .row .end {
      margin-left: auto;
    }
  `,
  host: {
    '[class.dashboard]': 'dashboard()',
    '(document:pointerdown)': 'pointerDown($event)',
    '(keydown.escape)': 'escape($event)',
  },
})
export class AccountMenu {
  protected readonly session = inject(AuthSession);
  private readonly api = inject(ApiClient);
  private readonly router = inject(Router);
  private readonly host: HTMLElement = inject(ElementRef).nativeElement;
  private readonly injector = inject(Injector);
  // Read as the element: on both buttons `#trigger` would otherwise be the button's directive.
  private readonly trigger = viewChild.required('trigger', { read: ElementRef });
  private readonly backButton = viewChild('back', { read: ElementRef });
  private readonly settingsRow = viewChild('settingsRow', { read: ElementRef });

  /** Over the map (order, tracking): the round floating button; else the top bar's avatar. */
  readonly floating = input(false);
  /** On the dashboard: opens where Support does, from the page's `--panel-top`. */
  readonly dashboard = input(false);
  /** A dispatcher asked to add a rider. */
  readonly addRider = output<void>();

  protected readonly open = signal(false);
  protected readonly view = signal<View>('menu');
  /** Back from settings, the menu fades in as settings did; on opening, the whole menu slides in. */
  protected readonly settled = signal(false);
  protected readonly profile = signal<Profile | null>(null);
  protected readonly failed = signal(false);
  /** A customer's saved addresses: null until they're in. */
  protected readonly addresses = signal<Address[] | null>(null);
  protected readonly addressesFailed = signal(false);
  protected readonly maxAddresses = MAX_ADDRESSES;

  protected readonly name = computed(() => this.session.current()?.name ?? '');
  protected readonly demo = computed(() => this.session.current()?.demo ?? false);
  protected readonly roleLabel = computed(() => this.session.current()?.role.toLowerCase() ?? '');
  protected readonly label = computed(() => `Account: ${this.name()}`);
  protected readonly customerAccount = computed(
    () => !this.demo() && this.session.current()?.role === 'Customer',
  );
  protected readonly dispatcherAccount = computed(
    () => !this.demo() && this.session.current()?.role === 'Dispatcher',
  );

  protected toggle(): void {
    if (this.open()) {
      this.close(true);
      return;
    }
    this.view.set('menu');
    this.settled.set(false);
    this.open.set(true);
    if (!this.demo()) void this.load();
  }

  protected showSettings(): void {
    this.view.set('settings');
    this.settled.set(true);
    if (this.customerAccount()) void this.loadAddresses();
    afterNextRender(() => this.backButton()?.nativeElement.focus(), { injector: this.injector });
  }

  protected showMenu(): void {
    this.view.set('menu');
    afterNextRender(() => this.settingsRow()?.nativeElement.focus(), { injector: this.injector });
  }

  /**
   * An address (or a new one, `null`) opens on the order page's map, to move its pin, rename or
   * delete it. On the order page it takes the place of the step; from anywhere else it's a page on.
   */
  protected openAddress(label: string | null): void {
    this.close(false);
    void this.router.navigate(['/order'], {
      queryParams: label === null ? { add: 1 } : { edit: label },
      replaceUrl: this.router.url.split(/[?#]/)[0] === '/order',
    });
  }

  protected add(): void {
    this.close(false);
    this.addRider.emit();
  }

  protected pointerDown(event: PointerEvent): void {
    if (this.open() && !this.host.contains(event.target as Node | null)) this.close(false);
  }

  protected escape(event: Event): void {
    if (!this.open()) return;
    event.preventDefault();
    // Esc steps back out of settings first.
    if (this.view() === 'settings') this.showMenu();
    else this.close(true);
  }

  protected close(restoreFocus: boolean): void {
    this.open.set(false);
    if (restoreFocus) {
      afterNextRender(() => this.trigger().nativeElement.focus(), { injector: this.injector });
    }
  }

  protected async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.profile.set(await firstValueFrom(this.api.get('/api/v1/me')));
    } catch {
      // Tried again the next time the menu opens.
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
}
