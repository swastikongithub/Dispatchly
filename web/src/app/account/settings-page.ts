import { Location } from '@angular/common';
import { Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { LucideChevronLeft } from '@lucide/angular';
import { AuthSession, destinationFor } from '../core/auth/auth-session';
import { IconButton } from '../ui';
import { AccountSettings } from './account-settings';

/**
 * Settings as a page of their own, `/settings` (PLAN.md §5.5, for approval): on phones the account
 * menu opens them here rather than growing long. The menu's settings head and parts on the menu's
 * surface, in the theme of the person's own pages: light for a customer, else dark.
 */
@Component({
  selector: 'app-settings-page',
  imports: [AccountSettings, IconButton, LucideChevronLeft],
  template: `
    <main class="page">
      <div class="head">
        <button
          type="button"
          uiIconButton="raised"
          shape="square"
          aria-label="Back"
          (click)="back()"
        >
          <svg lucideChevronLeft aria-hidden="true"></svg>
        </button>
        <h1 class="title">Settings</h1>
      </div>

      <app-account-settings />
    </main>
  `,
  styleUrl: './account.css',
  styles: `
    :host {
      display: block;
      min-height: 100dvh;
      background: var(--ui-surface);
      color: var(--ui-text-primary);
    }
    /* The menu's column, from the screen's edges as the map pages' buttons are. */
    .page {
      display: flex;
      flex-direction: column;
      gap: var(--spacing-14);
      box-sizing: border-box;
      max-width: var(--spacing-tracking-desktop-sheet-width);
      margin: 0 auto;
      padding: var(--spacing-phone-overlay-inset);
      animation: page-in var(--duration-base) var(--ease-enter);
    }
    @keyframes page-in {
      from {
        opacity: 0;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .page {
        animation: none;
      }
    }
  `,
  host: { '[class.theme-light]': 'light', '[class.theme-dark]': '!light' },
})
export class SettingsPage {
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  /** As the page opened: signing out doesn't change its colours while it goes. */
  private readonly role = inject(AuthSession).current()?.role ?? 'Customer';
  protected readonly light = this.role === 'Customer';

  /** Back the way they came, or to their own page when the app opened here. */
  protected back(): void {
    if (this.router.lastSuccessfulNavigation()?.previousNavigation) this.location.back();
    else void this.router.navigateByUrl(destinationFor(this.role, null), { replaceUrl: true });
  }
}
