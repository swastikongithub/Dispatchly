import {
  afterNextRender,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  model,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { LucideChevronLeft, LucideMessageCircle, LucidePhone, LucideX } from '@lucide/angular';
import { problemOf } from '../core/api/api-client';
import type { SupportMessage, SupportThread } from '../core/support/support-thread';
import { clockTime } from '../dispatch/queue';
import { Avatar, Button, Chat, IconButton, type ChatLine } from '../ui';
import { callLink, canCancel, firstName, type OrderDetails } from './tracking-flow';
import { TrackingStore } from './tracking-store';

/**
 * - `idle`: the Cancel order button.
 * - `confirming`, `cancelling`, `failed`: "Cancel this order?" with Keep order and Cancel order.
 * - `refused`: the rider picked it up first.
 */
type CancelState = 'idle' | 'confirming' | 'cancelling' | 'failed' | 'refused';

/** Who wrote each message, as the customer sees it. Riders write in their own chat, not here. */
const AUTHORS: Record<SupportMessage['sender'], string> = {
  Customer: 'You',
  Dispatcher: 'Support',
  Automatic: 'Automatic reply',
  Rider: 'Your rider',
};

/**
 * Get help (PLAN.md §11.7): the rider's and the restaurant's numbers, each with Call, a chat with
 * support, and Cancel order until pickup. Not in the designs, so it's built from the panel, avatar,
 * buttons and chat only (§5.5). The tracking page places it below its help button, and closes it
 * on Esc or a tap outside. The chat opens in the same panel, which then runs to the bottom.
 */
@Component({
  selector: 'app-tracking-help',
  imports: [
    Avatar,
    Button,
    Chat,
    IconButton,
    LucideChevronLeft,
    LucideMessageCircle,
    LucidePhone,
    LucideX,
  ],
  template: `
    <div class="head">
      @if (view() === 'chat') {
        <button type="button" uiIconButton="raised" aria-label="Back to help" (click)="showHelp()">
          <svg lucideChevronLeft aria-hidden="true"></svg>
        </button>
      }
      <h2 class="title" id="tracking-help-title">
        {{ view() === 'chat' ? 'Chat with support' : 'Get help' }}
      </h2>
      <button type="button" uiIconButton="raised" aria-label="Close help" (click)="closed.emit()">
        <svg lucideX aria-hidden="true"></svg>
      </button>
    </div>
    @if (view() === 'chat') {
      <ui-chat
        class="chat"
        label="Messages with support"
        empty="Write to us about this order. A dispatcher will reply here."
        [lines]="lines()"
        [state]="thread().phase()"
        [send]="send"
        (retry)="thread().load()"
      />
    } @else if (order(); as order) {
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
        <li>
          <ui-avatar name="Dispatchly Support" size="sm" aria-hidden="true" />
          <span class="who">
            <span class="name">Dispatchly support</span>
            <span class="sub">Chat with a dispatcher</span>
          </span>
          <button
            type="button"
            uiIconButton="outline"
            aria-label="Chat with support"
            data-chat
            (click)="showChat()"
          >
            <svg lucideMessageCircle aria-hidden="true"></svg>
          </button>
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
    '[class.chatting]': "view() === 'chat'",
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
      flex: 1;
      margin: 0;
      font-size: var(--text-spec);
      font-weight: var(--font-weight-semibold);
    }
    .chat {
      flex: 1;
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
  /** The order's support chat. */
  readonly thread = input.required<SupportThread>();
  /** The help list, or the chat with support in its place. */
  readonly view = model<'help' | 'chat'>('help');
  readonly closed = output<void>();

  private readonly store = inject(TrackingStore);
  private readonly host: HTMLElement = inject(ElementRef).nativeElement;
  private readonly injector = inject(Injector);

  protected readonly callLink = callLink;
  protected readonly canCancel = canCancel;
  protected readonly cancelState = signal<CancelState>('idle');
  protected readonly riderFirst = computed(() => firstName(this.order()?.rider?.name ?? ''));
  protected readonly lines = computed<ChatLine[]>(() =>
    this.thread()
      .messages()
      .map((m) => ({
        id: m.id,
        mine: m.sender === 'Customer',
        author: AUTHORS[m.sender],
        time: clockTime(m.at),
        body: m.body,
      })),
  );
  protected readonly send = (body: string) => this.thread().send(body);
  private readonly chat = viewChild(Chat);

  constructor() {
    // Opening the chat reads it again, so nothing sent while it was closed is missed.
    effect(() => {
      if (this.view() === 'chat') untracked(() => void this.thread().load());
    });
  }

  protected showChat(): void {
    this.view.set('chat');
    afterNextRender(() => this.chat()?.focus(), { injector: this.injector });
  }

  protected showHelp(): void {
    this.view.set('help');
    this.focusAfterRender('[data-chat]');
  }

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
