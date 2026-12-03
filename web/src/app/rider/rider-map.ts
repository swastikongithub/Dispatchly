import {
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import type { Feature, FeatureCollection, LineString, Point } from 'geojson';
import type {
  LngLatBoundsLike,
  Map as MapLibreMap,
  MapLibreEvent,
  PaddingOptions,
} from 'maplibre-gl';
import { lngLat, splitRoute, viaRestaurant, type LngLat } from '../dispatch/route-geometry';
import { MapView, centralDelhi } from '../map/map-view';
import {
  addMarkers,
  radarPulse,
  riderPillHalfWidth,
  setMarkerData,
  viewScale,
} from '../map/markers';
import { tokens } from '../tokens';
import { prefersReducedMotion } from '../ui/motion';
import { RiderStore, type RiderTask } from './rider-store';

const ms = (duration: string) => parseFloat(duration);
const CAMERA = ms(tokens.motion.duration.camera);
const REFRAME = ms(tokens.motion.duration.cameraReframeMin);
/** A new route draws in from the rider while the camera flies to it (PLAN.md §5.4). */
const DRAW = CAMERA;
const FIT_MAX_ZOOM = 15;
/** Waiting or offline, the camera sits on the rider at street level. */
const SELF_ZOOM = 14;

const g = tokens.marker.geometry.rider;
const INSET = parseFloat(tokens.layout.phoneOverlayInset);
/** Room above and below framed places for the pills over their pins, clear of the screen's edge. */
const FIT_MARGIN = Math.round(
  (g.drop.r + g.drop.stroke + g.pill.height) * viewScale('rider') + INSET,
);
/** The drop's pill, as in the design. */
const DROP_LABEL = 'Drop';

const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };
const beforePickup = (task: RiderTask) => task.status === 'Assigned';

/**
 * The rider app's dark map (PLAN.md §5.4): the rider, and with a task the restaurant, the drop and
 * the dashed way there, which draws in from the rider when the task arrives. While she waits for
 * orders a slow radar ring goes round her; offline, the map dims. The camera keeps the task in
 * view in the room the sheet leaves until the rider moves the map (`following` turns false).
 */
@Component({
  selector: 'app-rider-map',
  imports: [MapView],
  template: `<app-map-view
    class="map"
    theme="dark"
    [center]="start"
    [zoom]="startZoom"
    (ready)="ready($event)"
  />`,
  host: { '[class.dimmed]': 'dimmed()' },
  styles: `
    :host {
      display: block;
    }
    .map {
      position: absolute;
      inset: 0;
      transition: opacity var(--duration-panel) var(--ease-standard);
    }
    :host(.dimmed) .map {
      opacity: var(--opacity-markers-disconnected);
    }
    :host ::ng-deep .maplibregl-ctrl-bottom-right {
      bottom: var(--credit-bottom, 0);
      transition: bottom var(--duration-panel) var(--ease-standard);
    }
    @media (prefers-reduced-motion: reduce) {
      .map {
        transition: none;
      }
    }
  `,
})
export class RiderMap {
  private readonly store = inject(RiderStore);

  readonly padding = input<Required<PaddingOptions>>({ top: 0, right: 0, bottom: 0, left: 0 });
  readonly dimmed = input(false);
  /** False once the rider has moved the map, until she recenters it. */
  readonly following = signal(true);

  protected readonly start = centralDelhi;
  protected readonly startZoom = 12;

  private readonly reducedMotion = prefersReducedMotion();
  private map?: MapLibreMap;
  private readonly loaded = signal(false);
  private moving = false;
  private drawn = '';
  /** When the current task's route started drawing in. */
  private drawStart = -Infinity;

  private readonly waiting = computed(
    () => !this.store.task() && this.store.self()?.status === 'Available',
  );
  /** What changes what the camera frames: the task and its step, or being without one. */
  private readonly framing = computed(() => {
    const task = this.store.task();
    const self = this.store.self();
    if (!self) return '';
    return task ? `${task.code}|${task.status}|${self.status}` : 'self';
  });

  /** Room either side of the framed places for the widest of their pills. */
  private readonly sideMargin = computed(() => {
    const task = this.store.task();
    const labels = task && beforePickup(task) ? [task.restaurant.name, DROP_LABEL] : [DROP_LABEL];
    return Math.max(FIT_MARGIN, ...labels.map((l) => Math.round(riderPillHalfWidth(l) + INSET)));
  });

  /** For screen readers, as the design's "Map: you are at Second Pour Café in Paharganj; …". */
  private readonly label = computed(() => {
    const task = this.store.task();
    if (!task) return 'Map: where you are';
    const drop = `the drop is in ${task.drop.area}`;
    if (!beforePickup(task)) return `Map: the way to the drop in ${task.drop.area}`;
    const place = `${task.restaurant.name} in ${task.restaurant.area}`;
    return this.store.self()?.status === 'AtRestaurant'
      ? `Map: you are at ${place}; ${drop}`
      : `Map: the way to ${place}; ${drop}`;
  });

  constructor() {
    const destroyRef = inject(DestroyRef);
    let frame = 0;
    let stopRadar = () => {};
    const reframe = setInterval(() => {
      if (this.loaded() && this.following() && !this.moving) this.frame(false);
    }, REFRAME);
    destroyRef.onDestroy(() => {
      cancelAnimationFrame(frame);
      clearInterval(reframe);
      stopRadar();
      this.map?.off('movestart', this.onMoveStart).off('moveend', this.onMoveEnd);
    });

    effect(() => {
      if (!this.loaded()) return;
      const loop = () => {
        frame = requestAnimationFrame(loop);
        this.draw();
      };
      frame = requestAnimationFrame(loop);
    });

    // A new task draws its route in from the rider.
    let shown: string | null = null;
    effect(() => {
      const code = this.store.task()?.code ?? null;
      if (code && code !== shown)
        this.drawStart = this.reducedMotion ? -Infinity : performance.now();
      shown = code;
    });

    effect(() => {
      if (!this.loaded()) return;
      const task = this.store.task();
      untracked(() => setMarkerData(this.map!, { places: this.places(task) }));
    });

    effect(() => {
      if (!this.loaded()) return;
      const waiting = this.waiting();
      untracked(() => {
        stopRadar();
        stopRadar = waiting ? radarPulse(this.map!) : () => {};
      });
    });

    // A new task or step is framed straight away; so is the rider herself when she has none.
    effect(() => {
      if (!this.loaded() || !this.framing()) return;
      untracked(() => {
        this.following.set(true);
        this.frame(true);
      });
    });

    effect(() => {
      if (!this.loaded()) return;
      const padding = this.padding();
      untracked(() => this.pad(padding));
    });

    effect(() => {
      if (!this.loaded()) return;
      const label = this.label();
      untracked(() => this.map!.getCanvas().setAttribute('aria-label', label));
    });
  }

  recenter(): void {
    this.following.set(true);
    if (this.loaded()) this.frame(true);
  }

  protected ready(map: MapLibreMap): void {
    this.map = map;
    addMarkers(map, 'dark', 'rider');
    map.on('movestart', this.onMoveStart);
    map.on('moveend', this.onMoveEnd);
    map.jumpTo({ padding: this.padding() });
    this.loaded.set(true);
  }

  private readonly onMoveStart = (event: MapLibreEvent<unknown> & { originalEvent?: unknown }) => {
    if (!event.originalEvent) return;
    this.moving = false;
    this.following.set(false);
  };

  private readonly onMoveEnd = () => {
    this.moving = false;
  };

  /** Where the rider is drawn now: between her last positions, or where the day last saw her. */
  private self(): LngLat | null {
    const self = this.store.self();
    if (!self) return null;
    const frame = this.store.motion.sampleOne(self.id, performance.now());
    return frame ? [frame.lng, frame.lat] : lngLat(self.location);
  }

  private draw(): void {
    const task = this.store.task();
    const at = this.self();
    const drawn = Math.min(1, (performance.now() - this.drawStart) / DRAW);
    const key = `${task?.code}|${task?.status}|${at?.join()}|${this.waiting()}|${drawn}`;
    if (key === this.drawn) return;
    this.drawn = key;
    const riders: FeatureCollection = at
      ? {
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: at },
              properties: { waiting: this.waiting() },
            },
          ],
        }
      : empty;
    setMarkerData(this.map!, { riders, routes: this.routes(task, at, drawn) });
  }

  /** Ahead of the rider: to the restaurant and on to the drop, then what's left to the drop. */
  private routes(task: RiderTask | null, at: LngLat | null, drawn: number): FeatureCollection {
    if (!task || !at) return empty;
    const route =
      task.route.length >= 2
        ? task.route.map(lngLat)
        : [lngLat(task.restaurant.location), lngLat(task.drop.location)];
    const ahead = beforePickup(task)
      ? viaRestaurant(route, task.pickupRoute?.map(lngLat), at)
      : splitRoute(route, at)[1];
    const line: Feature<LineString> = {
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: drawn < 1 ? partOf(ahead, drawn) : ahead },
      properties: { kind: 'active' },
    };
    return { type: 'FeatureCollection', features: [line] };
  }

  /** The restaurant until the pickup, and the drop. */
  private places(task: RiderTask | null): FeatureCollection {
    if (!task) return empty;
    const features: Feature<Point>[] = [
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: lngLat(task.drop.location) },
        properties: { kind: 'drop', label: DROP_LABEL },
      },
    ];
    if (beforePickup(task)) {
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: lngLat(task.restaurant.location) },
        properties: { kind: 'restaurant', label: task.restaurant.name },
      });
    }
    return { type: 'FeatureCollection', features };
  }

  private frame(fly: boolean): void {
    const map = this.map!;
    const task = this.store.task();
    const at = this.self();
    if (!at) return;
    const padding = this.padding();
    let camera: { center: LngLat | ReturnType<MapLibreMap['getCenter']>; zoom: number };
    if (!task) {
      camera = { center: at, zoom: SELF_ZOOM };
    } else {
      const drop = lngLat(task.drop.location);
      const points = beforePickup(task) ? [at, lngLat(task.restaurant.location), drop] : [at, drop];
      const bounds: LngLatBoundsLike = [
        [Math.min(...points.map((p) => p[0])), Math.min(...points.map((p) => p[1]))],
        [Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))],
      ];
      const side = this.sideMargin();
      const fit = map.cameraForBounds(bounds, {
        padding: {
          top: padding.top + FIT_MARGIN,
          right: padding.right + side,
          bottom: padding.bottom + FIT_MARGIN,
          left: padding.left + side,
        },
        absolutePadding: true,
        maxZoom: FIT_MAX_ZOOM,
      });
      if (fit?.center === undefined || fit.zoom === undefined) return;
      camera = { center: fit.center as ReturnType<MapLibreMap['getCenter']>, zoom: fit.zoom };
    }
    const options = { ...camera, padding };
    if (this.reducedMotion) {
      map.jumpTo(options);
      return;
    }
    if (fly) map.flyTo({ ...options, duration: CAMERA, essential: false });
    else map.easeTo({ ...options, duration: CAMERA });
    this.moving = map.isMoving();
  }

  private pad(padding: Required<PaddingOptions>): void {
    const map = this.map!;
    if (this.following()) {
      this.frame(false);
      return;
    }
    const { clientWidth: width, clientHeight: height } = map.getContainer();
    const center = map.unproject([
      (width + padding.left - padding.right) / 2,
      (height + padding.top - padding.bottom) / 2,
    ]);
    map.jumpTo({ center, padding });
  }
}

/** The first `fraction` of a line, by length. */
function partOf(line: LngLat[], fraction: number): LngLat[] {
  if (fraction <= 0 || line.length < 2) return line.slice(0, 1).concat(line.slice(0, 1));
  const lengths = line.slice(1).map((p, i) => Math.hypot(p[0] - line[i]![0], p[1] - line[i]![1]));
  let left = lengths.reduce((a, b) => a + b, 0) * fraction;
  const part: LngLat[] = [line[0]!];
  for (let i = 0; i < lengths.length; i++) {
    const [a, b, length] = [line[i]!, line[i + 1]!, lengths[i]!];
    if (left >= length) {
      part.push(b);
      left -= length;
      continue;
    }
    const t = length ? left / length : 0;
    part.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    break;
  }
  return part;
}
