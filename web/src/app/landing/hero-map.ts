import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import type { Feature, FeatureCollection, LineString, Point } from 'geojson';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { lngLat, splitRoute, viaRestaurant, type LngLat } from '../dispatch/route-geometry';
import { MapView } from '../map/map-view';
import { addLandingHeroMarkers, landingHeroScale, setMarkerData } from '../map/markers';
import { tokens } from '../tokens';
import type { OrderDetails } from '../tracking/tracking-flow';
import { Roll, Skeleton } from '../ui';
import { ms, prefersReducedMotion } from '../ui/motion';
import { HeroCard } from './hero-card';
import { LandingLayout } from './landing-layout';
import { countOf, ridersLine } from './landing-flow';
import { LandingStore } from './landing-store';

/**
 * The design's frame at its 560 px height: Paharganj and Connaught Place to the Yamuna, about
 * 5.5 m to the pixel.
 */
const CENTER: LngLat = [77.2275, 28.6305];
const ZOOM = 13.7;
/** How far the camera may pull back to keep the demo order in view, in zoom levels. */
const ZOOM_OUT = 1.5;
/** The camera eases towards where it should be with the camera's time constant. */
const FOLLOW_MS = ms(tokens.motion.duration.camera);
const DESIGN_HEIGHT = parseFloat(tokens.layout.landing.heroMapHeight);
/** Every rider is a "non-selected" one here, drawn at the dashboard's fallback rate (§6.2). */
const FRAME_MS = 1000 / tokens.motion.frameRate.nonSelectedFallback;
const DRIFT_MS = ms(tokens.motion.duration.ambientDrift);
const FADE_MS = ms(tokens.motion.duration.base);
/** MapLibre's tiles are 512 px: degrees of longitude per pixel at zoom 0. */
const DEGREES_PER_PX = 360 / 512;

const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };
const point = (at: LngLat, properties: Record<string, unknown>): Feature<Point> => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: at },
  properties,
});
const collection = (features: Feature[]): FeatureCollection => ({
  type: 'FeatureCollection',
  features,
});
const active = (order: OrderDetails | null) =>
  !!order && order.status !== 'Delivered' && order.status !== 'Cancelled';

/**
 * The hero's live city (PLAN.md §5.1): a real dark map, not interactive, with every rider from
 * the `public` group and the demo customer's order highlighted (its rider, the rest of the way and
 * the drop). The camera keeps that order in view, clear of the chips, gliding as it moves and
 * drifting slowly; with no order on the go it shows the design's frame. Over it, the riders chip,
 * the new-order toast and the tracking card. It only draws while on screen.
 *
 * MapLibre's start-up is the page's heaviest work, so on the landing the map starts on the
 * visitor's first move, touch, scroll or key press, over a still of the design's frame
 * (public/landing/hero-still.webp, `npm run hero-still`) that it fades in on and then glides from
 * (PLAN.md §6.4). With no still (an unscaled frame), it starts once the page is idle instead, so
 * the frame never stands empty.
 */
@Component({
  selector: 'app-hero-map',
  imports: [HeroCard, MapView, Roll, Skeleton],
  template: `
    @if (scaled()) {
      <img class="still" src="landing/hero-still.webp" alt="" />
    }
    @if (live()) {
      <app-map-view
        class="map"
        [class.ready]="mapReady()"
        theme="dark"
        [center]="center"
        [zoom]="zoom()"
        [interactive]="false"
        (ready)="ready($event)"
      />
    }
    <div class="chip riders" [attr.aria-busy]="!store.stats() || null">
      <p class="live">
        <span class="dot" aria-hidden="true"></span>
        {{ store.source() === 'recording' ? 'Recorded' : 'Live now' }}
      </p>
      @if (store.stats(); as stats) {
        <p class="count"><ui-roll [value]="riders()" /></p>
        <p class="split">{{ split() }}</p>
      } @else {
        <p class="count"><span uiSkeleton>000 riders</span></p>
        <p class="split"><span uiSkeleton>00 free · 00 on a delivery</span></p>
      }
    </div>
    @if (!layout.compact()) {
      @for (ping of pings(); track ping.key) {
        <p class="chip toast" animate.enter="toast-in" animate.leave="toast-out">
          <span class="ring" aria-hidden="true"></span>
          <span
            ><strong>New order #{{ ping.code }}</strong
            ><span class="muted"> · finding the nearest rider</span></span
          >
        </p>
      }
    }
    @if (card()) {
      <app-hero-card class="card" />
    }
  `,
  styleUrl: './hero-map.css',
})
export class HeroMap {
  protected readonly store = inject(LandingStore);
  protected readonly layout = inject(LandingLayout);
  /** The demo order's tracking card; left out where the frame is too short for it. */
  readonly card = input(true);
  /**
   * Whether the stretch of city and the markers follow the frame's height (the landing's frame),
   * or stay as at the design's 560 px, so a taller frame shows more of the city.
   */
  readonly scaled = input(true);
  private readonly host: HTMLElement = inject(ElementRef).nativeElement;

  protected readonly center = CENTER;
  /** The same stretch of the city at every frame height (the design's "slice" is by height). */
  protected readonly zoom = computed(() => ZOOM + Math.log2(this.frame() / DESIGN_HEIGHT));
  protected readonly riders = computed(() => `${countOf(this.store.stats()!.ridersOnline)} riders`);
  protected readonly split = computed(() => ridersLine(this.store.stats()!));
  protected readonly pings = computed(() => {
    const ping = this.store.newOrder();
    return ping ? [ping] : [];
  });

  /** Set once the city has started and the visitor has done something (or, with no still, the
   * page is idle): the map loads from then on. */
  protected readonly live = signal(false);
  private readonly interacted = signal(false);
  /** The map fades in once drawn, over the still (or the land colour) the frame starts as. */
  protected readonly mapReady = signal(false);
  private readonly height = signal(DESIGN_HEIGHT);
  /** The height the city is framed for. */
  private readonly frame = computed(() => (this.scaled() ? this.height() : DESIGN_HEIGHT));
  private readonly onScreen = signal(true);
  private readonly reducedMotion = prefersReducedMotion();
  private map?: MapLibreMap;
  private scale = 0;
  /** How far the camera drifts from the centre, in px: half of --spacing-64. */
  private reach = 0;
  private restartAt = -Infinity;
  /** Where the camera is, before the drift; null until the first frame. */
  private camera: { center: LngLat; zoom: number } | null = null;
  private lastDraw = 0;
  /** How much of the drift is in: none at first, so the map starts exactly on the still. */
  private drift = 0;

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const resize = new ResizeObserver(() => this.height.set(this.host.clientHeight));
      resize.observe(this.host);
      const seen = new IntersectionObserver(([entry]) => this.onScreen.set(entry!.isIntersecting));
      seen.observe(this.host);
      const interaction = onFirstInteraction(() => this.interacted.set(true));
      destroyRef.onDestroy(() => {
        resize.disconnect();
        seen.disconnect();
        interaction();
      });
    });

    effect((onCleanup) => {
      if (!this.store.started() || this.live()) return;
      if (!this.scaled()) return onCleanup(whenIdle(() => this.live.set(true)));
      if (this.interacted()) this.live.set(true);
    });

    // Riders come back in with a fade when they start over (a new snapshot, the loop again).
    effect(() => {
      this.store.restarts();
      this.restartAt = performance.now();
    });

    // 30 fps while on screen, once the map is live; nothing at all once scrolled past.
    effect((onCleanup) => {
      if (!this.live() || !this.onScreen()) return;
      let last = -Infinity;
      const loop = (now: number) => {
        frame = requestAnimationFrame(loop);
        if (!this.map || now - last < FRAME_MS) return;
        last = now;
        this.draw(now);
      };
      let frame = requestAnimationFrame(loop);
      onCleanup(() => cancelAnimationFrame(frame));
    });

    // The marker sizes follow the frame: 560 px tall, 420 on small screens.
    effect(() => {
      const height = this.frame();
      untracked(() => {
        if (this.map) this.addMarkers(height);
      });
    });

    effect(() => {
      const order = this.store.tracking.order();
      const restaurants = this.store.restaurants();
      untracked(() => this.map && setMarkerData(this.map, { places: places(order, restaurants) }));
    });
  }

  protected ready(map: MapLibreMap): void {
    this.map = map;
    this.reach = parseFloat(getComputedStyle(this.host).getPropertyValue('--spacing-64')) / 2;
    map.getCanvas().setAttribute('aria-label', 'Riders moving across central Delhi on a live map');
    this.addMarkers(this.frame());
    setMarkerData(map, {
      places: places(this.store.tracking.order(), this.store.restaurants()),
    });
    this.mapReady.set(true);
  }

  private addMarkers(height: number): void {
    const scale = landingHeroScale(height);
    if (scale === this.scale) return;
    this.scale = scale;
    addLandingHeroMarkers(this.map!, scale);
  }

  private draw(now: number): void {
    const map = this.map!;
    const opacity = Math.min(1, (now - this.restartAt) / FADE_MS);
    const order = this.store.tracking.order();
    const focusId = active(order) ? (order!.rider?.id ?? null) : null;
    const riders: Feature[] = [];
    let focus: LngLat | null = null;
    let bearing = 0;
    for (const r of this.store.motion.sample(now)) {
      if (r.id === focusId) {
        focus = [r.lng, r.lat];
        bearing = r.bearing;
        continue;
      }
      riders.push(
        point([r.lng, r.lat], {
          status: r.status === 'Available' ? 'available' : 'on-delivery',
          bearing: r.bearing,
          opacity,
        }),
      );
    }
    // The demo rider may not be in a batch yet: the order knows where they were.
    if (focusId !== null && !focus && order!.rider?.location) {
      focus = lngLat(order!.rider.location);
      bearing = order!.rider.bearing ?? 0;
    }
    const ahead = focus ? routeAhead(order!, focus) : [];
    setMarkerData(map, {
      riders: collection(riders),
      focus: focus ? collection([point(focus, { bearing, opacity })]) : empty,
      'focus-route': collection(ahead.length >= 2 ? [line(ahead)] : []),
    });
    // What the camera keeps in view: the way ahead, or the restaurant and drop while it searches.
    const keep = !active(order)
      ? []
      : ahead.length
        ? ahead
        : [lngLat(order!.restaurant.location), lngLat(order!.drop.location)];
    this.moveCamera(now, keep);
  }

  /** Eases the camera towards the order (or the design's frame), then drifts it round a circle. */
  private moveCamera(now: number, keep: LngLat[]): void {
    const map = this.map!;
    const base = this.zoom();
    let target = { center: CENTER, zoom: base };
    if (keep.length) {
      const fit = this.fit(keep, base);
      if (fit?.center && fit.zoom !== undefined) {
        const { lng, lat } = fit.center as { lng: number; lat: number };
        target = { center: [lng, lat], zoom: Math.max(fit.zoom, base - ZOOM_OUT) };
      }
    }
    // The first frame is the design's, where the still and the map start; it glides on from there.
    if (!this.camera) {
      this.camera = { center: CENTER, zoom: base };
      this.lastDraw = now;
    }
    const k = this.reducedMotion ? 1 : 1 - Math.exp(-(now - this.lastDraw) / FOLLOW_MS);
    this.lastDraw = now;
    this.drift += (1 - this.drift) * k;
    const from = this.camera;
    const camera = {
      center: [
        from.center[0] + (target.center[0] - from.center[0]) * k,
        from.center[1] + (target.center[1] - from.center[1]) * k,
      ] as LngLat,
      zoom: from.zoom + (target.zoom - from.zoom) * k,
    };
    this.camera = camera;
    if (this.reducedMotion) {
      map.jumpTo(camera);
      return;
    }
    const angle = (2 * Math.PI * now) / DRIFT_MS;
    const perPx = DEGREES_PER_PX / 2 ** camera.zoom;
    const cos = Math.cos(camera.center[1] * (Math.PI / 180));
    map.jumpTo({
      zoom: camera.zoom,
      center: [
        camera.center[0] + Math.cos(angle) * this.reach * this.drift * perPx,
        camera.center[1] + Math.sin(angle) * this.reach * this.drift * perPx * cos,
      ],
    });
  }

  /**
   * The camera for as much of `keep` as fits without pulling back more than ZOOM_OUT, from its
   * start: on a small frame the rider stays in view and the drop comes in as they get closer.
   */
  private fit(keep: LngLat[], base: number) {
    const options = { padding: this.padding(), maxZoom: base };
    const cameraFor = (n: number) => this.map!.cameraForBounds(bounds(keep.slice(0, n)), options);
    const fits = (n: number) => (cameraFor(n)?.zoom ?? -Infinity) >= base - ZOOM_OUT;
    if (fits(keep.length)) return cameraFor(keep.length);
    let lo = 1;
    let hi = keep.length;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
    return cameraFor(lo);
  }

  /** The room the riders chip leaves above and the tracking card below. */
  private padding(): { top: number; right: number; bottom: number; left: number } {
    const chip = this.host.querySelector<HTMLElement>('.riders');
    const card = this.host.querySelector<HTMLElement>('app-hero-card');
    const inset = chip?.offsetLeft ?? 0;
    const top = (chip ? chip.offsetTop + chip.offsetHeight : 0) + inset;
    const bottom = (card?.offsetHeight ?? 0) + inset * 2;
    // Never so much that nothing is left in between.
    const room = Math.max(0, this.host.clientHeight - inset * 4);
    const squeeze = Math.min(1, room / (top + bottom));
    return { top: top * squeeze, bottom: bottom * squeeze, left: inset * 2, right: inset * 2 };
  }
}

/** Runs `then` on the visitor's first move, touch, scroll or key press; returns a cancel. */
function onFirstInteraction(then: () => void): () => void {
  const types = ['pointermove', 'pointerdown', 'wheel', 'scroll', 'keydown'];
  const options = { capture: true, passive: true };
  const stop = () => types.forEach((type) => removeEventListener(type, once, options));
  const once = () => {
    stop();
    then();
  };
  types.forEach((type) => addEventListener(type, once, options));
  return stop;
}

/** Runs `then` once the browser has a moment with nothing to do; returns a cancel. */
function whenIdle(then: () => void): () => void {
  if (typeof requestIdleCallback !== 'function') {
    const timer = setTimeout(then);
    return () => clearTimeout(timer);
  }
  const idle = requestIdleCallback(then);
  return () => cancelIdleCallback(idle);
}

function line(coordinates: LngLat[]): Feature<LineString> {
  return { type: 'Feature', geometry: { type: 'LineString', coordinates }, properties: {} };
}

function bounds(points: LngLat[]): [LngLat, LngLat] {
  const lngs = points.map((p) => p[0]);
  const lats = points.map((p) => p[1]);
  return [
    [Math.min(...lngs), Math.min(...lats)],
    [Math.max(...lngs), Math.max(...lats)],
  ];
}

/** The way still to go: through the restaurant before the pickup, then on to the door. */
function routeAhead(order: OrderDetails, at: LngLat): LngLat[] {
  const route =
    order.route.length >= 2
      ? order.route.map(lngLat)
      : [lngLat(order.restaurant.location), lngLat(order.drop.location)];
  return order.status === 'Assigned'
    ? viaRestaurant(route, order.pickupRoute?.map(lngLat), at)
    : splitRoute(route, at)[1];
}

/** The restaurants nearby, and the demo order's own restaurant and drop while it's on the go. */
function places(order: OrderDetails | null, restaurants: { lat: number; lng: number }[]) {
  const features = restaurants.map((r) => point(lngLat(r), { kind: 'restaurant' }));
  if (active(order)) {
    features.push(point(lngLat(order!.restaurant.location), { kind: 'restaurant' }));
    features.push(point(lngLat(order!.drop.location), { kind: 'drop' }));
  }
  return collection(features);
}
