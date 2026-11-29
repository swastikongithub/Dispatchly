import {
  afterNextRender,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  viewChild,
} from '@angular/core';
import { tokens } from '../tokens';
import { LandingLayout } from './landing-layout';
import { LandingMotion, SCRUB_S } from './landing-motion';

const size = (value: string) => value.split('x').map(Number) as [number, number];

/**
 * Three views (design `landing.png`, `#views`): the dashboard, the customer's tracking and the
 * rider's app, in device frames. The screens are captures of the real app, made by
 * `npm run views`. As the frames pass, each drifts up at its own depth, the phones a little
 * faster than the dashboard, settling into the design's line-up mid-screen. At ≤ 480 px only
 * the phones are shown. Reduced motion: the frames stay still.
 */
@Component({
  selector: 'app-device-frames',
  template: `
    <section id="views" class="views theme-light" aria-labelledby="views-title">
      <div class="inner">
        <p class="eyebrow" data-reveal>Three views, one live system</p>
        <h2 id="views-title" class="title" data-reveal>Built for both ends<br />of the ride.</h2>
        <div #devices class="devices">
          <figure class="device desktop" data-reveal>
            <div class="frame" data-depth="0.5">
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
          <figure class="device" data-reveal>
            <div class="frame bezel" data-depth="1">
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
          <figure class="device" data-reveal>
            <div class="frame bezel" data-depth="1.5">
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
  styleUrl: './device-frames.css',
  host: { '[class.phones-only]': 'layout.phonesOnly()' },
})
export class DeviceFrames {
  protected readonly layout = inject(LandingLayout);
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
      // Each frame drifts from below its place to above it while its figure crosses the screen,
      // in its place when the figure is mid-screen. The start is set, not tweened "from", so a
      // ScrollTrigger refresh can't put the frames back where they began.
      const context = gsap.context(() => {
        for (const frame of gsap.utils.toArray<HTMLElement>('[data-depth]', devices)) {
          const y = travel * Number(frame.dataset['depth']);
          gsap.set(frame, { y });
          gsap.to(frame, {
            y: -y,
            ease: 'none',
            scrollTrigger: {
              trigger: frame.parentElement,
              start: 'top bottom',
              end: 'bottom top',
              scrub: SCRUB_S,
            },
          });
        }
      }, devices);
      destroyRef.onDestroy(() => context.revert());
    });
  }
}
