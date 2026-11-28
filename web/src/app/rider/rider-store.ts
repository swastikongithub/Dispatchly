import { HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiClient, type Api } from '../core/api/api-client';
import { RiderMotion, defaultMotion, type RiderPoint } from '../dispatch/rider-motion';
import { prefersReducedMotion } from '../ui/motion';

export type RiderTaskView = Api['RiderTaskView'];
export type RiderTask = Api['RiderTask'];
export type RiderSelf = Api['RiderSelf'];
export type RidersBatch = Api['RidersBatch'];

/** The last delivery's pay, shown as "+₹48" as the screen goes back to waiting. */
export interface Earned {
  code: string;
  paise: number;
}

/** Why a delivery wasn't confirmed: the code didn't match, or something else went wrong. */
export class DeliveryRefused extends Error {
  constructor(readonly wrongCode: boolean) {
    super(wrongCode ? 'wrong_delivery_code' : 'delivery_failed');
  }
}

/**
 * The rider's day and task (PLAN.md §5.4): `GET /rider/task`, kept current by `task:assigned` and
 * `task:changed` on the `rider:{id}` group, newest `at` wins (docs/realtime.md). Messages that
 * arrive while the task loads are held, then applied only if built after the request went out.
 *
 * The rider's position comes from `riders:batch` on the public group: in the web demo the city
 * simulator drives the demo rider, so the map shows where the server has her, not the browser's
 * GPS (the mobile app reports its own with `POST /rider/location`).
 */
@Injectable()
export class RiderStore {
  private readonly api = inject(ApiClient);

  readonly motion = new RiderMotion({ ...defaultMotion, instant: prefersReducedMotion() });

  /** `loading` until the day first loads; `failed` when that didn't work. */
  readonly phase = signal<'loading' | 'ready' | 'failed'>('loading');
  readonly self = signal<RiderSelf | null>(null);
  readonly task = signal<RiderTask | null>(null);
  readonly earned = signal<Earned | null>(null);
  /** Wall-clock time, once a second: for "Ready in N min". */
  readonly now = signal(Date.now());

  private taskAt = -Infinity;
  private batchAt = -Infinity;
  private buffer: (() => void)[] | null = null;

  constructor() {
    const tick = setInterval(() => this.now.set(Date.now()), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(tick));
  }

  /** From here until the day is in, task messages wait (docs/realtime.md, "Recovery"). */
  holdMessages(): void {
    this.buffer ??= [];
  }

  async load(): Promise<void> {
    this.holdMessages();
    // The read has no `at`, so held messages are compared with when it was asked for.
    const requestedAt = Date.now();
    if (this.phase() === 'failed') this.phase.set('loading');
    try {
      this.show(await firstValueFrom(this.api.get('/api/v1/rider/task')));
      this.taskAt = requestedAt;
      this.phase.set('ready');
    } catch {
      // A day already on screen stays; only a first load can fail.
      if (this.phase() !== 'ready') this.phase.set('failed');
    } finally {
      const held = this.buffer ?? [];
      this.buffer = null;
      for (const apply of held) apply();
    }
  }

  /** `task:assigned` and `task:changed`. */
  onTask(view: RiderTaskView, at: string): void {
    if (this.buffer) {
      this.buffer.push(() => this.onTask(view, at));
      return;
    }
    const time = Date.parse(at);
    if (time <= this.taskAt) return;
    this.taskAt = time;
    this.show(view);
  }

  /** The rider's own point from `riders:batch`; a batch without her means she's off shift. */
  onBatch(batch: RidersBatch, receivedAt = performance.now()): void {
    const id = this.self()?.id;
    const at = Date.parse(batch.at);
    if (id === undefined || at <= this.batchAt) return;
    this.batchAt = at;
    const point = (batch.riders as RiderPoint[]).find((r) => r[0] === id);
    if (point) this.motion.push(at, [point], receivedAt);
  }

  /** Goes online or offline; the switch moves straight away and moves back if that fails. */
  async setOnline(online: boolean): Promise<void> {
    const before = this.self();
    if (!before) return;
    this.self.set({ ...before, status: online ? 'Available' : 'Offline' });
    const sentAt = Date.now();
    try {
      this.applied(
        await firstValueFrom(this.api.put('/api/v1/rider/status', { body: { online } })),
        sentAt,
      );
    } catch (error) {
      this.self.set(before);
      throw error;
    }
  }

  /** "Slide to confirm pickup"; throws if it wasn't confirmed. */
  async pickup(): Promise<void> {
    const sentAt = Date.now();
    this.applied(await firstValueFrom(this.api.post('/api/v1/rider/task/pickup')), sentAt);
  }

  /** "Slide to confirm delivery" with the customer's code; throws `DeliveryRefused`. */
  async deliver(code: string): Promise<Earned> {
    const sentAt = Date.now();
    try {
      const result = await firstValueFrom(
        this.api.post('/api/v1/rider/task/deliver', { body: { code } }),
      );
      this.applied({ rider: result.rider, task: null }, sentAt);
      const earned = { code: result.code, paise: result.earnedPaise };
      this.earned.set(earned);
      return earned;
    } catch (error) {
      throw new DeliveryRefused(error instanceof HttpErrorResponse && error.status === 422);
    }
  }

  /** A REST answer: newer than any message built before it was asked for. */
  private applied(view: RiderTaskView, sentAt: number): void {
    this.taskAt = Math.max(this.taskAt, sentAt);
    this.show(view);
  }

  private show(view: RiderTaskView): void {
    if (view.task && view.task.code !== this.task()?.code) this.earned.set(null);
    this.self.set(view.rider);
    this.task.set(view.task);
  }
}
