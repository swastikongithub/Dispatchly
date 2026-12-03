import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { API_BEARER, ApiClient } from '../core/api/api-client';
import { ordersProgress, ordersProgressLabel, type LiveOrder } from '../order/order-flow';
import { tokens } from '../tokens';

/** How often the orders are asked for again: one delivered leaves the mark. */
const REFRESH_MS = 30_000;
const TICK_MS = 1_000;

/**
 * The home page's logo and progress mark (PLAN.md §5.5): the brand mark and wordmark in a floating
 * pill, always shown. While a signed-in customer's order is coming, its orange dot rides the ring
 * from the top as far as the order has come, the ring orange behind it, and it leads to tracking
 * the order; with more than one, the dot shows their average and it leads to the order page that
 * lists them. With none, it's the logo at rest, the dot at the top, and leads nowhere.
 */
@Component({
  selector: 'app-order-progress',
  imports: [RouterLink],
  // The signed-in customer's own orders, not the home page's demo customer's.
  providers: [ApiClient, { provide: API_BEARER, useValue: null }],
  template: `
    <a
      class="pill"
      [class.mark-only]="markOnly()"
      [routerLink]="link()"
      [attr.aria-label]="label()"
      [attr.title]="label()"
      [style.--progress]="progress()"
    >
      <svg class="mark" [attr.viewBox]="viewBox" aria-hidden="true">
        <circle
          [attr.cx]="ring.cx"
          [attr.cy]="ring.cy"
          [attr.r]="ring.r"
          [attr.stroke-width]="ring.stroke"
          fill="none"
          stroke="currentColor"
        />
        <circle
          class="come"
          [attr.cx]="ring.cx"
          [attr.cy]="ring.cy"
          [attr.r]="ring.r"
          [attr.stroke-width]="ring.stroke"
          pathLength="1"
          fill="none"
        />
        <circle
          class="dot"
          [attr.cx]="ring.cx"
          [attr.cy]="ring.cy - ring.r"
          [attr.r]="dot.r"
          [attr.stroke-width]="dot.stroke"
        />
      </svg>
      <span class="name">Dispatchly</span>
    </a>
  `,
  styles: `
    :host {
      display: flex;
    }
    :host([hidden]) {
      display: none;
    }
    /* Home's Sign in pill: as tall as the floating buttons beside it. */
    .pill {
      box-sizing: border-box;
      height: var(--spacing-floating-button);
      display: inline-flex;
      align-items: center;
      gap: var(--brand-gap-landing-header);
      padding: 0 var(--spacing-16) 0 var(--spacing-8);
      background: var(--ui-surface-floating);
      border-radius: var(--radius-pill);
      box-shadow: var(--ui-floating-shadow);
      color: var(--ui-text-primary);
      text-decoration: none;
      white-space: nowrap;
      transition: transform var(--duration-instant) var(--ease-standard);
    }
    /*
     * Beside a wider button on a narrow phone: the mark alone, round as the floating buttons, as
     * the dashboard's logo is there. The name stays for screen readers.
     */
    .pill.mark-only {
      width: var(--spacing-floating-button);
      padding: 0;
      justify-content: center;
    }
    .mark-only .name {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
    .pill[href]:active {
      transform: scale(var(--scale-press));
    }
    /* The logo at rest: nothing to press. */
    .pill:not([href]) {
      cursor: default;
    }
    /* The loader's mark, at its size in place of a list. */
    .mark {
      flex: none;
      width: var(--spacing-28);
      height: var(--spacing-28);
      overflow: visible;
    }
    .come,
    .dot {
      transform-box: view-box;
      transform-origin: 50% 50%;
    }
    /* The way come so far, from the top, clockwise. */
    .come {
      stroke: var(--ui-accent);
      stroke-dasharray: var(--progress) 1;
      transform: rotate(-0.25turn);
      transition: stroke-dasharray var(--duration-progress) var(--ease-standard);
    }
    .dot {
      fill: var(--ui-accent);
      stroke: var(--ui-surface-floating);
      transform: rotate(calc(var(--progress) * 1turn));
      transition: transform var(--duration-progress) var(--ease-standard);
    }
    .name {
      font-family: var(--font-display);
      font-weight: var(--font-weight-bold);
      font-size: var(--brand-wordmark-size-dashboard);
      letter-spacing: var(--tracking-wordmark);
    }
    @media (prefers-reduced-motion: reduce) {
      .come,
      .dot {
        transition: none;
      }
    }
  `,
})
export class OrderProgress {
  private readonly api = inject(ApiClient);

  /** A signed-in customer: their orders are followed. Anyone else sees the logo at rest. */
  readonly follow = input(false);
  /** The mark without the name, where the top bar is short of room. */
  readonly markOnly = input(false);

  protected readonly orders = signal<LiveOrder[]>([]);
  private readonly now = signal(Date.now());

  protected readonly progress = computed(() => ordersProgress(this.orders(), this.now()));
  protected readonly label = computed(() =>
    this.orders().length ? ordersProgressLabel(this.orders(), this.progress()) : null,
  );
  /** Tracking the order, or the order page listing them; the logo at rest leads nowhere. */
  protected readonly link = computed(() => {
    const orders = this.orders();
    if (orders.length === 0) return null;
    return orders.length === 1 ? ['/track', orders[0].code] : ['/order'];
  });

  protected readonly ring = tokens.brand.mark.ring;
  protected readonly dot = tokens.brand.mark.dot;
  protected readonly viewBox = `0 0 ${tokens.brand.mark.viewBox} ${tokens.brand.mark.viewBox}`;

  constructor() {
    // Followed while signed in as a customer; signing out puts the logo at rest.
    effect((onCleanup) => {
      if (!this.follow()) {
        this.orders.set([]);
        return;
      }
      untracked(() => void this.load());
      const tick = setInterval(() => this.now.set(Date.now()), TICK_MS);
      const refresh = setInterval(() => void this.load(), REFRESH_MS);
      onCleanup(() => {
        clearInterval(tick);
        clearInterval(refresh);
      });
    });
  }

  /** A failed call keeps what's shown; the next one tries again. */
  private async load(): Promise<void> {
    try {
      const orders = await firstValueFrom(this.api.get('/api/v1/customer/orders'));
      if (this.follow()) this.orders.set(orders);
    } catch {
      // Shown as it was.
    }
  }
}
