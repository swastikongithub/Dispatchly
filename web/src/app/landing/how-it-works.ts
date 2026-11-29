import {
  afterNextRender,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  viewChild,
} from '@angular/core';
import { LucideArrowRight } from '@lucide/angular';
import { tokens } from '../tokens';
import { STEPS } from '../tracking/tracking-flow';
import { SegmentedProgress } from '../ui';
import { ms } from '../ui/motion';
import { LandingLayout } from './landing-layout';
import { LandingMotion, REVEAL_S, STAGGER_S } from './landing-motion';
import { RideScene } from './ride-scene';

/** The scrubbed ride trails the scroll by this much, so it glides rather than ticks. */
const SCRUB_S = ms(tokens.motion.duration.progress) / 1000;
const BEATS = 4;

/**
 * How it works (design `landing.png`, `#how`): four steps, with the ride above them (§5.5). As
 * the section scrolls by, the rider plays the order out and each step rises in, its connector
 * drawing left to right, as the ride reaches it. On a phone the steps stack and the ride stays
 * in view above them. Reduced motion: the ride's last frame, every step in place.
 */
@Component({
  selector: 'app-how-it-works',
  imports: [LucideArrowRight, RideScene, SegmentedProgress],
  template: `
    <section id="how" class="how theme-light" aria-labelledby="how-title">
      <div class="inner">
        <p class="eyebrow" data-reveal>How it works</p>
        <h2 id="how-title" class="title" data-reveal>From tap to door<br />in four moves.</h2>
        <app-ride-scene #ride class="ride" />
        <ol #steps class="steps">
          <li class="step">
            <div class="head"><span class="badge">1</span><span class="line"></span></div>
            <h3>Placed</h3>
            <p>The customer drops a pin and orders. The restaurant sees it the same second.</p>
            <div class="card">
              <span
                ><span class="strong">Saffron &amp; Smoke</span
                ><span class="sub">2 items · Khan Market</span></span
              ><span class="num">₹640</span>
            </div>
          </li>
          <li class="step">
            <div class="head"><span class="badge">2</span><span class="line"></span></div>
            <h3>Assigned</h3>
            <p>The nearest free rider gets the job. One rider, one order, never two.</p>
            <div class="card">
              <span class="who"
                ><span class="free" aria-hidden="true"></span
                ><span
                  ><span class="strong">Aman Verma</span
                  ><span class="sub">Nearest of 4 free riders</span></span
                ></span
              ><span class="num">0.6 km</span>
            </div>
          </li>
          <li class="step">
            <div class="head"><span class="badge">3</span><span class="line"></span></div>
            <h3>Picked up</h3>
            <p>At the counter, the rider slides to confirm. The customer’s map comes alive.</p>
            <div class="slide">
              <span class="thumb"
                ><svg lucideArrowRight [strokeWidth]="stroke" aria-hidden="true"></svg></span
              >Slide to confirm pickup
            </div>
          </li>
          <li class="step">
            <div class="head"><span class="badge">4</span><span class="line"></span></div>
            <h3>Delivered</h3>
            <p>A live ETA all the way to the door, and a code to hand over safely.</p>
            <div class="card eta">
              <div class="eta-row">
                <span class="sub">Arriving in</span><span class="minutes">8 min</span>
              </div>
              <ui-segmented-progress
                class="progress"
                compact
                label="Order progress"
                [steps]="progressSteps"
                [current]="2"
                [partial]="0.55"
              />
            </div>
          </li>
        </ol>
      </div>
    </section>
  `,
  styleUrl: './how-it-works.css',
  host: { '[class.compact]': 'layout.compact()' },
})
export class HowItWorks {
  protected readonly layout = inject(LandingLayout);
  protected readonly stroke = tokens.icon.strokeEmphasis;
  protected readonly progressSteps = STEPS;

  private readonly scene = viewChild.required<RideScene>('ride');
  private readonly ride = viewChild.required('ride', { read: ElementRef });
  private readonly steps = viewChild.required<ElementRef<HTMLOListElement>>('steps');

  constructor() {
    const motion = inject(LandingMotion);
    const destroyRef = inject(DestroyRef);
    afterNextRender(async () => {
      const { gsap, ScrollTrigger } = await motion.load();
      if (destroyRef.destroyed) return;
      const list = this.steps().nativeElement;
      const steps = gsap.utils.toArray<HTMLElement>('.step', list);
      const media = gsap.matchMedia();
      destroyRef.onDestroy(() => media.revert());

      const compact = `(max-width: ${tokens.layout.breakpoints.landingCompact})`;
      media.add(
        { compact, wide: `not all and ${compact}`, reduce: '(prefers-reduced-motion: reduce)' },
        (context) => {
          const { compact, reduce } = context.conditions!;
          const ride = this.scene().timeline(gsap);
          if (reduce) {
            ride.progress(1);
            return;
          }
          const rise = parseFloat(getComputedStyle(list).getPropertyValue('--spacing-24'));
          const parts = (step: HTMLElement) => step.querySelectorAll(':scope > :not(.head)');
          for (const step of steps) {
            gsap.set([step.querySelector('.badge'), ...parts(step)], { opacity: 0, y: rise });
            gsap.set(step.querySelector('.line'), { scaleX: 0, transformOrigin: '0% 50%' });
          }
          // Each step rises in once, as the ride reaches its beat; scrolling back leaves it.
          let shown = 0;
          const reveal = (progress: number) => {
            if (progress <= 0) return;
            const due = Math.min(steps.length, Math.floor(progress * BEATS) + 1);
            for (; shown < due; shown++) {
              const step = steps[shown]!;
              context.add(() => {
                gsap.to([step.querySelector('.badge'), ...parts(step)], {
                  opacity: 1,
                  y: 0,
                  duration: REVEAL_S,
                  ease: 'enter',
                  stagger: STAGGER_S,
                });
                gsap.to(step.querySelector('.line'), {
                  scaleX: 1,
                  duration: REVEAL_S,
                  ease: 'enter',
                });
              });
            }
          };
          const trigger = ScrollTrigger.create({
            animation: ride,
            // Wide, the ride plays while the strip crosses the screen; on a phone, while the
            // stacked steps pass under it.
            trigger: compact ? list : this.ride().nativeElement,
            start: compact ? 'top 80%' : 'top 85%',
            end: compact ? 'bottom 70%' : 'top 20%',
            scrub: SCRUB_S,
            invalidateOnRefresh: true,
            onUpdate: (self) => reveal(self.progress),
            onRefresh: (self) => reveal(self.progress),
          });
          reveal(trigger.progress);
        },
      );
    });
  }
}
