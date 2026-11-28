import { signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { Api, ApiClient } from '../api/api-client';

export type SupportMessage = Api['SupportMessageView'];
export type SupportChat = Api['SupportChat'];
/** Whose chat with dispatch it is: the customer's or the rider's. */
export type SupportParty = SupportChat['party'];

/** An order has a chat per party; the inbox has a row for each. */
export const chatKey = (chat: { code: string; party: SupportParty }) =>
  `${chat.code} ${chat.party}`;

/**
 * One order's chat with dispatch: the customer's (`GET /orders/{code}/support`) or the rider's
 * (`GET /orders/{code}/support/rider`), kept current by `support:message` (the customer or the
 * rider) or `support:changed` (dispatchers). Messages are only ever added, so whatever arrives is
 * merged by id, in id order (docs/realtime.md, "Recovery").
 */
export class SupportThread {
  readonly messages = signal<readonly SupportMessage[]>([]);
  /** `loading` until the chat first loads; `failed` when that didn't work. */
  readonly phase = signal<'loading' | 'ready' | 'failed'>('loading');

  constructor(
    private readonly api: ApiClient,
    readonly code: string,
    readonly party: SupportParty = 'Customer',
  ) {}

  async load(): Promise<void> {
    if (this.phase() === 'failed') this.phase.set('loading');
    try {
      const path = { code: this.code };
      const messages =
        this.party === 'Rider'
          ? this.api.get('/api/v1/orders/{code}/support/rider', { path })
          : this.api.get('/api/v1/orders/{code}/support', { path });
      this.merge(await firstValueFrom(messages));
      this.phase.set('ready');
    } catch {
      // A chat already on screen stays; only a first load can fail.
      if (this.phase() !== 'ready') this.phase.set('failed');
    }
  }

  /** Writes to the chat; throws if it couldn't. */
  async send(body: string): Promise<void> {
    const path = { code: this.code };
    const sent =
      this.party === 'Rider'
        ? this.api.post('/api/v1/orders/{code}/support/rider', { path, body: { body } })
        : this.api.post('/api/v1/orders/{code}/support', { path, body: { body } });
    this.merge(await firstValueFrom(sent));
    this.phase.set('ready');
  }

  /** A message from the hub; another order's or party's is ignored. */
  add(message: SupportMessage): void {
    if (message.code === this.code && message.party === this.party) this.merge([message]);
  }

  private merge(incoming: readonly SupportMessage[]): void {
    const byId = new Map(this.messages().map((m) => [m.id, m]));
    const before = byId.size;
    for (const message of incoming) if (!byId.has(message.id)) byId.set(message.id, message);
    if (byId.size !== before) this.messages.set([...byId.values()].sort((a, b) => a.id - b.id));
  }
}
