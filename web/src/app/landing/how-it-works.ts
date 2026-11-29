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
import { LandingLayout } from './landing-layout';
import { LandingMotion, REVEAL_S, SCRUB_S, STAGGER_S } from './landing-motion';
import { RideScene } from './ride-scene';

const BEATS = 4;
/**
 * Wide, the section holds still for this many screens of scrolling. The ride starts as it comes
 * up the screen and ends as it's let go: about half a screen a step, slow enough to watch each
 * one (§5.5).
 */
const RIDE_SCREENS = 1.4;

/**
 * How it works (design `landing.png`, `#how`): four steps, with the ride above them (§5.5). Wide,
 * the section holds still while scrolling plays the order out, and each step rises in, its
 * connector drawing left to right, as the ride reaches it. On a phone the steps stack and the
 * ride stays in view above them. Reduced motion: the ride's last frame, every step in place.
 */
@Component({
  selector: 'app-how-it-works',
  imports: [LucideArrowRight, RideScene, SegmentedProgress],
  template: `
    <section #section id="how" class="how theme-light" aria-labelledby="how-title">
      <div class="inner">
        <div class="top">
          <div>
            <p class="eyebrow" data-reveal>How it works</p>
            <h2 id="how-title" class="title" data-reveal>From tap to door<br />in four moves.</h2>
          </div>
          <p class="intro" data-reveal>
            Follow one order the whole way, from the customer’s tap to the handover at their door.
          </p>
        </div>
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
  styleUrls: ['./section-head.css', './how-it-works.css'],
  host: { '[class.compact]': 'layout.compact()' },
})
export class HowItWorks {
  protected readonly layout = inject(LandingLayout);
  protected readonly stroke = tokens.icon.strokeEmphasis;
  protected readonly progressSteps = STEPS;

  private readonly section = viewChild.required<ElementRef<HTMLElement>>('section');
  private readonly scene = viewChild.required<RideScene>('ride');
  private readonly strip = viewChild.required('ride', { read: ElementRef<HTMLElement> });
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
          const section = this.section().nativeElement;
          const strip = this.strip().nativeElement;
          // Wide, the section holds still with its top at the top of the screen. When it's
          // taller than the screen, it's held further down, with the ride where the title was
          // (the section's padding from the top), or its bottom at the bottom if that's less.
          const held = () => {
            const over = section.offsetHeight - innerHeight;
            if (over <= 0) return 0;
            const ride = strip.getBoundingClientRect().top - section.getBoundingClientRect().top;
            return Math.max(
              0,
              Math.min(over, ride - parseFloat(getComputedStyle(section).paddingTop)),
            );
          };
          // Placed first, so the triggers further down allow for the room it takes.
          const pin = compact
            ? null
            : ScrollTrigger.create({
                trigger: section,
                start: () => `top+=${held()} top`,
                end: () => `+=${innerHeight * RIDE_SCREENS}`,
                pin: true,
                refreshPriority: 1,
              });
          const trigger = ScrollTrigger.create({
            animation: ride,
            // Wide, the ride plays from the section coming up the screen until it's let go; on
            // a phone, while the stacked steps pass under it.
            trigger: compact ? list : section,
            start: compact ? 'top 80%' : 'top 60%',
            end: compact ? 'bottom 70%' : () => pin!.end,
            scrub: SCRUB_S,
            invalidateOnRefresh: true,
            onUpdate: (self) => reveal(self.progress),
            onRefresh: (self) => reveal(self.progress),
          });
          reveal(trigger.progress);
          ScrollTrigger.refresh();
        },
      );
    });
  }
}
