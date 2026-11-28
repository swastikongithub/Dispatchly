import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { ApiClient } from '../core/api/api-client';
import type { SupportChat, SupportMessage } from '../core/support/support-thread';
import { SupportInbox } from './support-inbox';

const message = (id: number, code: string, sender: SupportMessage['sender']): SupportMessage => ({
  id,
  code,
  party: 'Customer',
  sender,
  body: `Message ${id}`,
  at: '2026-11-28T14:30:00Z',
});

const chat = (
  code: string,
  id: number,
  sender: SupportMessage['sender'],
  party: SupportChat['party'] = 'Customer',
): SupportChat => ({
  code,
  party,
  status: 'Assigned',
  customerName: 'Priya Nair',
  riderName: party === 'Rider' ? 'Neha Gupta' : null,
  restaurantName: 'Saffron & Smoke',
  awaitingReply: sender !== 'Dispatcher',
  lastMessage: { ...message(id, code, sender), party },
});

describe('SupportInbox', () => {
  let got: Subject<unknown>;
  let inbox: SupportInbox;

  beforeEach(() => {
    const get = vi.fn(() => (got = new Subject()));
    TestBed.configureTestingModule({
      providers: [SupportInbox, { provide: ApiClient, useValue: { get } }],
    });
    inbox = TestBed.inject(SupportInbox);
  });

  const reply = (value: unknown) => {
    got.next(value);
    got.complete();
  };

  it('keeps each order’s newest row, newest first, and counts those that need a reply', async () => {
    const loading = inbox.load();
    // Arrived while the inbox loaded: newer than what the read returns for DL-4817.
    inbox.onChanged(chat('DL-4817', 5, 'Dispatcher'));
    reply([chat('DL-4818', 4, 'Customer'), chat('DL-4817', 3, 'Automatic')]);
    await loading;

    expect(inbox.chats().map((c) => [c.code, c.lastMessage.id])).toEqual([
      ['DL-4817', 5],
      ['DL-4818', 4],
    ]);
    expect(inbox.waiting()).toBe(1);

    inbox.onChanged(chat('DL-4818', 6, 'Dispatcher'));
    expect(inbox.waiting()).toBe(0);
  });

  it('keeps the customer’s and the rider’s chats about one order apart', async () => {
    const loading = inbox.load();
    reply([chat('DL-4817', 2, 'Rider', 'Rider'), chat('DL-4817', 1, 'Customer')]);
    await loading;
    inbox.onChanged(chat('DL-4817', 3, 'Dispatcher', 'Rider'));

    expect(inbox.chats().map((c) => [c.party, c.lastMessage.id])).toEqual([
      ['Rider', 3],
      ['Customer', 1],
    ]);
    expect(inbox.waiting()).toBe(1);

    inbox.openChat('DL-4817', 'Rider');
    reply([]);
    await Promise.resolve();
    inbox.onChanged(chat('DL-4817', 4, 'Customer'));
    inbox.onChanged(chat('DL-4817', 5, 'Rider', 'Rider'));
    expect(
      inbox
        .open()
        ?.messages()
        .map((m) => m.id),
    ).toEqual([5]);
  });

  it('adds live messages to the chat being read', async () => {
    inbox.openChat('DL-4817', 'Customer');
    reply([message(1, 'DL-4817', 'Customer')]);
    await Promise.resolve();

    inbox.onChanged(chat('DL-4817', 2, 'Automatic'));
    inbox.onChanged(chat('DL-4818', 3, 'Customer'));

    expect(
      inbox
        .open()
        ?.messages()
        .map((m) => m.id),
    ).toEqual([1, 2]);
    inbox.closeChat();
    expect(inbox.open()).toBeNull();
  });
});
