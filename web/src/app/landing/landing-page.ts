import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideArrowRight } from '@lucide/angular';
import { AccountMenu } from '../account/account-menu';
import { AuthSession, type Role } from '../core/auth/auth-session';
import { provideDemoCustomer } from '../core/auth/demo-customer';
import { TrackingStore } from '../tracking/tracking-store';
import { Button, Stat, Wordmark } from '../ui';
import { entered, prefersReducedMotion } from '../ui/motion';
import { AssignSection } from './assign-section';
import { DeviceFrames } from './device-frames';
import { HeroMap } from './hero-map';
import { HowItWorks } from './how-it-works';
import { LandingLayout } from './landing-layout';
import { averageDelivery, countOf, zeroed } from './landing-flow';
import { LINKS } from './landing-links';
import { LandingMotion } from './landing-motion';
import { LandingSpecs } from './landing-specs';
import { LandingStore } from './landing-store';

/** The header's way back in for whoever is signed in. */
const OWN_PAGE: Record<Role, { link: string; label: string }> = {
  Dispatcher: { link: '/dispatch', label: 'Open dashboard' },
  Customer: { link: '/order', label: 'New order' },
  Rider: { link: '/rider', label: 'Open rider app' },
};

/**
 * The landing page `/` (PLAN.md §5.1, design `landing.png`): the pitch, the running city on a
 * live map, its numbers, then how it works, the assignment, the three screens and the specs.
 * Open to anyone: it follows the city as the demo customer, without asking anyone to sign in.
 */
@Component({
  selector: 'app-landing-page',
  imports: [
    AccountMenu,
    AssignSection,
    DeviceFrames,
    Button,
    HeroMap,
    HowItWorks,
    LandingSpecs,
    LucideArrowRight,
    RouterLink,
    Stat,
    Wordmark,
  ],
  providers: [LandingStore, TrackingStore, LandingLayout, LandingMotion, ...provideDemoCustomer()],
  templateUrl: './landing-page.html',
  styleUrls: ['./landing-page.css', './landing-header.css'],
  host: { class: 'theme-dark', '[class.compact]': 'layout.compact()' },
})
export class LandingPage {
  protected readonly store = inject(LandingStore);
  protected readonly layout = inject(LandingLayout);
  protected readonly links = LINKS;

  /** Signed in: the header goes to their own page in place of Sign in and Sign up. */
  private readonly session = inject(AuthSession);
  protected readonly ownPage = computed(() => {
    const role = this.session.current()?.role;
    return role ? OWN_PAGE[role] : null;
  });

  /** Until the strip scrolls into view, every digit reads 0, then each rolls up to its value. */
  private readonly counted = signal(prefersReducedMotion());
  private readonly statsStrip = viewChild.required<ElementRef<HTMLElement>>('strip');
  private readonly actions = viewChild.required<ElementRef<HTMLElement>>('actions');

  protected readonly stats = computed(() => {
    const stats = this.store.stats();
    if (!stats) return null;
    const values = [
      countOf(stats.ridersOnline),
      countOf(stats.activeOrders),
      averageDelivery(stats.averageDeliveryMinutes),
      countOf(stats.deliveredToday),
    ];
    return this.counted() ? values : values.map(zeroed);
  });

  /** The demo customer's order on its way, or a new one to place when there's none. */
  protected readonly demoLink = computed(() => {
    const order = this.store.tracking.order();
    return order ? ['/track', order.code] : ['/order'];
  });
  /**
   * The order as the hero card has it, with the rider's latest distance and street, for the
   * tracking page to show from its first frame so the ETA morphs across (PLAN.md §6.1).
   */
  protected readonly demoState = computed(() => {
    const tracking = this.store.tracking;
    const order = tracking.order();
    if (!order) return undefined;
    const rider = order.rider && { ...order.rider, street: tracking.street() };
    return { order: { ...order, rider, remainingMeters: tracking.remaining() } };
  });

  constructor() {
    const motion = inject(LandingMotion);
    const host: HTMLElement = inject(ElementRef).nativeElement;
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      // A finished entrance is dropped: the pitch is then painted at rest, which is when the
      // browser counts it as drawn (its fade runs off the main thread, out of sight of LCP).
      host.addEventListener('animationend', ({ target }) => {
        if (target instanceof HTMLElement) target.classList.remove('rise');
      });
      // The city (its data, then the map) and the scroll scenes start once the pitch has risen
      // in: on a slow phone their work would otherwise hold back the headline.
      void entered(this.actions().nativeElement).then(() => {
        if (destroyRef.destroyed) return;
        this.store.start();
        motion.start();
      });
      void motion.reveal(host);
      if (this.counted()) return;
      const seen = new IntersectionObserver(
        ([entry]) => {
          if (!entry!.isIntersecting) return;
          this.counted.set(true);
          seen.disconnect();
        },
        { threshold: 0.5 },
      );
      seen.observe(this.statsStrip().nativeElement);
      destroyRef.onDestroy(() => seen.disconnect());
    });
  }
}
