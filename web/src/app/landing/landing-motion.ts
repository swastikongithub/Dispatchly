import { DestroyRef, Injectable, inject } from '@angular/core';
import type { gsap as Gsap } from 'gsap';
import type { ScrollTrigger as ScrollTriggerType } from 'gsap/ScrollTrigger';
import { tokens } from '../tokens';
import { ms, prefersReducedMotion } from '../ui/motion';

export interface Gsaps {
  gsap: typeof Gsap;
  ScrollTrigger: typeof ScrollTriggerType;
}

/** The `enter` easing (`cubic-bezier(0.05, 0.7, 0.1, 1)`) as GSAP's CustomEase takes it. */
const ENTER = tokens.motion.easing.enter.replace(/^cubic-bezier\(|\)$/g, '');
export const REVEAL_S = ms(tokens.motion.duration.headlineReveal) / 1000;
export const STAGGER_S = ms(tokens.motion.duration.headlineStagger) / 1000;
/** A scrubbed scene trails the scroll by this much, so it glides rather than ticks. */
export const SCRUB_S = ms(tokens.motion.duration.progress) / 1000;

/**
 * The landing page's scroll motion (PLAN.md §5.1): GSAP and ScrollTrigger, loaded once the
 * pitch has risen in, for each section's scenes. Reveals run once and never loop; under reduced motion
 * nothing moves and every scene shows its last frame.
 */
@Injectable()
export class LandingMotion {
  readonly reduced = prefersReducedMotion();
  private readonly destroyRef = inject(DestroyRef);
  private begin!: () => void;
  private readonly started = new Promise<void>((resolve) => (this.begin = resolve));
  private loading?: Promise<Gsaps>;

  /** Lets GSAP load: the page calls it once its entrance has played. */
  start(): void {
    this.begin();
  }

  /** GSAP and its plugins, for one section's scenes: each section sets up in a task of its own. */
  async load(): Promise<Gsaps> {
    const gsaps = await (this.loading ??= this.started
      .then(() =>
        Promise.all([import('gsap'), import('gsap/ScrollTrigger'), import('gsap/CustomEase')]),
      )
      .then(([{ gsap }, { ScrollTrigger }, { CustomEase }]) => {
        gsap.registerPlugin(ScrollTrigger, CustomEase);
        CustomEase.create('enter', ENTER);
        return { gsap, ScrollTrigger };
      }));
    await new Promise((resolve) => setTimeout(resolve));
    return gsaps;
  }

  /** Each `[data-reveal]` in `scope` rises and fades in once, as it scrolls into view. */
  async reveal(scope: HTMLElement): Promise<void> {
    if (this.reduced) return;
    const { gsap, ScrollTrigger } = await this.load();
    if (this.destroyRef.destroyed) return;
    const rise = parseFloat(getComputedStyle(scope).getPropertyValue('--spacing-24'));
    const context = gsap.context(() => {
      const items = gsap.utils.toArray<HTMLElement>('[data-reveal]', scope);
      gsap.set(items, { opacity: 0, y: rise });
      ScrollTrigger.batch(items, {
        start: 'top 88%',
        once: true,
        onEnter: (batch) =>
          gsap.to(batch, {
            opacity: 1,
            y: 0,
            duration: REVEAL_S,
            ease: 'enter',
            stagger: STAGGER_S,
            clearProps: 'transform',
          }),
      });
    }, scope);
    this.destroyRef.onDestroy(() => context.revert());
  }
}
