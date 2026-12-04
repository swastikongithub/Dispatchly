import { Component, input, signal } from '@angular/core';
import { HeroMap } from '../landing/hero-map';
import { tokens } from '../tokens';
import { prefersReducedMotion } from '../ui/motion';

const size = (value: string) => value.split('x').map(Number) as [number, number];

interface Step {
  title: string;
  text: string;
  /** A capture of the real screen (`npm run views`); the live map when there's none. */
  shot?: { src: string; alt: string; phone: boolean };
}

/** What the tour shows, one step at a time (§5.5); its captures are the landing's three views. */
const STEPS: Step[] = [
  {
    title: 'Live map',
    text: 'Every rider and every order in the city on one map, updated every 2 seconds.',
  },
  {
    title: 'Dispatch',
    text: 'Each order goes to the nearest free rider. Spot the late ones and reassign in a click.',
    shot: {
      src: 'landing/dispatch.webp',
      alt: 'The dispatch dashboard: every rider and order on a live map of central Delhi, the orders list, and order #DL-4817 open with its timeline',
      phone: false,
    },
  },
  {
    title: 'Tracking',
    text: 'Customers watch their rider come to the door, with a live ETA and a code to hand over.',
    shot: {
      src: 'landing/tracking.webp',
      alt: 'The customer’s tracking screen for order #DL-4817: the rider’s route on the map, the arrival time and the delivery code',
      phone: true,
    },
  },
  {
    title: 'Rider app',
    text: 'Riders get the task, slide to confirm pickup and hand over with the customer’s code.',
    shot: {
      src: 'landing/rider.webp',
      alt: 'The rider app: the pickup at Second Pour Café on the map, the order’s details and the slider to confirm pickup',
      phone: true,
    },
  },
];

/**
 * Beside the sign-in form (§5.5): the product, step by step, in the landing's How it works style.
 * The live map first, then the dashboard, the customer's tracking and the rider's app. Each step's
 * line fills as it plays, then the next one comes up; pointing at the tour or focusing it pauses,
 * and choosing a step stops it there. Reduced motion: no auto-play. As a band, it's the map only.
 */
@Component({
  selector: 'app-auth-tour',
  imports: [HeroMap],
  templateUrl: './auth-tour.html',
  styleUrl: './auth-tour.css',
  host: {
    role: 'complementary',
    'aria-label': 'Inside Dispatchly',
    '[class.held]': 'held()',
    '[class.two-up]': 'twoUp()',
    '[class.band]': 'band()',
  },
})
export class AuthTour {
  /** ≤ 768 px: a band across the top of the page, the live map alone without its frame. */
  readonly band = input(false);
  /** ≤ 1280 px: the steps two by two. */
  readonly twoUp = input(false);

  protected readonly steps = STEPS;
  protected readonly desktop = size(tokens.layout.landing.deviceDesktop);
  protected readonly phone = size(tokens.layout.landing.devicePhone);
  protected readonly active = signal(0);
  /** Stopped on one step: chosen by hand, or with reduced motion. */
  protected readonly held = signal(prefersReducedMotion());

  protected select(index: number): void {
    this.held.set(true);
    this.active.set(index);
  }

  /** The active step's line has filled. */
  protected next(index: number): void {
    if (index === this.active() && !this.held()) {
      this.active.set((index + 1) % STEPS.length);
    }
  }
}
