import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideArrowRight } from '@lucide/angular';
import { tokens } from '../tokens';
import { LandingMotion, SCRUB_S } from './landing-motion';
import { LandingStore } from './landing-store';

const size = (value: string) => value.split('x').map(Number) as [number, number];

/**
 * Three views (design `landing.png`, `#views`): the dashboard, the customer's tracking and the
 * rider's app, in device frames. The screens are captures of the real app, made by
 * `npm run views`. Beside the title, a line on what they share and a link to each (§5.5). As
 * the frames pass, each drifts up at its own depth with its caption, the phones a little faster
 * than the dashboard, settling into the design's line-up mid-screen. At ≤ 480 px only the
 * phones are shown. Reduced motion: the frames stay still.
 */
@Component({
  selector: 'app-device-frames',
  imports: [LucideArrowRight, RouterLink],
  template: `
    <section id="views" class="views theme-light" aria-labelledby="views-title">
      <div class="inner">
        <div class="top">
          <div>
            <p class="eyebrow" data-reveal>Three views, one live system</p>
            <h2 id="views-title" class="title" data-reveal>
              Built for both ends<br />of the ride.
            </h2>
          </div>
          <div class="side" data-reveal>
            <p class="intro">
              The dispatcher’s map, the customer’s tracking and the rider’s app all follow the same
              live city, updated every 2 seconds.
            </p>
            <p class="links">
              <a routerLink="/dispatch"
                >Open the dashboard<svg
                  lucideArrowRight
                  [strokeWidth]="stroke"
                  aria-hidden="true"
                ></svg
              ></a>
              <a [routerLink]="demoLink()"
                >Track a demo order<svg
                  lucideArrowRight
                  [strokeWidth]="stroke"
                  aria-hidden="true"
                ></svg
              ></a>
              <a routerLink="/rider"
                >Open the rider app<svg
                  lucideArrowRight
                  [strokeWidth]="stroke"
                  aria-hidden="true"
                ></svg
              ></a>
            </p>
          </div>
        </div>
        <div #devices class="devices" data-reveal>
          <figure class="device desktop" data-depth="0.5">
            <div class="frame">
              <img
                src="landing/dispatch.webp"
                alt="The dispatch dashboard: every rider and order on a live map of central Delhi, the orders list, and order #DL-4817 open with its timeline"
                [attr.width]="desktop[0]"
                [attr.height]="desktop[1]"
                loading="lazy"
                decoding="async"
              />
            </div>
            <figcaption>Dispatcher · live map</figcaption>
          </figure>
          <figure class="device" data-depth="1">
            <div class="frame bezel">
              <img
                src="landing/tracking.webp"
                alt="The customer’s tracking screen for order #DL-4817: the rider’s route on the map, the arrival time and the delivery code"
                [attr.width]="phone[0]"
                [attr.height]="phone[1]"
                loading="lazy"
                decoding="async"
              />
            </div>
            <figcaption>Customer · live tracking</figcaption>
          </figure>
          <figure class="device" data-depth="1.5">
            <div class="frame bezel">
              <img
                src="landing/rider.webp"
                alt="The rider app: the pickup at Second Pour Café on the map, the order’s details and the slider to confirm pickup"
                [attr.width]="phone[0]"
                [attr.height]="phone[1]"
                loading="lazy"
                decoding="async"
              />
            </div>
            <figcaption>Rider · pickup and drop</figcaption>
          </figure>
        </div>
      </div>
    </section>
  `,
  styleUrls: ['./section-head.css', './device-frames.css'],
})
export class DeviceFrames {
  protected readonly stroke = tokens.icon.strokeEmphasis;
  private readonly store = inject(LandingStore);
  /** The demo customer's order on its way, or a new one to place when there's none. */
  protected readonly demoLink = computed(() => {
    const order = this.store.tracking.order();
    return order ? ['/track', order.code] : ['/order'];
  });
  protected readonly desktop = size(tokens.layout.landing.deviceDesktop);
  protected readonly phone = size(tokens.layout.landing.devicePhone);

  private readonly devices = viewChild.required<ElementRef<HTMLElement>>('devices');

  constructor() {
    const motion = inject(LandingMotion);
    const destroyRef = inject(DestroyRef);
    afterNextRender(async () => {
      if (motion.reduced) return;
      const { gsap } = await motion.load();
      if (destroyRef.destroyed) return;
      const devices = this.devices().nativeElement;
      const travel = parseFloat(getComputedStyle(devices).getPropertyValue('--spacing-40'));
      // Each frame and its caption drift from below their place to above it while the row
      // crosses the screen, in place when it's mid-screen. The start is set, not tweened "from",
      // so a ScrollTrigger refresh can't put the frames back where they began. A refresh before
      // the row has risen in measures it lowered by its reveal, so that offset is taken back out.
      const lift = () => Number(gsap.getProperty(devices, 'y'));
      const context = gsap.context(() => {
        for (const figure of gsap.utils.toArray<HTMLElement>('[data-depth]', devices)) {
          const y = travel * Number(figure.dataset['depth']);
          gsap.set(figure, { y });
          gsap.to(figure, {
            y: -y,
            ease: 'none',
            scrollTrigger: {
              trigger: devices,
              start: () => `top-=${lift()} bottom`,
              end: () => `bottom-=${lift()} top`,
              scrub: SCRUB_S,
            },
          });
        }
      }, devices);
      destroyRef.onDestroy(() => context.revert());
    });
  }
}
