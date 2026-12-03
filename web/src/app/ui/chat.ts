import {
  afterRenderEffect,
  Component,
  ElementRef,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { Button } from './button';
import { Skeleton } from './skeleton';

export interface ChatLine {
  id: number;
  /** Written by whoever is looking: on the right, in the accent tint. */
  mine: boolean;
  author: string;
  /** "8:05 PM". */
  time: string;
  body: string;
}

/** The server's limit on one message. */
const MAX_LENGTH = 500;

/**
 * A support chat (PLAN.md §5.5): not in the designs, so it's built from the search field's input,
 * the buttons and the type scale only. Messages read top to bottom, newest at the bottom and kept
 * in view; yours sit on the right in the accent tint, theirs on the left on the raised surface.
 * `send` writes a message and rejects if it couldn't; the text stays until it's sent.
 */
@Component({
  selector: 'ui-chat',
  imports: [Button, Skeleton],
  template: `
    <ol #log class="log" role="log" tabindex="0" [attr.aria-label]="label()">
      @switch (state()) {
        @case ('loading') {
          <li class="line"><p class="bubble" uiSkeleton>Loading the messages</p></li>
          <li class="line mine"><p class="bubble" uiSkeleton>Loading</p></li>
        }
        @case ('failed') {
          <li class="note">
            Couldn’t load the messages.
            <button type="button" uiButton="secondary" (click)="retry.emit()">Try again</button>
          </li>
        }
        @default {
          @for (line of lines(); track line.id) {
            <li class="line" [class.mine]="line.mine">
              <span class="meta">{{ line.author }} · {{ line.time }}</span>
              <p class="bubble">{{ line.body }}</p>
            </li>
          } @empty {
            <li class="note">{{ empty() }}</li>
          }
        }
      }
    </ol>
    <form class="compose" (submit)="submit($event)">
      <input
        #field
        class="field"
        type="text"
        name="message"
        autocomplete="off"
        enterkeyhint="send"
        [attr.aria-label]="placeholder()"
        [placeholder]="placeholder()"
        [maxLength]="maxLength"
        [value]="draft()"
        (input)="draft.set(field.value); failed.set(false)"
      />
      <button
        type="submit"
        uiButton="primary"
        [loading]="sending()"
        [unavailable]="!draft().trim()"
      >
        Send
      </button>
    </form>
    @if (failed()) {
      <p class="note" role="alert">Couldn’t send. Try again.</p>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--spacing-10);
      min-height: 0;
    }
    /* Room inside the scroller, given back outside, so it never clips a glyph at its edges. */
    .log {
      --ring: calc(var(--focus-width) + var(--focus-offset));
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      margin: 0 calc(var(--ring) * -1);
      padding: 0 var(--ring);
      list-style: none;
      display: flex;
      flex-direction: column;
      gap: var(--spacing-10);
      border-radius: var(--radius-card-small);
    }
    /* Few messages sit at the bottom, by the field, as in any chat. */
    .log > :first-child {
      margin-top: auto;
    }
    .log:focus-visible {
      outline: var(--focus-width) solid var(--ui-focus);
      outline-offset: var(--focus-offset);
    }
    .line {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: var(--spacing-4);
      max-width: 85%;
    }
    .line.mine {
      align-self: flex-end;
      align-items: flex-end;
    }
    .meta {
      font-size: var(--text-caption);
      color: var(--ui-text-secondary);
    }
    .bubble {
      margin: 0;
      padding: var(--spacing-8) var(--spacing-12);
      border-radius: var(--radius-card-small);
      background: var(--ui-raised);
      color: var(--ui-text-primary);
      font-size: var(--text-ui);
      line-height: var(--text-body-small--line-height);
      overflow-wrap: anywhere;
    }
    .mine .bubble {
      background: var(--ui-accent-tint);
    }
    .note {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: var(--spacing-8);
      margin: 0;
      font-size: var(--text-meta);
      color: var(--ui-text-secondary);
      text-wrap: balance;
    }
    /* The field takes the Send button's height. */
    .compose {
      display: flex;
      gap: var(--spacing-8);
    }
    .field {
      flex: 1;
      min-width: 0;
      box-sizing: border-box;
      padding: 0 var(--spacing-12);
      background: var(--ui-input);
      border: var(--border-width-hairline) solid var(--ui-input-border);
      border-radius: var(--radius-control);
      color: var(--ui-text-primary);
      font: inherit;
      font-size: var(--text-ui);
      transition: border-color var(--duration-fast) var(--ease-standard);
    }
    .field:hover {
      border-color: var(--ui-kbd-border);
    }
    .field:focus-visible {
      outline: var(--focus-width) solid var(--ui-focus);
      outline-offset: var(--focus-offset);
    }
    .field::placeholder {
      color: var(--ui-text-muted);
    }
  `,
})
export class Chat {
  readonly lines = input.required<readonly ChatLine[]>();
  readonly state = input<'loading' | 'ready' | 'failed'>('ready');
  readonly send = input.required<(body: string) => Promise<void>>();
  /** What the message list is called to a screen reader. */
  readonly label = input('Messages');
  readonly placeholder = input('Write a message');
  /** Shown while nobody has written yet. */
  readonly empty = input('');
  readonly retry = output<void>();

  protected readonly maxLength = MAX_LENGTH;
  protected readonly draft = signal('');
  protected readonly sending = signal(false);
  protected readonly failed = signal(false);

  private readonly log = viewChild.required<ElementRef<HTMLElement>>('log');
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');

  constructor() {
    // Keep the newest message in view.
    afterRenderEffect(() => {
      this.lines();
      this.state();
      const log = this.log().nativeElement;
      log.scrollTop = log.scrollHeight;
    });
  }

  focus(): void {
    this.field().nativeElement.focus();
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    const body = this.draft().trim();
    if (!body || this.sending()) return;
    this.sending.set(true);
    this.failed.set(false);
    try {
      await this.send()(body);
      this.draft.set('');
      this.focus();
    } catch {
      this.failed.set(true);
    } finally {
      this.sending.set(false);
    }
  }
}
