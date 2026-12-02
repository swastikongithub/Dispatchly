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
import { LucideLogOut, LucideUserPlus } from '@lucide/angular';
import { firstValueFrom } from 'rxjs';
import { API_BEARER, ApiClient, problemOf } from '../core/api/api-client';
import { AuthSession } from '../core/auth/auth-session';
import { isPhone, serverError } from '../auth/auth-form';
import { Avatar, Button, IconButton } from '../ui';

/**
 * The signed-in account (PLAN.md §5.5, for approval): who it is, a customer's phone number, a
 * dispatcher's Add rider, and Sign out. Built from the avatar, the panel, the sign-in page's field
 * and the support panel's rows. It opens below its avatar and closes on Esc or a click outside.
 */
@Component({
  selector: 'app-account-menu',
  imports: [Avatar, Button, IconButton, LucideLogOut, LucideUserPlus],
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
      <div #menu class="menu ui-panel" role="dialog" aria-labelledby="account-name">
        <div class="who">
          <ui-avatar [name]="name()" aria-hidden="true" />
          <span class="text">
            <span class="name" id="account-name">{{ name() }}</span>
            @if (demo()) {
              <span class="sub wrap">Demo {{ roleLabel() }} · ends when you close this tab</span>
            } @else if (profile(); as profile) {
              <span class="sub">{{ profile.email }}</span>
            } @else if (failed()) {
              <span class="sub">Couldn’t load your details.</span>
            } @else {
              <span class="sub ui-skeleton">name@example.com</span>
            }
          </span>
        </div>

        @if (customerAccount() && !failed()) {
          <form class="phone themed" novalidate (submit)="savePhone($event)">
            <label for="account-phone">Phone number</label>
            <div class="control" [class.ui-skeleton]="!profile()">
              <input
                #phoneField
                id="account-phone"
                type="tel"
                inputmode="tel"
                autocomplete="tel"
                [value]="phone()"
                [disabled]="!profile()"
                [attr.aria-invalid]="phoneError() ? true : null"
                aria-describedby="account-phone-message"
                (input)="phone.set(phoneField.value); phoneError.set(null); saved.set(false)"
              />
            </div>
            <p
              id="account-phone-message"
              class="message"
              [class.error]="!!phoneError()"
              aria-live="polite"
            >
              @if (phoneError(); as error) {
                {{ error }}
              } @else if (saved()) {
                Saved. Your rider can call you on it.
              } @else {
                You’ll need it to order, so your rider can call you.
              }
            </p>
            <button
              uiButton="secondary"
              type="submit"
              class="save"
              [loading]="saving()"
              [unavailable]="!changed()"
            >
              {{ saving() ? 'Saving…' : 'Save number' }}
            </button>
          </form>
        }

        <ul class="rows">
          @if (dispatcherAccount()) {
            <li>
              <button type="button" class="row" (click)="add()">
                <svg lucideUserPlus aria-hidden="true"></svg>Add rider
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
  `,
  styleUrl: '../auth/auth-fields.css',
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
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      gap: var(--spacing-14);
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
    }
    @keyframes menu-in {
      from {
        opacity: 0;
        transform: translateY(calc(var(--spacing-8) * -1));
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .menu {
        animation: none;
      }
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
    .phone {
      padding: var(--spacing-14) var(--spacing-4) 0;
      border-top: var(--border-width-hairline) solid var(--ui-divider);
    }
    .save {
      width: 100%;
      margin-top: var(--spacing-12);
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
      width: var(--icon-size-18);
      height: var(--icon-size-18);
      color: var(--ui-text-secondary);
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
  private readonly host: HTMLElement = inject(ElementRef).nativeElement;
  private readonly injector = inject(Injector);
  // Read as the element: on both buttons `#trigger` would otherwise be the button's directive.
  private readonly trigger = viewChild.required('trigger', { read: ElementRef });

  /** Over the map (order, tracking): the round floating button; else the top bar's avatar. */
  readonly floating = input(false);
  /** On the dashboard: opens where Support does, from the page's `--panel-top`. */
  readonly dashboard = input(false);
  /** A dispatcher asked to add a rider. */
  readonly addRider = output<void>();

  protected readonly open = signal(false);
  protected readonly profile = signal<{ email: string | null; phone: string | null } | null>(null);
  protected readonly phone = signal('');
  protected readonly phoneError = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly saved = signal(false);
  protected readonly failed = signal(false);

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
  protected readonly changed = computed(
    () => this.phone().trim() !== (this.profile()?.phone ?? '') && !!this.phone().trim(),
  );

  protected toggle(): void {
    if (this.open()) {
      this.close(true);
      return;
    }
    this.open.set(true);
    if (!this.demo()) void this.load();
  }

  protected add(): void {
    this.close(false);
    this.addRider.emit();
  }

  protected async savePhone(event: Event): Promise<void> {
    event.preventDefault();
    if (this.saving() || !this.changed()) return;
    if (!isPhone(this.phone())) {
      this.phoneError.set('Enter a 10-digit mobile number.');
      return;
    }
    this.saving.set(true);
    try {
      const body = { phone: this.phone().trim() };
      const profile = await firstValueFrom(this.api.patch('/api/v1/me', { body }));
      this.profile.set(profile);
      this.phone.set(profile.phone ?? '');
      this.saved.set(true);
    } catch (error) {
      this.phoneError.set(serverError(problemOf(error)?.code));
    } finally {
      this.saving.set(false);
    }
  }

  protected pointerDown(event: PointerEvent): void {
    if (this.open() && !this.host.contains(event.target as Node | null)) this.close(false);
  }

  protected escape(event: Event): void {
    if (!this.open()) return;
    event.preventDefault();
    this.close(true);
  }

  private close(restoreFocus: boolean): void {
    this.open.set(false);
    this.phoneError.set(null);
    this.saved.set(false);
    if (restoreFocus) {
      afterNextRender(() => this.trigger().nativeElement.focus(), { injector: this.injector });
    }
  }

  private async load(): Promise<void> {
    this.failed.set(false);
    try {
      const profile = await firstValueFrom(this.api.get('/api/v1/me'));
      this.profile.set(profile);
      this.phone.set(profile.phone ?? '');
    } catch {
      // Tried again the next time the menu opens.
      if (!this.profile()) this.failed.set(true);
    }
  }
}
