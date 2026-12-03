import { Component, computed, inject, input, output } from '@angular/core';
import { AccountMenu } from '../account/account-menu';
import { Roll, Skeleton } from '../ui';
import { earnedLabel, earningsLine } from './rider-flow';
import { RiderStore } from './rider-store';

/**
 * The rider app's top bar (designs/html/rider.html): today's earnings, where "+₹48" stands in for
 * "Today" for a moment after a delivery as the total rolls up, and the Online switch, whose thumb
 * slides over 160 ms (PLAN.md §5.4).
 */
@Component({
  selector: 'app-rider-top-bar',
  imports: [AccountMenu, Roll, Skeleton],
  template: `
    <div class="earnings">
      @if (earned(); as earned) {
        <span class="today earned">{{ earned }}</span>
      } @else {
        <span class="today">Today</span>
      }
      @if (store.self()) {
        <span class="amount"><ui-roll [value]="earnings()" /></span>
      } @else {
        <span class="amount" uiSkeleton>₹0 · 0 trips</span>
      }
    </div>
    <div class="end">
      <button
        type="button"
        role="switch"
        class="online"
        [attr.aria-checked]="online()"
        [attr.aria-busy]="switching() || !store.self() || null"
        [disabled]="!store.self()"
        (click)="toggled.emit()"
      >
        Online
        <!-- Unknown until the day loads: an empty track, then the thumb where it belongs, not sliding there. -->
        <span class="toggle" aria-hidden="true" [uiSkeleton]="!store.self()">
          @if (store.self()) {
            <span class="thumb"></span>
          }
        </span>
      </button>
      <app-account-menu [floating]="true" />
    </div>
  `,
  styles: `
    :host {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: var(--spacing-8);
      pointer-events: none;
    }
    /* The switch and (§5.5, for approval) the account, which signs the rider out. */
    .end {
      display: flex;
      align-items: center;
      gap: var(--spacing-8);
    }
    app-account-menu {
      pointer-events: auto;
    }
    .earnings,
    .online {
      pointer-events: auto;
      background: var(--ui-surface-floating);
      border: var(--border-width-hairline) solid var(--ui-floating-border);
    }
    .earnings {
      display: flex;
      flex-direction: column;
      border-radius: var(--radius-card-small);
      padding: var(--spacing-8) var(--spacing-14);
      font-variant-numeric: tabular-nums;
    }
    .today {
      font-size: var(--text-caption);
      color: var(--ui-text-secondary);
    }
    .amount {
      font-size: var(--text-body-small);
      font-weight: var(--font-weight-semibold);
    }
    .earned {
      color: var(--ui-accent-text);
      font-weight: var(--font-weight-bold);
      animation: earned-in var(--duration-panel) var(--ease-enter);
    }
    @keyframes earned-in {
      from {
        opacity: 0;
        transform: translateY(var(--spacing-4));
      }
    }
    .online {
      display: flex;
      align-items: center;
      gap: var(--spacing-10);
      border-radius: var(--radius-pill);
      padding: var(--spacing-8) var(--spacing-8) var(--spacing-8) var(--spacing-16);
      color: var(--ui-text-primary);
      font: inherit;
      font-size: var(--text-body-small);
      font-weight: var(--font-weight-semibold);
      cursor: pointer;
    }
    .online:focus-visible {
      outline: var(--focus-width) solid var(--ui-focus);
      outline-offset: var(--focus-offset);
    }
    .online:disabled,
    .online[aria-busy='true'] {
      cursor: progress;
    }
    .toggle {
      position: relative;
      width: var(--spacing-toggle-track-width);
      height: var(--spacing-toggle-track-height);
      border-radius: var(--radius-pill);
      background: var(--ui-track);
      transition: background-color var(--duration-fast) var(--ease-standard);
    }
    .thumb {
      position: absolute;
      top: var(--spacing-toggle-thumb-inset);
      left: var(--spacing-toggle-thumb-inset);
      width: var(--spacing-toggle-thumb);
      height: var(--spacing-toggle-thumb);
      border-radius: var(--radius-circle);
      background: var(--color-light-surface);
      transition: transform var(--duration-fast) var(--ease-standard);
    }
    [aria-checked='true'] .toggle {
      background: var(--ui-accent);
    }
    [aria-checked='true'] .thumb {
      transform: translateX(
        calc(
          var(--spacing-toggle-track-width) - var(--spacing-toggle-thumb) - var(
              --spacing-toggle-thumb-inset
            ) *
            2
        )
      );
    }
    @media (prefers-reduced-motion: reduce) {
      .toggle,
      .thumb {
        transition: none;
      }
      .earned {
        animation: none;
      }
    }
  `,
})
export class RiderTopBar {
  protected readonly store = inject(RiderStore);
  /** The switch's request is out. */
  readonly switching = input(false);
  readonly toggled = output();

  protected readonly online = computed(
    () => (this.store.self()?.status ?? 'Offline') !== 'Offline',
  );
  protected readonly earnings = computed(() => {
    const self = this.store.self();
    return self ? earningsLine(self) : '';
  });
  protected readonly earned = computed(() => {
    const earned = this.store.earned();
    return earned ? earnedLabel(earned.paise) : null;
  });
}
