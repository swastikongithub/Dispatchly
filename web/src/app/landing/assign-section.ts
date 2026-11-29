import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { LucideCheck } from '@lucide/angular';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { LngLat } from '../dispatch/route-geometry';
import { MapView } from '../map/map-view';
import { tokens } from '../tokens';
import { ms } from '../ui/motion';
import { LandingLayout } from './landing-layout';
import { LandingMotion, REVEAL_S, STAGGER_S } from './landing-motion';

/** Saffron & Smoke in Khan Market (PLAN.md §12), the diagram's restaurant, at the map's centre. */
const RESTAURANT: LngLat = [77.227, 28.6003];
/** The design's diagram (landing.html, `#assign`) in its own units, around the restaurant. */
const VIEW = { x: 470, y: 296, width: 300, height: 269 };
const MIDDLE = { x: VIEW.x + VIEW.width / 2, y: VIEW.y + VIEW.height / 2 };
/**
 * On a phone the design's slice just holds the pills from "1.4 km" (x 545) to
 * "0.6 km · assigned" (to x 708); a narrower frame shrinks the diagram to keep them whole.
 */
const KEEP = Math.max(MIDDLE.x - 545, 708 - MIDDLE.x);
const AT = { x: 620, y: 430 };
const NEAREST = { x: 640, y: 452 };
/** The design puts the nearest rider 0.6 km away, so the map is drawn at that scale. */
const METRES_PER_UNIT = 600 / Math.hypot(NEAREST.x - AT.x, NEAREST.y - AT.y);
/** The equator in metres, and MapLibre's 512 px tiles: metres per px at zoom 0 is their ratio. */
const EQUATOR_M = 40_075_016.686;
const TILE_PX = 512;
const POP_S = ms(tokens.motion.duration.panel) / 1000;
const RING_STAGGER_S = ms(tokens.motion.duration.base) / 1000;

/**
 * Smart assignment (design `landing.png`, `#assign`): how the nearest free rider is found, with
 * the design's diagram over a real light map centred on the restaurant (§11.5). As it scrolls
 * into view the search rings expand outward, the line to the nearest free rider draws, and the
 * "assigned" chip and the toast pop in, once. Reduced motion: the finished diagram.
 */
@Component({
  selector: 'app-assign-section',
  imports: [LucideCheck, MapView],
  template: `
    <section #section id="assign" class="assign theme-light" aria-labelledby="assign-title">
      <div class="inner">
        <div class="text">
          <p class="eyebrow" data-reveal>Smart assignment</p>
          <h2 id="assign-title" class="title" data-reveal>
            The nearest free rider.<br />Every time.
          </h2>
          <p class="lead" data-reveal>
            When an order lands, Dispatchly searches outward from the restaurant, picks the closest
            rider who is free and locks them in.
          </p>
          <dl>
            <div data-reveal>
              <dt>Real distance, fast</dt>
              <dd>PostGIS searches a spatial index instead of checking every rider one by one.</dd>
            </div>
            <div data-reveal>
              <dt>One rider, one order</dt>
              <dd>
                Row-level locking means two orders landing at the same moment can’t grab the same
                person.
              </dd>
            </div>
            <div data-reveal>
              <dt>Automatic reassignment</dt>
              <dd>
                If a rider declines or drops offline, the order goes straight to the next nearest.
              </dd>
            </div>
          </dl>
        </div>
        <div #frame class="frame">
          @defer (on viewport(section)) {
            <app-map-view
              class="map"
              [class.ready]="mapReady()"
              theme="light"
              [center]="center"
              [zoom]="zoom()"
              [interactive]="false"
              (ready)="ready($event)"
            />
          }
          <svg
            #diagram
            class="diagram"
            [attr.viewBox]="viewBox()"
            preserveAspectRatio="xMidYMid slice"
            role="img"
            aria-label="A new order at Saffron and Smoke with four free riders nearby; the nearest, 0.6 km away, is assigned"
          >
            <g
              class="rings"
              [attr.stroke-width]="g.searchRings.stroke"
              [attr.stroke-dasharray]="g.searchRings.dash"
            >
              @for (r of g.searchRings.r; track r) {
                <circle [attr.cx]="at.x" [attr.cy]="at.y" [attr.r]="r" />
              }
            </g>
            <path class="link" d="M620 430 L640 452" [attr.stroke-width]="g.link.width" />
            <g class="busy" [attr.stroke-width]="g.busy.stroke">
              <circle cx="560" cy="410" [attr.r]="g.busy.r" />
              <circle cx="690" cy="520" [attr.r]="g.busy.r" />
              <circle cx="702" cy="438" [attr.r]="g.busy.r" />
            </g>
            <g class="free" [attr.stroke-width]="g.free.stroke">
              <circle cx="585" cy="485" [attr.r]="g.free.r" />
              <circle cx="700" cy="360" [attr.r]="g.free.r" />
              <circle cx="548" cy="372" [attr.r]="g.free.r" />
              <!-- The nearest, free until the line reaches them. -->
              <circle [attr.cx]="nearest.x" [attr.cy]="nearest.y" [attr.r]="g.free.r" />
            </g>
            <g class="assigned" [attr.transform]="'translate(' + nearest.x + ' ' + nearest.y + ')'">
              <circle
                class="halo"
                [attr.r]="g.assigned.haloR"
                [attr.fill-opacity]="g.assigned.haloOpacity"
              />
              <circle [attr.r]="g.assigned.r" [attr.stroke-width]="g.assigned.stroke" />
            </g>
            <g class="restaurant" [attr.transform]="'translate(' + at.x + ' ' + at.y + ')'">
              <rect
                [attr.x]="-g.restaurant.size / 2"
                [attr.y]="-g.restaurant.size / 2"
                [attr.width]="g.restaurant.size"
                [attr.height]="g.restaurant.size"
                [attr.rx]="g.restaurant.radius"
                [attr.stroke-width]="g.restaurant.stroke"
              />
              <circle [attr.r]="g.restaurant.dotR" />
            </g>
            <g class="pills" [attr.font-size]="g.pill.fontSize" [attr.stroke-width]="g.pill.stroke">
              <g>
                <rect
                  x="585"
                  y="409"
                  width="70"
                  [attr.height]="g.pill.height"
                  [attr.rx]="g.pill.radius"
                />
                <text x="620" y="417.2">Saffron &amp; Smoke</text>
              </g>
              <g class="chip">
                <rect
                  x="648"
                  y="446"
                  width="60"
                  [attr.height]="g.pill.height"
                  [attr.rx]="g.pill.radius"
                />
                <text x="678" y="454.2">0.6 km · assigned</text>
              </g>
              <g>
                <rect
                  x="545"
                  y="492"
                  width="30"
                  [attr.height]="g.pill.height"
                  [attr.rx]="g.pill.radius"
                />
                <text x="560" y="500.2">1.4 km</text>
              </g>
              <g>
                <rect
                  x="708"
                  y="354"
                  width="30"
                  [attr.height]="g.pill.height"
                  [attr.rx]="g.pill.radius"
                />
                <text x="723" y="362.2">2.3 km</text>
              </g>
              <g>
                <rect
                  x="503"
                  y="358"
                  width="30"
                  [attr.height]="g.pill.height"
                  [attr.rx]="g.pill.radius"
                />
                <text x="518" y="366.2">2.0 km</text>
              </g>
            </g>
          </svg>
          <p #toast class="toast">
            <span class="tick"
              ><svg lucideCheck [strokeWidth]="strokeHeavy" aria-hidden="true"></svg
            ></span>
            <span
              ><strong>Assigned to Aman Verma</strong><span class="sep muted"> · </span
              ><span class="muted">0.6&nbsp;km away, nearest of 4 free riders</span></span
            >
          </p>
        </div>
      </div>
    </section>
  `,
  styleUrl: './assign-section.css',
  host: { '[class.compact]': 'layout.compact()' },
})
export class AssignSection {
  protected readonly layout = inject(LandingLayout);
  protected readonly g = tokens.marker.geometry.landingAssign;
  protected readonly at = AT;
  protected readonly nearest = NEAREST;
  protected readonly center = RESTAURANT;
  protected readonly strokeHeavy = tokens.icon.strokeHeavy;
  protected readonly mapReady = signal(false);

  private readonly frame = viewChild.required<ElementRef<HTMLElement>>('frame');
  private readonly diagram = viewChild.required<ElementRef<SVGSVGElement>>('diagram');
  private readonly toast = viewChild.required<ElementRef<HTMLElement>>('toast');
  private readonly size = signal({ width: VIEW.width, height: VIEW.height });
  private map?: MapLibreMap;

  /** px per unit: the design's "slice", which fills the frame and crops the diagram to fit. */
  private readonly scale = computed(() => {
    const { width, height } = this.size();
    return Math.min(Math.max(width / VIEW.width, height / VIEW.height), width / (2 * KEEP));
  });
  protected readonly viewBox = computed(() => {
    const { width, height } = this.size();
    const [w, h] = [width / this.scale(), height / this.scale()];
    return `${MIDDLE.x - w / 2} ${MIDDLE.y - h / 2} ${w} ${h}`;
  });
  /** The zoom at which one unit of the diagram is METRES_PER_UNIT on the map. */
  protected readonly zoom = computed(() => {
    const metresPerPx = METRES_PER_UNIT / this.scale();
    const latitude = (RESTAURANT[1] * Math.PI) / 180;
    return Math.log2((EQUATOR_M * Math.cos(latitude)) / (TILE_PX * metresPerPx));
  });

  constructor() {
    const motion = inject(LandingMotion);
    const destroyRef = inject(DestroyRef);

    effect(() => {
      const zoom = this.zoom();
      untracked(() => this.map?.jumpTo({ center: RESTAURANT, zoom }));
    });

    afterNextRender(async () => {
      const frame = this.frame().nativeElement;
      const resize = new ResizeObserver(() =>
        this.size.set({ width: frame.clientWidth, height: frame.clientHeight }),
      );
      resize.observe(frame);
      destroyRef.onDestroy(() => resize.disconnect());

      if (motion.reduced) return;
      const { gsap, ScrollTrigger } = await motion.load();
      if (destroyRef.destroyed) return;
      const svg = this.diagram().nativeElement;
      const rings = svg.querySelectorAll('.rings circle');
      const link = svg.querySelector<SVGPathElement>('.link')!;
      const pops = svg.querySelectorAll('.assigned, .chip');
      const toast = this.toast().nativeElement;
      const length = link.getTotalLength();
      const rise = parseFloat(getComputedStyle(frame).getPropertyValue('--spacing-24'));
      // Start states are set, not tweened "from": a ScrollTrigger refresh before the reveal
      // would otherwise put the finished diagram on screen.
      const context = gsap.context(() => {
        gsap.set(rings, { attr: { r: 0 }, opacity: 0 });
        gsap.set(link, { strokeDasharray: length, strokeDashoffset: length });
        gsap.set(pops, { opacity: 0, scale: 0, transformOrigin: '50% 50%' });
        gsap.set(toast, { opacity: 0, y: rise });
        const timeline = gsap.timeline({ paused: true, defaults: { ease: 'enter' } });
        rings.forEach((ring, i) =>
          timeline.to(
            ring,
            { attr: { r: this.g.searchRings.r[i]! }, opacity: 1, duration: REVEAL_S },
            i * RING_STAGGER_S,
          ),
        );
        timeline
          .to(link, { strokeDashoffset: 0, duration: REVEAL_S })
          .to(pops, { opacity: 1, scale: 1, duration: POP_S, stagger: STAGGER_S }, `-=${POP_S / 2}`)
          .to(toast, { opacity: 1, y: 0, duration: REVEAL_S });
        ScrollTrigger.create({
          trigger: frame,
          start: 'top 70%',
          once: true,
          onEnter: () => timeline.play(),
        });
      }, frame);
      destroyRef.onDestroy(() => context.revert());
    });
  }

  protected ready(map: MapLibreMap): void {
    this.map = map;
    // The diagram over it says what it shows.
    map.getCanvas().setAttribute('aria-hidden', 'true');
    map.jumpTo({ center: RESTAURANT, zoom: this.zoom() });
    this.mapReady.set(true);
  }
}
