import { Location } from '@angular/common';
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
import { problemOf } from '../core/api/api-client';
import {
  AuthSession,
  backLandsOn,
  destinationFor,
  openedFrom,
  type Role,
  type Session,
} from '../core/auth/auth-session';
import { provideDemoCustomer } from '../core/auth/demo-customer';
import { LandingLayout } from '../landing/landing-layout';
import { LandingStore } from '../landing/landing-store';
import { tokens } from '../tokens';
import { TrackingStore } from '../tracking/tracking-store';
import { Button, Segmented, Wordmark, type SegmentOption } from '../ui';
import { entered } from '../ui/motion';
import { MIN_PASSWORD, serverError, validate, type AuthForm, type AuthMode } from './auth-form';
import { AuthTour } from './auth-tour';
import { GooglePopup } from './google-popup';

/** What's signing in: the form, Google, or one of the demo roles. */
type Busy = 'form' | 'google' | Role;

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
  providers: [LandingStore, TrackingStore, LandingLayout, ...provideDemoCustomer()],
  templateUrl: './auth-page.html',
  styleUrls: ['./auth-page.css', './auth-fields.css'],
  host: { class: 'theme-dark', '[class.compact]': 'layout.compact()' },
})
export class AuthPage {
  /** From the URL: one route serves both, so the map carries on when switching. */
  readonly mode = input<AuthMode>('signin');
  /** The page that sent the visitor here, to go back to once signed in. */
  readonly next = input<string>();

  protected readonly layout = inject(LandingLayout);
  /** ≤ 1280 px the tour's steps go two by two. */
  protected readonly twoUp = signal(false);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly session = inject(AuthSession);
  /** The page that opened signing in, still the one before it in the history. */
  private readonly from = openedFrom();
  private readonly googlePopup = new GooglePopup();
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
  protected readonly busy = signal<Busy | null>(null);
  /** Google sign-in isn't set up on this server, so there's no button for it. */
  protected readonly googleOff = signal(false);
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
      void this.session.googleClientId().then(
        (clientId) => (clientId ? this.googlePopup.prepare(clientId) : this.googleOff.set(true)),
        // Unreachable for now: the button stays, and says so if it's pressed.
        () => undefined,
      );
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
    // One page with two tabs: switching takes its place in the history, so Back leaves the page.
    void this.router.navigate(['/', mode], { queryParamsHandling: 'preserve', replaceUrl: true });
  }

  protected submit(event: Event): void {
    event.preventDefault();
    if (this.busy()) return;
    this.tried.set(true);
    this.error.set(null);
    const errors = validate(this.mode(), this.form());
    const first = (Object.keys(errors) as (keyof AuthForm)[])[0];
    if (first) {
      this.host.querySelector<HTMLInputElement>(`#auth-${first}`)?.focus();
      return;
    }
    const form = this.form();
    void this.finish(
      'form',
      this.signup()
        ? this.session.register({
            name: form.name.trim(),
            email: form.email.trim(),
            password: form.password,
            phone: form.phone.trim() || null,
          })
        : this.session.signIn(form.email, form.password),
    );
  }

  /** Opens Google's popup straight from the click, so the browser lets it through. */
  protected async withGoogle(): Promise<void> {
    if (this.busy()) return;
    this.error.set(null);
    let code: string | null;
    try {
      code = await this.googlePopup.open();
    } catch {
      this.error.set(serverError('google_failed'));
      return;
    }
    if (code) await this.finish('google', this.session.google(code));
  }

  protected tryDemo(role: Role): void {
    if (this.busy()) return;
    this.error.set(null);
    void this.finish(role, this.session.demo(role));
  }

  /**
   * Once signed in, back to the page that asked, or to where the role starts. It takes the sign-in
   * page's place in the history, so Back doesn't return to signing in. When Back from here lands
   * there anyway (on the page that opened signing in, or from the landing page on the role's own
   * page), it goes Back instead, so the page isn't in the history twice and the landing page is
   * gone from it. Busy until the page goes.
   */
  private async finish(what: Busy, signingIn: Promise<Session>): Promise<void> {
    this.busy.set(what);
    try {
      const session = await signingIn;
      const destination = destinationFor(session.role, this.next());
      if (destination === backLandsOn(this.from, session.role)) this.location.back();
      else if (!(await this.router.navigateByUrl(destination, { replaceUrl: true }))) {
        this.busy.set(null);
      }
    } catch (error) {
      this.error.set(serverError(problemOf(error)?.code));
      this.busy.set(null);
    }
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
