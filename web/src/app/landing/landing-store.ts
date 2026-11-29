import { DestroyRef, Injectable, Injector, effect, inject, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiClient, type Api } from '../core/api/api-client';
import { DemoSession } from '../core/auth/demo-session';
import { LiveHub } from '../core/live/live-hub';
import { RiderMotion, defaultMotion, type RiderPoint } from '../dispatch/rider-motion';
import { tokens } from '../tokens';
import type { EtaChanged, OrderDetails, RiderPosition } from '../tracking/tracking-flow';
import { TrackingStore } from '../tracking/tracking-store';
import { ms, prefersReducedMotion } from '../ui/motion';

type LiveStats = Api['LiveStats'];
type RidersBatch = Api['RidersBatch'];
type PublicSnapshot = Api['PublicSnapshot'];
export type Place = Api['Position'];

/**
 * - `connecting`: the first connect, nothing on screen yet.
 * - `live`: the running city, through the hub.
 * - `recording`: the API can't be reached, so the hero plays the recorded minute.
 */
export type LandingSource = 'connecting' | 'live' | 'recording';

export interface NewOrder {
  code: string;
  /** Tells two pings for the same code apart, so each one slides in. */
  key: number;
}

/** A minute of the city, recorded from the hub by `scripts/record-city.mjs`. */
export interface CityRecording {
  /** When the recording started, in epoch ms. */
  at: number;
  /** Each batch of riders, `at` ms into the recording. */
  frames: { at: number; riders: RiderPoint[] }[];
  stats: LiveStats;
  /** Each new order's ping, `at` ms into the recording. */
  orders: { at: number; code: string }[];
  restaurants: Place[];
  /** The demo order as it was at the start, with its real times. */
  order: OrderDetails | null;
}

const TOAST_MS = ms(tokens.motion.duration.toastDismiss);
const NEXT_ORDER_MS = ms(tokens.motion.duration.deliveredFadeDelay);
const LOOP_MS = ms(tokens.motion.duration.fallbackLoop);
const FRAME_MS = ms(tokens.motion.duration.riderUpdateInterval);
/** Central Delhi, where the restaurants near the hero are looked up. */
const NEAR = '28.6315,77.2167';

/**
 * The landing page's live city (PLAN.md §5.1, docs/realtime.md): riders and stats from the
 * `public` group, the ping of each new order, and the demo customer's order for the hero card,
 * followed as the demo customer through `order:{code}` (the TrackingStore does that part).
 * If the API can't be reached it plays a recorded minute instead, so the hero is never empty.
 */
@Injectable()
export class LandingStore {
  private readonly api = inject(ApiClient);
  private readonly session = inject(DemoSession);
  private readonly injector = inject(Injector);
  readonly tracking = inject(TrackingStore);

  readonly motion = new RiderMotion({ ...defaultMotion, instant: prefersReducedMotion() });
  readonly stats = signal<LiveStats | null>(null);
  readonly newOrder = signal<NewOrder | null>(null);
  readonly restaurants = signal<Place[]>([]);
  readonly source = signal<LandingSource>('connecting');
  /** Set by start(): the hero's map loads from then on. */
  readonly started = signal(false);
  /** Goes up each time the riders start over (a fresh snapshot, or the recording looping). */
  readonly restarts = signal(0);

  private hub?: LiveHub;
  private snapshotAt = -Infinity;
  private statsAt = -Infinity;
  private buffer: (() => void)[] | null = null;
  private followed: string | null = null;
  private pings = 0;
  private toastTimer?: ReturnType<typeof setTimeout>;
  private nextTimer?: ReturnType<typeof setTimeout>;
  private refreshing = false;
  private playback?: ReturnType<typeof setTimeout>;
  private recording?: Promise<CityRecording | null>;

  constructor() {
    const destroyRef = inject(DestroyRef);
    destroyRef.onDestroy(() => {
      void this.hub?.stop();
      clearTimeout(this.toastTimer);
      clearTimeout(this.nextTimer);
      clearTimeout(this.playback);
    });
    // A delivered or cancelled demo order makes way for the next one, after a moment on screen.
    effect(() => {
      const status = this.tracking.order()?.status;
      if (status !== 'Delivered' && status !== 'Cancelled') return;
      untracked(() => {
        if (this.source() !== 'live') return;
        clearTimeout(this.nextTimer);
        this.nextTimer = setTimeout(() => void this.refreshDemoOrder(), NEXT_ORDER_MS);
      });
    });
  }

  /** Connects as the demo customer and joins the public group; plays the recording if it can't. */
  start(): void {
    this.started.set(true);
    const hub = new LiveHub({
      token: async () => (await this.session.signIn('Customer')).token,
      onConnect: () => this.connected(),
      onUnauthorized: () => this.session.expire(),
    });
    hub.on('riders:batch', (batch: RidersBatch) => this.onBatch(batch));
    hub.on('stats:changed', (stats: LiveStats, at: string) => this.onStats(stats, at));
    hub.on('order:placed', (code: string, at: string) => this.onPlaced(code, at));
    hub.on('order:changed', (order: OrderDetails, at: string) =>
      this.tracking.onOrderChanged(order, at),
    );
    hub.on('rider:position', (position: RiderPosition) => this.tracking.onPosition(position));
    hub.on('eta:changed', (eta: EtaChanged) => this.tracking.onEtaChanged(eta));
    this.hub = hub;
    void hub.start();

    effect(
      () => {
        const state = hub.state();
        untracked(() => {
          if (state === 'live') this.source.set('live');
          // Gone for good, or never there: the recorded minute keeps the hero moving.
          else if (state === 'offline') void this.playRecording();
        });
      },
      { injector: this.injector },
    );
  }

  /** Join, then read (docs/realtime.md, "Recovery"): the city first, then the demo order. */
  private async connected(): Promise<void> {
    const hub = this.hub!;
    this.buffer ??= [];
    this.tracking.holdMessages();
    try {
      await hub.invoke('JoinPublic');
      const snapshot = await firstValueFrom(this.api.get('/api/v1/live/public'));
      this.stopRecording();
      this.showSnapshot(snapshot);
      if (!this.restaurants().length) void this.loadRestaurants();
      this.flush();
      // The new connection is in no order group yet.
      this.followed = null;
      await this.follow(snapshot.demoOrder);
    } finally {
      this.flush();
    }
  }

  private flush(): void {
    const held = this.buffer ?? [];
    this.buffer = null;
    for (const apply of held) apply();
  }

  private showSnapshot(snapshot: PublicSnapshot): void {
    const at = Date.parse(snapshot.at);
    this.snapshotAt = at;
    this.motion.clear();
    this.motion.push(at, snapshot.riders as RiderPoint[], performance.now());
    this.restarts.update((n) => n + 1);
    if (at > this.statsAt) {
      this.statsAt = at;
      this.stats.set(snapshot.stats);
    }
  }

  /** Joins the demo order's group, then reads it; none or not found leaves the card empty. */
  private async follow(code: string | null): Promise<void> {
    const hub = this.hub!;
    if (this.followed && this.followed !== code) {
      await hub.invoke('LeaveOrder', this.followed).catch(() => undefined);
    }
    this.followed = code;
    if (!code) {
      this.tracking.order.set(null);
      return;
    }
    this.tracking.holdMessages();
    try {
      await hub.invoke('JoinOrder', code);
    } catch (error) {
      const notFound = error instanceof Error && error.message.endsWith('HubException: not_found');
      if (!notFound) throw error;
    }
    await this.tracking.load(code);
    if (this.tracking.phase() === 'not-found') this.tracking.order.set(null);
  }

  /** Asks which order the demo customer has on the go now, and follows it. */
  private async refreshDemoOrder(): Promise<void> {
    if (this.refreshing || this.hub?.state() !== 'live') return;
    this.refreshing = true;
    try {
      const snapshot = await firstValueFrom(this.api.get('/api/v1/live/public'));
      const done = ['Delivered', 'Cancelled'].includes(this.tracking.order()?.status ?? '');
      if (snapshot.demoOrder !== this.followed || done) await this.follow(snapshot.demoOrder);
    } catch {
      // The next ping or reconnect tries again.
    } finally {
      this.refreshing = false;
    }
  }

  private async loadRestaurants(): Promise<void> {
    try {
      const near = await firstValueFrom(
        this.api.get('/api/v1/restaurants', { query: { near: NEAR } }),
      );
      this.restaurants.set(near.map((r) => r.location));
    } catch {
      // The city still moves without them.
    }
  }

  onBatch(batch: RidersBatch, receivedAt = performance.now()): void {
    if (this.buffer) {
      this.buffer.push(() => this.onBatch(batch, receivedAt));
      return;
    }
    const at = Date.parse(batch.at);
    if (at <= this.snapshotAt) return;
    this.motion.push(at, batch.riders as RiderPoint[], receivedAt);
  }

  onStats(stats: LiveStats, atText: string): void {
    if (this.buffer) {
      this.buffer.push(() => this.onStats(stats, atText));
      return;
    }
    const at = Date.parse(atText);
    if (at <= this.statsAt) return;
    this.statsAt = at;
    this.stats.set(stats);
  }

  onPlaced(code: string, atText: string): void {
    if (this.buffer) {
      this.buffer.push(() => this.onPlaced(code, atText));
      return;
    }
    if (Date.parse(atText) <= this.snapshotAt) return;
    this.ping(code);
    // Waiting for the demo customer's next order: this may be it.
    if (!this.followed) void this.refreshDemoOrder();
  }

  private ping(code: string): void {
    this.newOrder.set({ code, key: ++this.pings });
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.newOrder.set(null), TOAST_MS);
  }

  // ---- The recorded minute ------------------------------------------------------------------

  private async playRecording(): Promise<void> {
    if (this.source() === 'recording') return;
    this.recording ??= fetch('landing/city-loop.json')
      .then((r) => (r.ok ? (r.json() as Promise<CityRecording>) : null))
      .catch(() => null);
    const recording = await this.recording;
    if (!recording || this.hub?.state() === 'live') return;
    this.source.set('recording');
    this.stats.set(recording.stats);
    this.restaurants.set(recording.restaurants);
    this.loop(recording);
  }

  /** Plays the minute from the start, re-dated to now, then again. */
  private loop(recording: CityRecording): void {
    const start = Date.now();
    this.motion.clear();
    this.restarts.update((n) => n + 1);
    this.tracking.order.set(recording.order && redate(recording.order, start - recording.at));
    this.tracking.remaining.set(recording.order?.remainingMeters ?? null);
    this.tracking.street.set(recording.order?.rider?.street ?? null);
    let frame = 0;
    let order = 0;
    const step = () => {
      const elapsed = Date.now() - start;
      while (frame < recording.frames.length && recording.frames[frame]!.at <= elapsed) {
        const { at, riders } = recording.frames[frame++]!;
        this.motion.push(start + at, riders, performance.now());
      }
      while (order < recording.orders.length && recording.orders[order]!.at <= elapsed) {
        this.ping(recording.orders[order++]!.code);
      }
      this.playback =
        elapsed >= LOOP_MS ? setTimeout(() => this.loop(recording)) : setTimeout(step, FRAME_MS);
    };
    step();
  }

  private stopRecording(): void {
    clearTimeout(this.playback);
    this.playback = undefined;
  }
}

/** The recorded order with its times moved on by `shift` ms, as if it were placed just now. */
export function redate(order: OrderDetails, shift: number): OrderDetails {
  const at = (iso: string) => new Date(Date.parse(iso) + shift).toISOString();
  const maybe = (iso: string | null) => (iso === null ? null : at(iso));
  return {
    ...order,
    createdAt: at(order.createdAt),
    readyAt: at(order.readyAt),
    promisedBy: at(order.promisedBy),
    estimatedDeliveryAt: at(order.estimatedDeliveryAt),
    assignedAt: maybe(order.assignedAt),
    pickedUpAt: maybe(order.pickedUpAt),
    deliveredAt: maybe(order.deliveredAt),
    timeline: order.timeline.map((entry) => ({ ...entry, at: at(entry.at) })),
  };
}
