import { Routes, type UrlMatcher } from '@angular/router';
import { landing, signedInAccount, signedInAs, signedOut } from './core/auth/auth-session';

/**
 * `/signin` and `/signup` as one route, so switching between them keeps the page (and its map)
 * and only changes `mode`.
 */
const authMatcher: UrlMatcher = (segments) =>
  segments.length === 1 && (segments[0]!.path === 'signin' || segments[0]!.path === 'signup')
    ? { consumed: segments, posParams: { mode: segments[0]! } }
    : null;

export const routes: Routes = [
  {
    matcher: authMatcher,
    canActivate: [signedOut],
    title: (route) =>
      route.params['mode'] === 'signup' ? 'Sign up · Dispatchly' : 'Sign in · Dispatchly',
    loadComponent: () => import('./auth/auth-page').then((m) => m.AuthPage),
  },
  {
    path: 'dispatch',
    canActivate: [signedInAs('Dispatcher')],
    title: 'Dispatch · Dispatchly',
    loadComponent: () => import('./dispatch/dispatch-page').then((m) => m.DispatchPage),
  },
  {
    path: 'order',
    canActivate: [signedInAs('Customer')],
    title: 'New order · Dispatchly',
    loadComponent: () => import('./order/order-page').then((m) => m.OrderPage),
  },
  {
    path: 'track/:code',
    canActivate: [signedInAs('Customer')],
    title: 'Track your order · Dispatchly',
    loadComponent: () => import('./tracking/tracking-page').then((m) => m.TrackingPage),
  },
  {
    path: 'rider',
    canActivate: [signedInAs('Rider')],
    title: 'Rider · Dispatchly',
    loadComponent: () => import('./rider/rider-page').then((m) => m.RiderPage),
  },
  {
    path: 'settings',
    canActivate: [signedInAccount],
    title: 'Settings · Dispatchly',
    loadComponent: () => import('./account/settings-page').then((m) => m.SettingsPage),
  },
  {
    path: 'home',
    title: 'Home · Dispatchly',
    loadComponent: () => import('./home/home-page').then((m) => m.HomePage),
  },
  {
    path: 'styleguide',
    title: 'Styleguide · Dispatchly',
    loadComponent: () => import('./styleguide/styleguide').then((m) => m.Styleguide),
  },
  {
    path: '',
    pathMatch: 'full',
    canActivate: [landing],
    title: 'Dispatchly',
    loadComponent: () => import('./landing/landing-page').then((m) => m.LandingPage),
  },
  // An unknown address goes to the landing page rather than a blank one (signed in, its header
  // links to the visitor's own page).
  { path: '**', redirectTo: '' },
];
