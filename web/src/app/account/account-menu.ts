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
import { tokens } from '../tokens';
import { Avatar, IconButton, Skeleton, initials } from '../ui';
import { AccountSettings } from './account-settings';
import { type Profile } from './phone-form';

/** The menu, or its settings in the same place. */
type View = 'menu' | 'settings';

/**
 * Phones and tablets, where the pages are a sheet under the map: Settings is a page of its own
 * there, not the menu grown long.
 */
const SETTINGS_PAGE = `(max-width: ${parseFloat(tokens.layout.breakpoints.dashboardDrawer) - 1}px)`;

/**
 * The signed-in account (PLAN.md §5.5, for approval): who it is, a dispatcher's Add rider,
 * Settings and Sign out. On desktop, Settings (`AccountSettings`) open in the menu itself; on
 * phones they're a page of their own, `/settings`. Built from the avatar, the panel, and the
 * support panel's head and rows. It opens below its avatar and closes on Esc or a click outside.
 */
@Component({
  selector: 'app-account-menu',
  imports: [
    AccountSettings,
    Avatar,
    IconButton,
    Skeleton,
    LucideChevronLeft,
    LucideChevronRight,
    LucideLogOut,
    LucideSettings,
    LucideUserPlus,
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

            <app-account-settings [(profile)]="profile" (leave)="close(false)" />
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
                  <span class="sub" uiSkeleton>name@example.com</span>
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
  styleUrl: './account.css',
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

    /* The demo line is read in full; only an email that doesn't fit is cut. */
    .sub.wrap {
      white-space: normal;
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

  protected readonly name = computed(() => this.session.current()?.name ?? '');
  protected readonly demo = computed(() => this.session.current()?.demo ?? false);
  protected readonly roleLabel = computed(() => this.session.current()?.role.toLowerCase() ?? '');
  /** Starts with the initials the button shows, so saying them works with voice control (WCAG 2.5.3). */
  protected readonly label = computed(() => `${initials(this.name())}, Account: ${this.name()}`);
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
    if (matchMedia(SETTINGS_PAGE).matches) {
      this.close(false);
      void this.router.navigateByUrl('/settings');
      return;
    }
    this.view.set('settings');
    this.settled.set(true);
    afterNextRender(() => this.backButton()?.nativeElement.focus(), { injector: this.injector });
  }

  protected showMenu(): void {
    this.view.set('menu');
    afterNextRender(() => this.settingsRow()?.nativeElement.focus(), { injector: this.injector });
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
}
