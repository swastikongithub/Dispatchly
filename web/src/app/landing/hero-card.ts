import { Component, computed, inject } from '@angular/core';
import { clockTime, etaMinutes } from '../dispatch/queue';
import { progressOf, STEPS } from '../tracking/tracking-flow';
import { TrackingStore } from '../tracking/tracking-store';
import { Roll, SegmentedProgress } from '../ui';
import { heroSentence } from './landing-flow';

/**
 * The hero's white tracking card (design `landing.png`): the demo customer's order as it happens,
 * from the tracking store. Delivered, it says so for a moment before the next order takes its
 * place (§5.5: the design shows the order on its way only).
 */
@Component({
  selector: 'app-hero-card',
  imports: [Roll, SegmentedProgress],
  template: `
    @if (order(); as o) {
      <div class="card" animate.enter="card-in" animate.leave="card-out">
        <p class="top">
          <span>Order #{{ o.code }}</span>
          <span class="time">{{ time() }}</span>
        </p>
        <p class="eta">
          @if (delivered()) {
            <span class="value">Delivered</span>
          } @else {
            <span class="label">Arriving in</span>
            <span class="value minutes"><ui-roll [value]="eta()" /></span>
          }
        </p>
        <ui-segmented-progress
          class="progress"
          compact
          label="Order progress"
          [steps]="steps"
          [current]="progress().current"
          [partial]="progress().partial"
        />
        <p class="sentence">{{ sentence() }}</p>
      </div>
    }
  `,
  styles: `
    :host {
      display: block;
      width: var(--spacing-landing-hero-tracking-card-width);
      max-width: 100%;
      /* A white card on the dark map, in the design's light text and track colours. */
      --ui-accent: var(--color-accent-orange);
      --ui-track: var(--color-light-track);
      --ui-text-primary: var(--color-light-text-primary);
      --ui-text-secondary: var(--color-light-text-secondary);
    }
    .card {
      box-sizing: border-box;
      background: var(--color-light-surface);
      color: var(--color-light-text-primary);
      border-radius: var(--radius-card);
      padding: var(--spacing-16) var(--spacing-18);
      box-shadow: var(--shadow-card-on-dark);
      text-align: left;
    }
    p {
      margin: 0;
    }
    .top {
      display: flex;
      justify-content: space-between;
      gap: var(--spacing-8);
      font-size: var(--text-meta);
      color: var(--color-light-text-secondary);
    }
    .time {
      font-variant-numeric: tabular-nums;
    }
    .eta {
      display: flex;
      align-items: baseline;
      gap: var(--spacing-8);
      margin-top: var(--spacing-6);
    }
    .label {
      font-size: var(--text-ui);
      color: var(--color-light-text-secondary);
    }
    .value {
      font-family: var(--font-display);
      font-size: var(--text-card-eta);
      font-weight: var(--text-card-eta--font-weight);
      letter-spacing: var(--text-card-eta--letter-spacing);
      font-variant-numeric: tabular-nums;
    }
    /* "Track a demo order" morphs it into the tracking page's ETA (PLAN.md §6.1, ui/eta.ts). */
    .minutes {
      view-transition-name: eta;
    }
    .progress {
      margin-top: var(--spacing-12);
    }
    .sentence {
      margin-top: var(--spacing-10);
      font-size: var(--text-meta);
      color: var(--color-light-text-secondary);
    }
    .card-in {
      animation: card-in var(--duration-panel) var(--ease-enter);
    }
    .card-out {
      animation: card-out var(--duration-base) var(--ease-exit) forwards;
    }
    @keyframes card-in {
      from {
        opacity: 0;
        transform: translateY(var(--spacing-12));
      }
    }
    @keyframes card-out {
      to {
        opacity: 0;
      }
    }
  `,
})
export class HeroCard {
  private readonly tracking = inject(TrackingStore);

  protected readonly steps = STEPS;
  /** A cancelled order leaves the card empty until the next one. */
  protected readonly order = computed(() => {
    const order = this.tracking.order();
    return order?.status === 'Cancelled' ? null : order;
  });
  protected readonly delivered = computed(() => this.order()?.status === 'Delivered');
  protected readonly time = computed(() => {
    const order = this.order()!;
    return clockTime(order.deliveredAt ?? order.estimatedDeliveryAt);
  });
  protected readonly eta = computed(
    () => `${etaMinutes(this.order()!.estimatedDeliveryAt, this.tracking.now())} min`,
  );
  protected readonly progress = computed(() =>
    progressOf(this.order()!, this.tracking.remaining()),
  );
  protected readonly sentence = computed(() =>
    heroSentence(this.order()!, this.tracking.remaining(), this.tracking.street()),
  );
}
