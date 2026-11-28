import {
  afterNextRender,
  Component,
  computed,
  effect,
  input,
  output,
  untracked,
  viewChild,
} from '@angular/core';
import { LucideChevronLeft } from '@lucide/angular';
import type { SupportMessage, SupportThread } from '../core/support/support-thread';
import { clockTime } from '../dispatch/queue';
import { Chat, IconButton, type ChatLine } from '../ui';

/** Who wrote each message, as the rider sees it. Customers write in their own chat, not here. */
const AUTHORS: Record<SupportMessage['sender'], string> = {
  Rider: 'You',
  Dispatcher: 'Dispatch',
  Automatic: 'Automatic reply',
  Customer: 'Customer',
};

/**
 * Report a problem with this order (PLAN.md §5.5): the rider's chat with dispatch about it, apart
 * from the customer's. Not in the designs, so it's built from the panel, the icon button and the
 * chat only, as the tracking page's chat with support is. It floats over the task, below the top
 * bar and down to the bottom (`wide`: over the desktop panel), so the map stays as it was; Back or
 * Esc returns to the task.
 */
@Component({
  selector: 'app-rider-chat',
  imports: [Chat, IconButton, LucideChevronLeft],
  template: `
    <div class="head">
      <button
        type="button"
        uiIconButton="raised"
        aria-label="Back to the order"
        (click)="closed.emit()"
      >
        <svg lucideChevronLeft aria-hidden="true"></svg>
      </button>
      <div>
        <h2 class="title" id="rider-chat-title">Chat with dispatch</h2>
        <p class="sub">Order #{{ thread().code }}</p>
      </div>
    </div>
    <ui-chat
      class="chat"
      label="Messages with dispatch"
      empty="Tell dispatch what’s wrong with this order. A dispatcher will reply here."
      [lines]="lines()"
      [state]="thread().phase()"
      [send]="send"
      (retry)="thread().load()"
    />
  `,
  host: {
    class: 'ui-panel',
    role: 'dialog',
    'aria-labelledby': 'rider-chat-title',
    '[class.wide]': 'wide()',
    '(document:keydown.escape)': 'closed.emit()',
  },
  styles: `
    :host {
      position: absolute;
      z-index: 3;
      top: calc(var(--top-bar-bottom, 0px) + var(--spacing-12));
      left: var(--spacing-phone-overlay-inset);
      right: var(--spacing-phone-overlay-inset);
      bottom: var(--spacing-phone-overlay-inset);
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      gap: var(--spacing-12);
      padding: var(--spacing-18);
      /* Opaque: the task is right under it. */
      background: var(--ui-surface);
      border-radius: var(--radius-panel);
      box-shadow: var(--ui-floating-shadow);
      animation: drop-in var(--duration-base) var(--ease-enter);
    }
    :host(.wide) {
      right: auto;
      width: var(--spacing-tracking-desktop-sheet-width);
    }
    .head {
      display: flex;
      align-items: center;
      gap: var(--spacing-12);
    }
    .title {
      margin: 0;
      font-size: var(--text-spec);
      font-weight: var(--font-weight-semibold);
    }
    .sub {
      margin: 0;
      font-size: var(--text-meta);
      color: var(--ui-text-secondary);
      font-variant-numeric: tabular-nums;
    }
    .chat {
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
export class RiderChat {
  /** The chat about the rider's current order. */
  readonly thread = input.required<SupportThread>();
  /** Over the desktop panel rather than across the phone. */
  readonly wide = input(false);
  readonly closed = output<void>();

  private readonly chat = viewChild.required(Chat);
  protected readonly lines = computed<ChatLine[]>(() =>
    this.thread()
      .messages()
      .map((m) => ({
        id: m.id,
        mine: m.sender === 'Rider',
        author: AUTHORS[m.sender],
        time: clockTime(m.at),
        body: m.body,
      })),
  );
  protected readonly send = (body: string) => this.thread().send(body);

  constructor() {
    // Opening the chat reads it again, so nothing sent while it was closed is missed.
    effect(() => {
      const thread = this.thread();
      untracked(() => void thread.load());
    });
    afterNextRender(() => this.chat().focus());
  }
}
