import {
  afterNextRender,
  Component,
  computed,
  ElementRef,
  inject,
  Injector,
  input,
  output,
  signal,
} from '@angular/core';
import { LucidePhone, LucideX } from '@lucide/angular';
import { problemOf } from '../core/api/api-client';
import { Avatar, Button, IconButton } from '../ui';
import { callLink, canCancel, firstName, type OrderDetails } from './tracking-flow';
import { TrackingStore } from './tracking-store';

/**
 * - `idle`: the Cancel order button.
 * - `confirming`, `cancelling`, `failed`: "Cancel this order?" with Keep order and Cancel order.
 * - `refused`: the rider picked it up first.
 */
type CancelState = 'idle' | 'confirming' | 'cancelling' | 'failed' | 'refused';

/**
 * Get help (PLAN.md §11.7): the rider's and the restaurant's numbers, each with Call, and Cancel
 * order until pickup. Not in the designs, so it's built from the panel, avatar and buttons only (§5.5). The tracking page
 * places it below its help button, and closes it on Esc or a tap outside.
 */
@Component({
  selector: 'app-tracking-help',
  imports: [Avatar, Button, IconButton, LucidePhone, LucideX],
  template: `
    <div class="head">
      <h2 class="title" id="tracking-help-title">Get help</h2>
      <button type="button" uiIconButton="raised" aria-label="Close help" (click)="closed.emit()">
        <svg lucideX aria-hidden="true"></svg>
      </button>
    </div>
    @if (order(); as order) {
      <ul>
        @if (order.rider?.phone; as phone) {
          <li>
            <ui-avatar [name]="order.rider!.name" size="sm" aria-hidden="true" />
            <span class="who">
              <span class="name">{{ order.rider!.name }}</span>
              <span class="sub">Your rider · {{ phone }}</span>
            </span>
            <a
              uiIconButton="outline"
              [href]="callLink(phone)"
              [attr.aria-label]="'Call ' + riderFirst()"
            >
              <svg lucidePhone aria-hidden="true"></svg>
            </a>
          </li>
        }
        <li>
          <ui-avatar [name]="order.restaurant.name" size="sm" aria-hidden="true" />
          <span class="who">
            <span class="name">{{ order.restaurant.name }}</span>
            <span class="sub">Restaurant · {{ order.restaurant.phone }}</span>
          </span>
          <a
            uiIconButton="outline"
            [href]="callLink(order.restaurant.phone)"
            [attr.aria-label]="'Call ' + order.restaurant.name"
          >
            <svg lucidePhone aria-hidden="true"></svg>
          </a>
        </li>
        @if (canCancel(order) || cancelState() === 'refused') {
          <li class="cancel">
            @switch (cancelState()) {
              @case ('idle') {
                <button type="button" uiButton="secondary" data-cancel (click)="confirmCancel()">
                  Cancel order
                </button>
              }
              @case ('refused') {
                <p class="sub" role="alert" tabindex="-1" data-refused>
                  It’s already been picked up, so it can’t be cancelled now.
                </p>
              }
              @default {
                <span class="name" id="tracking-cancel-title">Cancel this order?</span>
                @if (cancelState() === 'failed') {
                  <p class="sub" role="alert">Couldn’t cancel. Try again.</p>
                }
                <div class="actions" role="group" aria-labelledby="tracking-cancel-title">
                  <button type="button" uiButton="secondary" data-keep (click)="keepOrder()">
                    Keep order
                  </button>
                  <button
                    type="button"
                    uiButton="primary"
                    [loading]="cancelState() === 'cancelling'"
                    (click)="cancel()"
                  >
                    Cancel order
                  </button>
                </div>
              }
            }
          </li>
        }
      </ul>
    } @else {
      <p class="lead">
        @if (notFound()) {
          There’s no order #{{ code() }} to get help with.
        } @else {
          Your rider’s and the restaurant’s numbers show here once your order loads.
        }
      </p>
    }
  `,
  host: {
    class: 'ui-panel',
    role: 'dialog',
    'aria-labelledby': 'tracking-help-title',
  },
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--spacing-12);
      padding: var(--spacing-18);
      background: var(--ui-surface);
      border-radius: var(--radius-panel);
      box-shadow: var(--ui-floating-shadow);
      animation: drop-in var(--duration-base) var(--ease-enter);
    }
    .head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--spacing-12);
    }
    .title {
      margin: 0;
      font-size: var(--text-spec);
      font-weight: var(--font-weight-semibold);
    }
    .lead {
      margin: 0;
      font-size: var(--text-meta);
      color: var(--ui-text-secondary);
    }
    ul {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    li {
      display: flex;
      align-items: center;
      gap: var(--spacing-10);
      padding: var(--spacing-8) 0;
      border-bottom: var(--border-width-hairline) solid var(--ui-divider);
    }
    li:last-child {
      border-bottom: 0;
      padding-bottom: 0;
    }
    .who {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
    }
    .name {
      font-size: var(--text-ui);
      font-weight: var(--font-weight-semibold);
    }
    .sub {
      margin: 0;
      font-size: var(--text-meta);
      color: var(--ui-text-secondary);
      font-variant-numeric: tabular-nums;
    }
    .cancel {
      flex-direction: column;
      align-items: stretch;
      gap: var(--spacing-8);
      padding-top: var(--spacing-12);
    }
    .actions {
      display: flex;
      gap: var(--spacing-8);
    }
    .actions > * {
      flex: 1;
    }
    @keyframes drop-in {
      from {
        opacity: 0;
        transform: translateY(calc(var(--spacing-8) * -1));
      }
    }
    @media (prefers-reduced-motion: reduce) {
      :host {
        animation: none;
      }
    }
  `,
})
export class TrackingHelp {
  /** The order, once it has loaded. */
  readonly order = input.required<OrderDetails | null>();
  /** The order code from the link, for when there's no such order. */
  readonly code = input.required<string>();
  readonly notFound = input(false);
  readonly closed = output<void>();

  private readonly store = inject(TrackingStore);
  private readonly host: HTMLElement = inject(ElementRef).nativeElement;
  private readonly injector = inject(Injector);

  protected readonly callLink = callLink;
  protected readonly canCancel = canCancel;
  protected readonly cancelState = signal<CancelState>('idle');
  protected readonly riderFirst = computed(() => firstName(this.order()?.rider?.name ?? ''));

  protected confirmCancel(): void {
    this.cancelState.set('confirming');
    this.focusAfterRender('[data-keep]');
  }

  protected keepOrder(): void {
    this.cancelState.set('idle');
    this.focusAfterRender('[data-cancel]');
  }

  /** Once it's cancelled, help closes: the sheet says so, and there's no one left to call. */
  protected async cancel(): Promise<void> {
    if (this.cancelState() === 'cancelling') return;
    this.cancelState.set('cancelling');
    try {
      await this.store.cancel();
      this.closed.emit();
    } catch (error) {
      if (problemOf(error)?.code === 'order_not_cancellable') {
        this.cancelState.set('refused');
        this.focusAfterRender('[data-refused]');
      } else {
        this.cancelState.set('failed');
      }
    }
  }

  private focusAfterRender(selector: string): void {
    afterNextRender(() => this.host.querySelector<HTMLElement>(selector)?.focus(), {
      injector: this.injector,
    });
  }
}
