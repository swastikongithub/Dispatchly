import {
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { API_BEARER, ApiClient } from '../core/api/api-client';
import { ordersProgress, ordersProgressLabel, type LiveOrder } from '../order/order-flow';
import { tokens } from '../tokens';
import { ms, prefersReducedMotion } from '../ui/motion';

/** How often the orders are asked for again: one delivered leaves the mark. */
const REFRESH_MS = 30_000;
const TICK_MS = 1_000;
/** How long the dot takes back up to the top before it sets off round. */
const SET_OFF_MS = ms(tokens.motion.duration.base);

const { ring, dot } = tokens.brand.mark;
/** Where the logo's dot sits, as a turn of the ring from the top: up and to the right. */
const LOGO_TURN = Math.atan2(dot.cx - ring.cx, ring.cy - dot.cy) / (2 * Math.PI);

/** The logo as everywhere else; the dot back at the top, setting off; riding round with an order. */
type Phase = 'rest' | 'start' | 'live';

/**
 * The home page's logo and progress mark (PLAN.md §5.5): the brand mark and wordmark in a floating
 * pill, always shown. With no order on the way it's the logo as everywhere else, and leads nowhere.
 * When a signed-in customer's order is coming, the dot goes back up to the top and rides round the
 * ring as far as the order has come, the ring filling orange behind it, so it reads as the order's
 * progress; it leads to tracking the order. With more than one, the dot shows their average and it
 * leads to the order page that lists them. When none is left, the orange fades and the dot goes
 * round to its place in the logo again.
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
      [attr.data-phase]="phase()"
      [style.--turn]="turn()"
      [style.--progress]="phase() === 'live' ? progress() : 0"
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
    /* At rest the orange fades, and only then lets go of the way it had come. */
    .pill[data-phase='rest'] .come {
      opacity: 0;
      transition:
        opacity var(--duration-base) var(--ease-standard),
        stroke-dasharray 0s linear var(--duration-base);
    }
    .dot {
      fill: var(--ui-accent);
      stroke: var(--ui-surface-floating);
      transform: rotate(calc(var(--turn) * 1turn));
      transition: transform var(--duration-progress) var(--ease-standard);
    }
    /* Back up to the top, quickly, before setting off round. */
    .pill[data-phase='start'] .dot {
      transition-duration: var(--duration-base);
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
  private readonly underWay = computed(() => this.orders().length > 0);

  /** How far they've come; with none left, as far as they had, while the dot goes round to rest. */
  protected readonly progress = linkedSignal<{ orders: LiveOrder[]; now: number }, number>({
    source: () => ({ orders: this.orders(), now: this.now() }),
    computation: ({ orders, now }, previous) =>
      orders.length ? ordersProgress(orders, now) : (previous?.value ?? 0),
  });
  protected readonly phase = signal<Phase>('rest');
  /** Whole turns gone round, so the dot can go on round, forwards, to the logo's place. */
  private readonly laps = signal(0);
  /** Where the dot is, as turns of the ring from the top. */
  protected readonly turn = computed(() => {
    const laps = this.laps();
    switch (this.phase()) {
      case 'rest':
        return laps + LOGO_TURN;
      case 'start':
        return laps;
      case 'live':
        return laps + this.progress();
    }
  });
  protected readonly label = computed(() =>
    this.orders().length ? ordersProgressLabel(this.orders(), this.progress()) : null,
  );
  /** Tracking the order, or the order page listing them; the logo at rest leads nowhere. */
  protected readonly link = computed(() => {
    const orders = this.orders();
    if (orders.length === 0) return null;
    return orders.length === 1 ? ['/track', orders[0].code] : ['/order'];
  });

  protected readonly ring = ring;
  protected readonly dot = dot;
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

    // An order under way: back up to the top, then round. None left: round to the logo's place.
    effect((onCleanup) => {
      const underWay = this.underWay();
      untracked(() => {
        const phase = this.phase();
        if (underWay && phase === 'rest') {
          if (prefersReducedMotion()) {
            this.phase.set('live');
            return;
          }
          this.phase.set('start');
          const setOff = setTimeout(() => this.phase.set('live'), SET_OFF_MS);
          onCleanup(() => clearTimeout(setOff));
        } else if (!underWay && phase !== 'rest') {
          // The nearer way: back, or on round past the top.
          if (phase === 'live' && this.progress() > LOGO_TURN + 0.5) this.laps.update((n) => n + 1);
          this.phase.set('rest');
        }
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
