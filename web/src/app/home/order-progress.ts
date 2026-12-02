import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { API_BEARER, ApiClient } from '../core/api/api-client';
import { ordersProgress, ordersProgressLabel, type LiveOrder } from '../order/order-flow';
import { tokens } from '../tokens';

/** How often the orders are asked for again: one delivered leaves the mark. */
const REFRESH_MS = 30_000;
const TICK_MS = 1_000;

/**
 * The home page's progress mark (PLAN.md §5.5, for approval): the brand mark and wordmark in a
 * floating pill, its orange dot riding the ring from the top as the signed-in customer's order
 * comes, the ring orange behind it. With more than one order, the dot shows their average. It
 * leads to tracking the order, or to the order page that lists them. Nothing shows without one.
 */
@Component({
  selector: 'app-order-progress',
  imports: [RouterLink],
  // The signed-in customer's own orders, not the home page's demo customer's.
  providers: [ApiClient, { provide: API_BEARER, useValue: null }],
  template: `
    @if (orders().length) {
      <a
        class="pill"
        animate.enter="progress-in"
        [routerLink]="link()"
        [attr.aria-label]="label()"
        [title]="label()"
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
    }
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
    .pill:active {
      transform: scale(var(--scale-press));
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
    .progress-in {
      animation: progress-in var(--duration-base) var(--ease-enter);
    }
    @keyframes progress-in {
      from {
        opacity: 0;
        transform: translateY(calc(var(--spacing-8) * -1));
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .come,
      .dot {
        transition: none;
      }
      .progress-in {
        animation: none;
      }
    }
  `,
})
export class OrderProgress {
  private readonly api = inject(ApiClient);

  protected readonly orders = signal<LiveOrder[]>([]);
  private readonly now = signal(Date.now());

  protected readonly progress = computed(() => ordersProgress(this.orders(), this.now()));
  protected readonly label = computed(() => ordersProgressLabel(this.orders(), this.progress()));
  protected readonly link = computed(() => {
    const orders = this.orders();
    return orders.length === 1 ? ['/track', orders[0].code] : ['/order'];
  });

  protected readonly ring = tokens.brand.mark.ring;
  protected readonly dot = tokens.brand.mark.dot;
  protected readonly viewBox = `0 0 ${tokens.brand.mark.viewBox} ${tokens.brand.mark.viewBox}`;

  constructor() {
    void this.load();
    const tick = setInterval(() => this.now.set(Date.now()), TICK_MS);
    const refresh = setInterval(() => void this.load(), REFRESH_MS);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(tick);
      clearInterval(refresh);
    });
  }

  /** A failed call keeps what's shown; the next one tries again. */
  private async load(): Promise<void> {
    try {
      this.orders.set(await firstValueFrom(this.api.get('/api/v1/customer/orders')));
    } catch {
      // Shown as it was.
    }
  }
}
