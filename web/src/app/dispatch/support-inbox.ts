import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiClient } from '../core/api/api-client';
import { SupportThread, type SupportChat } from '../core/support/support-thread';

/**
 * The dispatchers' support inbox: `GET /support`, kept current by `support:changed`
 * (docs/realtime.md). One row per order, newest message first; the chat being read is a
 * {@link SupportThread} fed by the same messages.
 */
@Injectable()
export class SupportInbox {
  private readonly api = inject(ApiClient);

  readonly chats = signal<readonly SupportChat[]>([]);
  /** `loading` until the inbox first loads; `failed` when that didn't work. */
  readonly phase = signal<'loading' | 'ready' | 'failed'>('loading');
  /** Chats where the customer wrote last. */
  readonly waiting = computed(() => this.chats().filter((c) => c.awaitingReply).length);
  /** The chat being read, or null for the list. */
  readonly open = signal<SupportThread | null>(null);

  async load(): Promise<void> {
    if (this.phase() === 'failed') this.phase.set('loading');
    try {
      this.merge(await firstValueFrom(this.api.get('/api/v1/support')));
      this.phase.set('ready');
    } catch {
      // An inbox already on screen stays; only a first load can fail.
      if (this.phase() !== 'ready') this.phase.set('failed');
    }
  }

  onChanged(chat: SupportChat): void {
    this.merge([chat]);
    this.open()?.add(chat.lastMessage);
  }

  openChat(code: string): void {
    const thread = new SupportThread(this.api, code);
    this.open.set(thread);
    void thread.load();
  }

  closeChat(): void {
    this.open.set(null);
  }

  /** Keeps each order's newest row; messages are only added, so a higher id is newer. */
  private merge(incoming: readonly SupportChat[]): void {
    const byCode = new Map(this.chats().map((c) => [c.code, c]));
    for (const chat of incoming) {
      const known = byCode.get(chat.code);
      if (!known || chat.lastMessage.id > known.lastMessage.id) byCode.set(chat.code, chat);
    }
    this.chats.set([...byCode.values()].sort((a, b) => b.lastMessage.id - a.lastMessage.id));
  }
}
