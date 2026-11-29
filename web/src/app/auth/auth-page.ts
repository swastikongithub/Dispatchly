import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  LucideBike,
  LucideCircleAlert,
  LucideEye,
  LucideEyeOff,
  LucideLayoutDashboard,
  LucideShoppingBag,
} from '@lucide/angular';
import { LandingLayout } from '../landing/landing-layout';
import { LandingStore } from '../landing/landing-store';
import { tokens } from '../tokens';
import { TrackingStore } from '../tracking/tracking-store';
import { Button, Segmented, Wordmark, type SegmentOption } from '../ui';
import { entered } from '../ui/motion';
import { MIN_PASSWORD, validate, type AuthForm, type AuthMode } from './auth-form';
import { AuthTour } from './auth-tour';

/**
 * Sign in and sign up, `/signin` and `/signup` (§5.5): the form beside the running city, the
 * landing hero's live map. Anyone signs in; only customers sign up, since a rider's account is
 * made by their dispatcher. The one-click demo roles (PLAN.md §1.3) stay at the foot.
 */
@Component({
  selector: 'app-auth-page',
  imports: [
    AuthTour,
    Button,
    LucideBike,
    LucideCircleAlert,
    LucideEye,
    LucideEyeOff,
    LucideLayoutDashboard,
    LucideShoppingBag,
    RouterLink,
    Segmented,
    Wordmark,
  ],
  providers: [LandingStore, TrackingStore, LandingLayout],
  templateUrl: './auth-page.html',
  styleUrls: ['./auth-page.css', './auth-fields.css'],
  host: { class: 'theme-dark', '[class.compact]': 'layout.compact()' },
})
export class AuthPage {
  /** From the URL: one route serves both, so the map carries on when switching. */
  readonly mode = input<AuthMode>('signin');

  protected readonly layout = inject(LandingLayout);
  /** ≤ 1280 px the tour's steps go two by two. */
  protected readonly twoUp = signal(false);
  private readonly router = inject(Router);
  private readonly host: HTMLElement = inject(ElementRef).nativeElement;

  protected readonly tabs: SegmentOption[] = [
    { value: 'signin', label: 'Sign in' },
    { value: 'signup', label: 'Sign up' },
  ];
  protected readonly minPassword = MIN_PASSWORD;
  protected readonly signup = computed(() => this.mode() === 'signup');

  protected readonly name = signal('');
  protected readonly email = signal('');
  protected readonly phone = signal('');
  protected readonly password = signal('');
  protected readonly shown = signal(false);
  /** Set by the first submit: from then on each field says what's wrong with it as it's typed. */
  protected readonly tried = signal(false);
  protected readonly busy = signal(false);
  /** Why the server said no. */
  protected readonly error = signal<string | null>(null);

  protected readonly errors = computed(() =>
    this.tried() ? validate(this.mode(), this.form()) : {},
  );

  constructor() {
    const store = inject(LandingStore);
    const destroyRef = inject(DestroyRef);
    const media = matchMedia(`(max-width: ${tokens.layout.breakpoints.dashboardFull})`);
    const change = () => this.twoUp.set(media.matches);
    change();
    media.addEventListener('change', change);
    destroyRef.onDestroy(() => media.removeEventListener('change', change));
    afterNextRender(() => {
      // A finished entrance is dropped, so the heading is painted at rest (as on the landing).
      this.host.addEventListener('animationend', ({ target }) => {
        if (target instanceof HTMLElement) target.classList.remove('rise');
      });
      // The city starts once the form has risen in, so it never holds the form back.
      const last = this.host.querySelector<HTMLElement>('.demo');
      void (last ? entered(last) : Promise.resolve()).then(() => {
        if (!destroyRef.destroyed) store.start();
      });
    });
  }

  protected switchTo(mode: string): void {
    this.tried.set(false);
    this.error.set(null);
    void this.router.navigate(['/', mode], { queryParamsHandling: 'preserve' });
  }

  protected submit(event: Event): void {
    event.preventDefault();
    this.tried.set(true);
    this.error.set(null);
    const errors = validate(this.mode(), this.form());
    const first = (Object.keys(errors) as (keyof AuthForm)[])[0];
    if (first) {
      this.host.querySelector<HTMLInputElement>(`#auth-${first}`)?.focus();
      return;
    }
    // Accounts (§5.5, awaiting approval): POST /auth/login or /auth/register goes here.
  }

  private form(): AuthForm {
    return {
      name: this.name(),
      email: this.email(),
      phone: this.phone(),
      password: this.password(),
    };
  }
}
