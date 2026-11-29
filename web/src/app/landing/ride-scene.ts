import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  signal,
} from '@angular/core';
import type { gsap as Gsap } from 'gsap';
import { tokens } from '../tokens';
import { LandingLayout } from './landing-layout';

/** The scene's own units: 120 tall at every size, as wide as the strip is in proportion. */
const HEIGHT = 120;
const GROUND = 116;
const RIDER = { width: 96, height: 88, box: { x: 14, y: 36 } };
const CAFE = { width: 112, height: 84, door: { x: 90, y: 70 } };
const HOUSE = { width: 80, height: 100 };
/** The customer's phone, floating over step 1, and where its pin lands on the screen. */
const PHONE = { width: 52, height: 88, lift: 12, pin: { x: 26, y: 44 } };
/** The gap between the steps under the strip (--spacing-32), in the scene's units. */
const STEP_GAP = 32;
/** The search spreads out from the café in three rings, a little past the rider. */
const RINGS = [0, 1, 2];
const RING_REACH = 40;
const WHEEL_RADIUS = 12;
/** The customer steps out of the door, then reaches for the parcel. */
const STEP_OUT = -20;
const REACH = 75;
const HAND = { x: 25 + STEP_OUT - 16 * Math.sin((REACH * Math.PI) / 180), y: 68 };
/** The city behind the street: blocks side by side, repeated across the strip. */
const SKYLINE = [
  [56, 52],
  [40, 76],
  [72, 40],
  [48, 64],
  [64, 88],
  [44, 48],
  [60, 70],
  [52, 58],
] as const;
/** How far the city drifts behind the rider over the whole story: a little depth. */
const PARALLAX = -32;
const STRIPES = Array.from({ length: 8 }, (_, i) => ({
  d: `M${4 + i * 13} 22h13v12a6.5 6.5 0 0 1-13 0z`,
  orange: i % 2 === 0,
}));

/**
 * The ride through "How it works" (§5.5, approved concept): a flat street in the design's
 * colours, a scene over each step. Wide, the customer's phone drops its pin and the order flies
 * to the café; the search spreads out from the café in rings until it reaches a free rider
 * (blue, as on the map), who gets the ping, turns orange and rides over; the parcel goes into
 * the Dispatchly box, and the rider rides on and hands it over at the customer's door.
 * Decorative: the steps beside it say the same in words. The section scrubs its timeline.
 */
@Component({
  selector: 'app-ride-scene',
  template: `
    <svg [attr.viewBox]="'0 0 ' + span() + ' ' + height" aria-hidden="true">
      <path class="city" [attr.d]="skyline()" />
      <g class="search" [attr.stroke-width]="rings.stroke" [attr.stroke-dasharray]="rings.dash">
        @for (ring of searchRings; track ring) {
          <circle [attr.cx]="cafeCentre()" [attr.cy]="ground - cafe.height / 2" r="0" />
        }
      </g>
      <line class="ground" x1="0" [attr.x2]="span()" [attr.y1]="ground" [attr.y2]="ground" />

      @if (!layout.compact()) {
        <g [attr.transform]="'translate(' + phoneLeft() + ' ' + phoneTop + ')'">
          <ellipse
            class="shadow"
            [attr.cx]="phone.width / 2"
            [attr.cy]="ground - phoneTop"
            rx="20"
            ry="3"
          />
          <g class="phone">
            <rect class="ink" [attr.width]="phone.width" [attr.height]="phone.height" rx="9" />
            <rect class="screen" x="4" y="6" width="44" height="76" rx="5" />
            <path class="road" d="M4 24h44M30 6v76M4 62l44-16" />
            <rect class="cta" x="9" y="68" width="34" height="9" rx="4.5" />
            <circle class="drop-ring" [attr.cx]="phone.pin.x" [attr.cy]="phone.pin.y" r="6" />
            <g class="pin">
              <path class="orange" d="M26 44c-5.5-6-8-9.5-8-13a8 8 0 0 1 16 0c0 3.5-2.5 7-8 13z" />
              <circle class="paper-fill" cx="26" cy="31" r="3" />
            </g>
          </g>
        </g>
        <circle class="order" r="5" />
      }

      <g [attr.transform]="'translate(' + cafeLeft() + ' ' + (ground - cafe.height) + ')'">
        <rect class="facade" x="4" y="22" width="104" height="62" />
        <rect class="ink" y="10" width="112" height="12" rx="2" />
        @for (stripe of stripes; track $index) {
          <path [class]="stripe.orange ? 'awning orange' : 'awning'" [attr.d]="stripe.d" />
        }
        <rect class="pane" x="14" y="46" width="46" height="26" rx="2" />
        <rect class="ink" x="78" y="44" width="24" height="40" />
        <g class="ticket">
          <path class="paper" d="M47-30h20v22l-3.3-2.2-3.3 2.2-3.4-2.2-3.3 2.2-3.4-2.2-3.3 2.2z" />
          <path class="lines" d="M51.5-24h11M51.5-18.5h7" />
          <circle class="dot" cx="67" cy="-30" r="4" />
        </g>
      </g>

      <g [attr.transform]="'translate(' + houseLeft() + ' ' + (ground - house.height) + ')'">
        <rect class="facade" y="8" width="80" height="92" />
        <rect class="ink" x="-3" y="2" width="86" height="8" rx="2" />
        <rect class="pane" x="52" y="24" width="18" height="18" rx="2" />
        <rect class="inside" x="14" y="34" width="34" height="66" />
        <g class="door">
          <rect class="ink" x="14" y="34" width="34" height="66" />
          <circle class="light" cx="42" cy="68" r="2" />
        </g>
        <g class="customer">
          <circle class="ink" cx="31" cy="50" r="7" />
          <path class="ink" d="M22 100V70q0-10 9-10t9 10v30z" />
          <path class="arm" d="M25 64v16" />
        </g>
        <g class="check">
          <circle class="orange" [attr.cx]="31 + stepOut" cy="27" r="9" />
          <path class="tick" [attr.d]="'M' + (26.5 + stepOut) + ' 27l3 3 5.5-6'" />
        </g>
      </g>

      <g [attr.transform]="'translate(0 ' + (ground - rider.height) + ')'">
        <g class="rider">
          <path class="speed" d="M-22 44h14M-32 54h22M-20 64h12" />
          <g class="box">
            <rect class="ink" y="22" width="28" height="28" rx="5" />
            <svg x="5" y="27" width="18" height="18" [attr.viewBox]="markBox">
              <circle
                class="ring"
                [attr.cx]="mark.ring.cx"
                [attr.cy]="mark.ring.cy"
                [attr.r]="mark.ring.r"
                [attr.stroke-width]="mark.ring.stroke"
              />
              <circle
                class="mark-dot"
                [attr.cx]="mark.dot.cx"
                [attr.cy]="mark.dot.cy"
                [attr.r]="mark.dot.r"
                [attr.stroke-width]="mark.dot.stroke"
              />
            </svg>
          </g>
          <path class="ink" d="M4 72c0-14 8-20 22-20h24c4 0 5 4 3 8l-5 12z" />
          <rect class="ink" x="44" y="66" width="24" height="6" rx="3" />
          <path class="ink" d="M62 72h6l9-38-6-2z" />
          <path class="fender" d="M66 68q13-10 26 0" />
          <path class="bar" d="M66 31l14-4" />
          <circle class="light" cx="78" cy="38" r="3" />
          <rect class="seat" x="14" y="46" width="34" height="7" rx="3.5" />
          <path class="leg" d="M30 50l20 2 4 14" />
          <g class="jacket free">
            <path d="M22 50l6-24q2-6 9-5l7 3q3 2 2 6l-4 20z" />
            <path class="sleeve" d="M40 27l15 9 13-5" />
          </g>
          <g class="jacket busy">
            <path d="M22 50l6-24q2-6 9-5l7 3q3 2 2 6l-4 20z" />
            <path class="sleeve" d="M40 27l15 9 13-5" />
          </g>
          <circle class="ink" cx="69" cy="30.5" r="3" />
          <circle class="ink" cx="38" cy="13" r="9.5" />
          <rect class="light" x="40" y="10" width="9" height="6" rx="3" />
          <circle class="ping" cx="38" cy="13" r="12" />
          <g class="got">
            <circle class="orange" cx="38" cy="-12" r="9" />
            <path class="tick" d="M33.5-12l3 3 5.5-6" />
          </g>
          @for (cx of wheels; track cx) {
            <g class="wheel">
              <circle class="ink" [attr.cx]="cx" cy="76" r="12" />
              <circle class="light" [attr.cx]="cx" cy="76" r="7" />
              <path
                class="spokes"
                [attr.d]="'M' + cx + ' 76v-6.5M' + cx + ' 76l5.6 3.2M' + cx + ' 76l-5.6 3.2'"
              />
            </g>
          }
        </g>
      </g>

      <g class="parcel">
        <rect class="kraft" x="-7" y="-7" width="14" height="14" rx="2" />
        <path class="handle" d="M-3.5-7v-2.5a3.5 3.5 0 0 1 7 0V-7" />
      </g>
    </svg>
  `,
  styles: `
    :host {
      display: block;
    }
    svg {
      display: block;
      width: 100%;
      height: 100%;
      overflow: hidden;
    }
    .ground {
      stroke: var(--color-light-border);
    }
    .city {
      fill: var(--color-light-surface-alt);
    }
    .ink {
      fill: var(--color-light-text-primary);
    }
    .light {
      fill: var(--color-light-track-on-surface-alt);
    }
    .orange {
      fill: var(--color-accent-orange);
    }
    .facade,
    .pane,
    .awning,
    .paper {
      stroke: var(--color-light-text-primary);
      stroke-width: var(--border-width-step-badge);
    }
    .facade {
      fill: var(--color-light-surface-alt);
    }
    .pane {
      fill: var(--color-light-track-on-surface-alt);
    }
    .awning,
    .paper {
      fill: var(--color-light-surface);
    }
    .awning.orange {
      fill: var(--color-accent-orange);
    }
    .inside {
      fill: var(--color-light-text-secondary);
    }
    .seat {
      fill: var(--color-light-text-secondary);
    }
    path:is(.lines, .fender, .bar, .leg, .sleeve, .arm, .tick, .handle, .speed, .spokes) {
      fill: none;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .lines,
    .spokes {
      stroke: var(--color-light-text-primary);
      stroke-width: var(--border-width-step-badge);
    }
    .fender,
    .bar,
    .arm {
      stroke: var(--color-light-text-primary);
      stroke-width: var(--spacing-4);
    }
    .leg {
      stroke: var(--color-light-text-primary);
      stroke-width: var(--spacing-8);
    }
    .free {
      fill: var(--color-status-available-on-light);
      stroke: var(--color-status-available-on-light);
    }
    .busy {
      fill: var(--color-status-on-delivery);
      stroke: var(--color-status-on-delivery);
      opacity: 0;
    }
    .sleeve {
      stroke-width: var(--spacing-6);
    }
    .dot {
      fill: var(--color-accent-orange);
    }
    .ping {
      fill: none;
      stroke: var(--color-status-on-delivery);
      stroke-width: var(--spacing-2);
      opacity: 0;
    }
    .speed {
      stroke: var(--color-status-busy-on-light);
      stroke-width: var(--spacing-3);
      opacity: 0;
    }
    .ring {
      fill: none;
      stroke: var(--color-dark-text-primary-landing);
    }
    .mark-dot {
      fill: var(--color-accent-orange);
      stroke: var(--color-light-text-primary);
    }
    .tick {
      stroke: var(--color-light-text-primary);
      stroke-width: var(--icon-stroke-emphasis);
    }
    .kraft {
      fill: var(--color-accent-orange-text-on-light);
    }
    .handle {
      stroke: var(--color-accent-orange-text-on-light);
      stroke-width: var(--border-width-step-badge);
    }
    .search {
      fill: none;
      stroke: var(--color-marker-light-search-rings);
    }
    .shadow {
      fill: var(--color-light-track-on-surface-alt);
    }
    .screen,
    .paper-fill {
      fill: var(--color-light-surface);
    }
    .road {
      fill: none;
      stroke: var(--color-light-track-on-surface-alt);
      stroke-width: var(--spacing-3);
    }
    .cta,
    .order {
      fill: var(--color-accent-orange);
    }
    .drop-ring {
      fill: none;
      stroke: var(--color-accent-orange);
      stroke-width: var(--spacing-2);
    }
    .ticket,
    .customer,
    .check,
    .parcel,
    .pin,
    .drop-ring,
    .order,
    .got {
      opacity: 0;
    }
  `,
})
export class RideScene {
  protected readonly layout = inject(LandingLayout);
  private readonly host: HTMLElement = inject(ElementRef).nativeElement;

  protected readonly height = HEIGHT;
  protected readonly ground = GROUND;
  protected readonly rider = RIDER;
  protected readonly cafe = CAFE;
  protected readonly house = HOUSE;
  protected readonly phone = PHONE;
  protected readonly phoneTop = GROUND - PHONE.lift - PHONE.height;
  protected readonly searchRings = RINGS;
  protected readonly rings = tokens.marker.geometry.landingAssign.searchRings;
  protected readonly stripes = STRIPES;
  protected readonly stepOut = STEP_OUT;
  protected readonly wheels = [20, 78];
  protected readonly mark = tokens.brand.mark;
  protected readonly markBox = `0 0 ${tokens.brand.mark.viewBox} ${tokens.brand.mark.viewBox}`;

  /** The strip's width in the scene's units. */
  protected readonly span = signal(1200);
  /** Wide, the café stands over step 3; on a phone, at the left edge. */
  protected readonly cafeCentre = computed(() =>
    this.layout.compact() ? CAFE.width / 2 - 24 : this.column(2),
  );
  /** The phone floats over step 1. */
  protected readonly phoneLeft = computed(() => this.column(0) - PHONE.width / 2);
  protected readonly cafeLeft = computed(() => this.cafeCentre() - CAFE.width / 2);
  protected readonly houseLeft = computed(() => this.span() - HOUSE.width);
  /** One path for the whole skyline, a little wider than the strip for the drift. */
  protected readonly skyline = computed(() => {
    let d = '';
    for (let x = 0, i = 0; x < this.span() - PARALLAX; i++) {
      const [width, height] = SKYLINE[i % SKYLINE.length]!;
      d += `M${x} ${GROUND}v${-height}h${width}v${height}z`;
      x += width;
    }
    return d;
  });

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const measure = () => {
        const { width, height } = this.host.getBoundingClientRect();
        if (height) this.span.set(Math.round((width * HEIGHT) / height));
      };
      measure();
      const resize = new ResizeObserver(measure);
      resize.observe(this.host);
      destroyRef.onDestroy(() => resize.disconnect());
    });
  }

  /** The middle of step `i`'s column (0 to 3) on a wide screen, in the scene's units. */
  private column(i: number): number {
    const width = (this.span() - 3 * STEP_GAP) / 4;
    return Math.round(i * (width + STEP_GAP) + width / 2);
  }

  /** Where the rider stands at each point of the story, in the scene's units. */
  private stops() {
    // Wide, the rider waits over step 2; on a phone there's no room to wait: the rider rides in.
    const start = this.layout.compact() ? -RIDER.width - 36 : this.column(1) - RIDER.width / 2;
    // Parked just past the café, the box clear of its door.
    const cafe = this.cafeLeft() + CAFE.width + 4;
    const door = this.houseLeft() - RIDER.width - 10;
    return { start, cafe, door };
  }

  /**
   * The story on a timeline four beats long, one beat a step: placed, assigned, picked up,
   * delivered. Positions are read again whenever the timeline is invalidated (a resize).
   */
  timeline(gsap: typeof Gsap): gsap.core.Timeline {
    const q = gsap.utils.selector(this.host);
    const rider = q('.rider');
    const wheels = q('.wheel');
    const speed = q('.speed');
    const parcel = q('.parcel');
    const turn = (distance: number) => (distance / (2 * Math.PI * WHEEL_RADIUS)) * 360;
    const at = (x: () => number, y: number) => ({ x, y });
    const box = (stop: 'cafe' | 'door') =>
      at(() => this.stops()[stop] + RIDER.box.x, GROUND - RIDER.height + RIDER.box.y);
    const cafeDoor = at(() => this.cafeLeft() + CAFE.door.x, GROUND - CAFE.height + CAFE.door.y);
    const hand = at(() => this.houseLeft() + HAND.x, GROUND - HOUSE.height + HAND.y);

    const tl = gsap.timeline({ defaults: { ease: 'none' } });
    const ride = (stop: 'cafe' | 'door', t: number, duration: number) => {
      const ease = 'power1.inOut';
      tl.to(rider, { x: () => this.stops()[stop], duration, ease }, t)
        .to(
          wheels,
          { rotation: () => turn(this.stops()[stop] - this.stops().start), duration, ease },
          t,
        )
        .to(speed, { opacity: 1, duration: 0.1 }, t + 0.1)
        .to(speed, { opacity: 0, duration: 0.1 }, t + duration - 0.2);
    };
    const toss = (from: ReturnType<typeof at>, to: ReturnType<typeof at>, t: number) => {
      const lift = 26;
      tl.set(parcel, { x: from.x, y: from.y, opacity: 1, scale: 0 }, t)
        .to(parcel, { scale: 1, duration: 0.06 }, t)
        .to(parcel, { x: to.x, duration: 0.3 }, t + 0.06)
        .to(
          parcel,
          { y: Math.min(from.y, to.y) - lift, duration: 0.15, ease: 'power2.out' },
          t + 0.06,
        )
        .to(parcel, { y: to.y, duration: 0.15, ease: 'power2.in' }, t + 0.21);
    };

    gsap.set(wheels, { transformOrigin: '50% 50%' });
    tl.set(rider, { x: () => this.stops().start }, 0);
    // 1 · Placed: on the phone the pin drops and the order flies to the café, where it lands.
    let landed = 0.15;
    if (!this.layout.compact()) {
      const pin = at(() => this.phoneLeft() + PHONE.pin.x, this.phoneTop + PHONE.pin.y - 14);
      const ticket = at(() => this.cafeLeft() + 57, GROUND - CAFE.height - 18);
      tl.to(q('.cta'), { opacity: 0.6, duration: 0.05 }, 0.05)
        .to(q('.cta'), { opacity: 1, duration: 0.05 }, 0.1)
        .fromTo(
          q('.pin'),
          { opacity: 0, y: -24 },
          { opacity: 1, y: 0, duration: 0.25, ease: 'bounce.out' },
          0.1,
        )
        .fromTo(
          q('.drop-ring'),
          { opacity: 1, scale: 0.4, transformOrigin: '50% 50%' },
          { opacity: 0, scale: 2.4, duration: 0.3, immediateRender: false },
          0.33,
        )
        .set(q('.order'), { x: pin.x, y: pin.y, opacity: 1 }, 0.45)
        .to(q('.order'), { x: ticket.x, duration: 0.35, ease: 'power1.inOut' }, 0.45)
        .to(q('.order'), { y: 8, duration: 0.17, ease: 'power2.out' }, 0.45)
        .to(q('.order'), { y: ticket.y, duration: 0.18, ease: 'power2.in' }, 0.62)
        .set(q('.order'), { opacity: 0 }, 0.8);
      landed = 0.78;
    }
    tl.fromTo(
      q('.ticket'),
      { opacity: 0, scale: 0, transformOrigin: '50% 100%' },
      { opacity: 1, scale: 1, duration: 0.2, ease: 'back.out(2)' },
      landed,
    );
    // 2 · Assigned: the search spreads out from the café until it reaches the nearest free
    // rider, who gets the ping, turns orange and rides over.
    const reach = () =>
      Math.abs(this.cafeCentre() - (this.stops().start + RIDER.width / 2)) + RING_REACH;
    const rings = q('.search circle');
    for (const i of RINGS) {
      tl.fromTo(
        rings[i]!,
        { attr: { r: 0 }, opacity: 1 },
        { attr: { r: reach }, opacity: 0, duration: 0.5, ease: 'power1.out' },
        1 + i * 0.12,
      );
    }
    tl.set(q('.ping'), { opacity: 1, scale: 0.6, transformOrigin: '50% 50%' }, 1.35)
      .to(q('.ping'), { opacity: 0, scale: 2.6, duration: 0.4 }, 1.35)
      .to(q('.busy'), { opacity: 1, duration: 0.15 }, 1.4)
      .fromTo(
        q('.got'),
        { opacity: 0, scale: 0, transformOrigin: '50% 100%' },
        { opacity: 1, scale: 1, duration: 0.12, ease: 'back.out(2.5)' },
        1.42,
      );
    ride('cafe', 1.55, 0.5);
    // 3 · Picked up: the parcel goes into the box.
    toss(cafeDoor, box('cafe'), 2.15);
    tl.set(parcel, { opacity: 0 }, 2.51)
      .to(q('.box'), { scale: 1.12, transformOrigin: '50% 100%', duration: 0.05 }, 2.5)
      .to(q('.box'), { scale: 1, duration: 0.1 }, 2.55)
      .to(q('.ticket'), { opacity: 0, duration: 0.1 }, 2.6)
      .to(q('.got'), { opacity: 0, duration: 0.1 }, 2.6);
    // 4 · Delivered: on to the door, which opens; the parcel changes hands.
    ride('door', 3, 0.55);
    tl.to(q('.door'), { scaleX: 0.15, transformOrigin: '0% 50%', duration: 0.12 }, 3.5)
      .to(q('.customer'), { opacity: 1, duration: 0.05 }, 3.56)
      .to(q('.customer'), { x: STEP_OUT, duration: 0.12, ease: 'power1.out' }, 3.6)
      .to(q('.arm'), { rotation: REACH, transformOrigin: '50% 0%', duration: 0.08 }, 3.68);
    toss(box('door'), hand, 3.7);
    tl.fromTo(
      q('.check'),
      { opacity: 0, scale: 0, transformOrigin: '50% 50%' },
      { opacity: 1, scale: 1, duration: 0.1, ease: 'back.out(2.5)' },
      3.9,
    )
      // The city drifts the other way the whole time.
      .fromTo(q('.city'), { x: 0 }, { x: PARALLAX, duration: 4 }, 0);
    return tl;
  }
}
