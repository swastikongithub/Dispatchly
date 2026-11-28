import { NgTemplateOutlet } from '@angular/common';
import {
  afterNextRender,
  Component,
  computed,
  ElementRef,
  inject,
  Injector,
  output,
  viewChild,
} from '@angular/core';
import { LucideChevronLeft, LucideX } from '@lucide/angular';
import type { SupportChat, SupportMessage } from '../core/support/support-thread';
import { firstName } from '../tracking/tracking-flow';
import { Button, Chat, Chip, IconButton, type ChatLine } from '../ui';
import { DispatchStore } from './dispatch-store';
import { clockTime } from './queue';
import { SupportInbox } from './support-inbox';

/** Who wrote a message, as dispatchers see it. */
function authorOf(message: SupportMessage, customerName: string): string {
  switch (message.sender) {
    case 'Customer':
      return firstName(customerName);
    case 'Dispatcher':
      return 'Dispatch';
    default:
      return 'Automatic reply';
  }
}

/**
 * Support (PLAN.md §5.5): customers' chats, newest first, and the one being answered. Not in the
 * designs, so it's built from the panel, the order rows' type and spacing, the chip and the chat
 * only. It opens below its top-bar button and closes on Esc or a click outside.
 */
@Component({
  selector: 'app-support-panel',
  imports: [Button, Chat, Chip, IconButton, LucideChevronLeft, LucideX, NgTemplateOutlet],
  template: `
    @if (inbox.open(); as thread) {
      <div class="head">
        <button
          type="button"
          uiIconButton="raised"
          shape="square"
          aria-label="Back to support"
          (click)="back()"
        >
          <svg lucideChevronLeft aria-hidden="true"></svg>
        </button>
        <h2 class="title" id="support-title">{{ chat()?.customerName ?? '#' + thread.code }}</h2>
        <ng-container *ngTemplateOutlet="close" />
      </div>
      <p class="context">
        <span class="where">#{{ thread.code }} · {{ chat()?.restaurantName }}</span>
        @if (inQueue()) {
          <button type="button" uiButton="menu" (click)="show.emit(thread.code)">
            Show on map
          </button>
        }
      </p>
      <ui-chat
        class="chat"
        placeholder="Write a reply"
        empty="No messages yet."
        [label]="'Messages with ' + (chat()?.customerName ?? 'the customer')"
        [lines]="lines()"
        [state]="thread.phase()"
        [send]="send"
        (retry)="thread.load()"
      />
    } @else {
      <div class="head">
        <h2 class="title" id="support-title">
          Support
          @if (inbox.phase() === 'ready') {
            <span class="count">{{ inbox.waiting() }} need a reply</span>
          }
        </h2>
        <ng-container *ngTemplateOutlet="close" />
      </div>
      @switch (inbox.phase()) {
        @case ('loading') {
          <ul class="rows" aria-hidden="true">
            @for (row of skeletonRows; track row) {
              <li class="row-item">
                <span class="row">
                  <span class="line"><span class="ui-skeleton">Customer name</span></span>
                  <span class="ui-skeleton">#DL-0000 · Restaurant</span>
                  <span class="ui-skeleton">The latest message</span>
                </span>
              </li>
            }
          </ul>
        }
        @case ('failed') {
          <p class="notice" role="alert">
            Couldn’t load the chats.
            <button type="button" uiButton="menu" (click)="inbox.load()">Try again</button>
          </p>
        }
        @default {
          <ul class="rows" aria-label="Chats">
            @for (chat of inbox.chats(); track chat.code) {
              <li class="row-item">
                <button type="button" class="row" [attr.data-code]="chat.code" (click)="open(chat)">
                  <span class="line">
                    <span class="name">{{ chat.customerName }}</span>
                    <span class="time">{{ time(chat) }}</span>
                  </span>
                  <span class="line">
                    <span class="where">#{{ chat.code }} · {{ chat.restaurantName }}</span>
                    @if (chat.awaitingReply) {
                      <ui-chip tone="needs-rider">Needs reply</ui-chip>
                    }
                  </span>
                  <span class="preview">{{ preview(chat) }}</span>
                </button>
              </li>
            } @empty {
              <li class="notice">No messages from customers yet.</li>
            }
          </ul>
        }
      }
    }
    <ng-template #close>
      <button
        type="button"
        uiIconButton="raised"
        shape="square"
        aria-label="Close support"
        (click)="closed.emit()"
      >
        <svg lucideX aria-hidden="true"></svg>
      </button>
    </ng-template>
  `,
  host: {
    class: 'ui-panel',
    role: 'dialog',
    'aria-labelledby': 'support-title',
    '[class.chatting]': '!!inbox.open()',
  },
  styles: `
    /* Below the dashboard's top bar (--panel-top), on the right, over the rider card. */
    :host {
      position: absolute;
      z-index: 2;
      top: calc(var(--panel-top) + var(--spacing-12));
      right: var(--spacing-dashboard-padding);
      width: min(var(--spacing-rider-card-width), 100% - var(--spacing-dashboard-padding) * 2);
      max-height: calc(
        100% - var(--panel-top) - var(--spacing-12) - var(--spacing-dashboard-padding)
      );
      border-radius: var(--radius-panel);
      animation: support-in var(--duration-base) var(--ease-enter);
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      gap: var(--spacing-10);
      min-height: 0;
      padding: var(--spacing-16) var(--spacing-12) var(--spacing-12);
    }
    /* Reading a chat, it runs to the bottom. */
    :host(.chatting) {
      bottom: var(--spacing-dashboard-padding);
    }
    @keyframes support-in {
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
    .head {
      display: flex;
      align-items: center;
      gap: var(--spacing-8);
      padding: 0 var(--spacing-4);
    }
    .title {
      flex: 1;
      min-width: 0;
      margin: 0;
      font-family: var(--font-display);
      font-size: var(--text-panel-title);
      font-weight: var(--text-panel-title--font-weight);
      letter-spacing: var(--text-panel-title--letter-spacing);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .count {
      font-family: var(--font-text);
      font-size: var(--text-ui);
      font-weight: var(--font-weight-medium);
      letter-spacing: normal;
      color: var(--ui-text-secondary);
      font-variant-numeric: tabular-nums;
    }
    .context {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--spacing-8);
      margin: 0;
      padding: 0 var(--spacing-4);
    }
    .chat {
      flex: 1;
      padding: var(--spacing-4);
    }
    .notice {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--spacing-8);
      margin: 0;
      padding: var(--spacing-8) var(--spacing-4);
      font-size: var(--text-ui);
      color: var(--ui-text-secondary);
    }
    .rows {
      list-style: none;
      min-height: 0;
      overflow-y: auto;
      overscroll-behavior: contain;
      --ring: calc(var(--focus-width) + var(--focus-offset));
      margin: calc(var(--ring) * -1);
      padding: var(--ring);
    }
    .row-item {
      border-bottom: var(--border-width-hairline) solid var(--ui-divider);
    }
    .row-item:last-child {
      border-bottom: 0;
    }
    .row {
      box-sizing: border-box;
      width: 100%;
      display: flex;
      flex-direction: column;
      gap: var(--spacing-3);
      padding: var(--spacing-11) var(--spacing-6);
      border: 0;
      border-radius: var(--radius-control);
      background: transparent;
      color: inherit;
      font: inherit;
      text-align: left;
      cursor: pointer;
      transition:
        transform var(--duration-instant) var(--ease-standard),
        background-color var(--duration-fast) var(--ease-standard);
    }
    button.row:hover {
      background: var(--ui-hover);
    }
    button.row:active {
      transform: scale(var(--scale-press));
    }
    .line {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: var(--spacing-8);
      min-width: 0;
    }
    .name {
      font-size: var(--text-ui);
      font-weight: var(--font-weight-semibold);
    }
    .time {
      flex: none;
      font-size: var(--text-meta);
      color: var(--ui-text-secondary);
      font-variant-numeric: tabular-nums;
    }
    .where,
    .preview {
      min-width: 0;
      font-size: var(--text-meta);
      color: var(--ui-text-secondary);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .where {
      font-variant-numeric: tabular-nums;
    }
    .preview {
      color: var(--ui-text-body);
    }
  `,
})
export class SupportPanel {
  readonly closed = output<void>();
  /** Show this order on the map. */
  readonly show = output<string>();

  protected readonly inbox = inject(SupportInbox);
  private readonly store = inject(DispatchStore);
  private readonly host: HTMLElement = inject(ElementRef).nativeElement;
  private readonly injector = inject(Injector);
  private readonly chatView = viewChild(Chat);

  protected readonly skeletonRows = [0, 1, 2];

  /** The open chat's inbox row: who the customer is and where from. */
  protected readonly chat = computed(() => {
    const code = this.inbox.open()?.code;
    return this.inbox.chats().find((c) => c.code === code) ?? null;
  });
  /** Only an order still in the queue is on the map. */
  protected readonly inQueue = computed(() => {
    const code = this.inbox.open()?.code;
    return !!code && this.store.entries().get(code)?.state === 'active';
  });
  protected readonly lines = computed<ChatLine[]>(() => {
    const name = this.chat()?.customerName ?? '';
    return (this.inbox.open()?.messages() ?? []).map((m) => ({
      id: m.id,
      mine: m.sender === 'Dispatcher',
      author: authorOf(m, name),
      time: clockTime(m.at),
      body: m.body,
    }));
  });
  protected readonly send = (body: string) => this.inbox.open()!.send(body);

  protected time(chat: SupportChat): string {
    return clockTime(chat.lastMessage.at);
  }

  protected preview(chat: SupportChat): string {
    return `${authorOf(chat.lastMessage, chat.customerName)}: ${chat.lastMessage.body}`;
  }

  protected open(chat: SupportChat): void {
    this.inbox.openChat(chat.code);
    afterNextRender(() => this.chatView()?.focus(), { injector: this.injector });
  }

  /** Back to the list, with focus on the chat just read. */
  protected back(): void {
    const code = this.inbox.open()?.code;
    this.inbox.closeChat();
    afterNextRender(() => this.host.querySelector<HTMLElement>(`[data-code="${code}"]`)?.focus(), {
      injector: this.injector,
    });
  }
}
