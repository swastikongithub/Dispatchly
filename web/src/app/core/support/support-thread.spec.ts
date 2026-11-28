import { HttpErrorResponse } from '@angular/common/http';
import { Subject } from 'rxjs';
import type { ApiClient } from '../api/api-client';
import { SupportThread, type SupportMessage } from './support-thread';

const message = (id: number, sender: SupportMessage['sender'] = 'Customer'): SupportMessage => ({
  id,
  code: 'DL-4817',
  party: 'Customer',
  sender,
  body: `Message ${id}`,
  at: '2026-11-28T14:30:00Z',
});

describe('SupportThread', () => {
  let got: Subject<SupportMessage[]>;
  let posted: Subject<SupportMessage[]>;
  let api: { get: ReturnType<typeof vi.fn>; post: ReturnType<typeof vi.fn> };
  let thread: SupportThread;

  beforeEach(() => {
    api = {
      get: vi.fn(() => (got = new Subject())),
      post: vi.fn(() => (posted = new Subject())),
    };
    thread = new SupportThread(api as unknown as ApiClient, 'DL-4817');
  });

  const reply = (subject: Subject<SupportMessage[]>, messages: SupportMessage[]) => {
    subject.next(messages);
    subject.complete();
  };

  it('merges what was read with what arrived meanwhile, by id', async () => {
    const loading = thread.load();
    thread.add(message(3, 'Dispatcher'));
    reply(got, [message(1), message(2, 'Automatic'), message(3, 'Dispatcher')]);
    await loading;

    expect(thread.phase()).toBe('ready');
    expect(thread.messages().map((m) => m.id)).toEqual([1, 2, 3]);
  });

  it('ignores another order’s messages', () => {
    thread.add({ ...message(9), code: 'DL-4818' });

    expect(thread.messages()).toEqual([]);
  });

  it('sends and shows the chat the server returns', async () => {
    const sending = thread.send('Ring the bell');
    reply(posted, [message(1), message(2, 'Automatic')]);
    await sending;

    expect(api.post).toHaveBeenCalledWith('/api/v1/orders/{code}/support', {
      path: { code: 'DL-4817' },
      body: { body: 'Ring the bell' },
    });
    expect(thread.messages().map((m) => m.sender)).toEqual(['Customer', 'Automatic']);
  });

  it('reads and writes the rider’s chat with dispatch, apart from the customer’s', async () => {
    const rider = new SupportThread(api as unknown as ApiClient, 'DL-4817', 'Rider');
    const theirs = { ...message(1, 'Rider'), party: 'Rider' as const };
    const loading = rider.load();
    expect(api.get).toHaveBeenCalledWith('/api/v1/orders/{code}/support/rider', {
      path: { code: 'DL-4817' },
    });
    reply(got, [theirs]);
    await loading;

    rider.add(message(2, 'Dispatcher'));
    thread.add(theirs);
    expect(rider.messages().map((m) => m.id)).toEqual([1]);
    expect(thread.messages()).toEqual([]);

    const sending = rider.send('The café is closed');
    reply(posted, [theirs]);
    await sending;
    expect(api.post).toHaveBeenCalledWith('/api/v1/orders/{code}/support/rider', {
      path: { code: 'DL-4817' },
      body: { body: 'The café is closed' },
    });
  });

  it('rejects when sending fails, and keeps the chat', async () => {
    thread.add(message(1));
    const sending = thread.send('Hello');
    posted.error(new HttpErrorResponse({ status: 503 }));

    await expect(sending).rejects.toBeInstanceOf(HttpErrorResponse);
    expect(thread.messages().map((m) => m.id)).toEqual([1]);
  });

  it('fails only a first load; a chat on screen stays', async () => {
    let loading = thread.load();
    got.error(new HttpErrorResponse({ status: 503 }));
    await loading;
    expect(thread.phase()).toBe('failed');

    loading = thread.load();
    expect(thread.phase()).toBe('loading');
    reply(got, [message(1)]);
    await loading;

    loading = thread.load();
    got.error(new HttpErrorResponse({ status: 503 }));
    await loading;
    expect(thread.phase()).toBe('ready');
    expect(thread.messages().length).toBe(1);
  });
});
