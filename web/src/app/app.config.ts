import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideClientHydration, withEventReplay } from '@angular/platform-browser';
import {
  ActivatedRouteSnapshot,
  provideRouter,
  withComponentInputBinding,
  withViewTransitions,
} from '@angular/router';
import { provideLucideConfig } from '@lucide/angular';
import { routes } from './app.routes';
import { authInterceptor } from './core/auth/auth-session';
import { tokens } from './tokens';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // The prerendered landing (app.routes.server.ts) is taken over as it is, not drawn again; a
    // click before then is played back once it's live.
    provideClientHydration(withEventReplay()),
    // Pages crossfade into each other and the wordmark moves across (PLAN.md §6.1). A navigation
    // that stays on one page (sign in ↔ sign up, the order page dropping `?edit=`) changes the page
    // by itself, so the swap is instant (see base.css).
    provideRouter(
      routes,
      withComponentInputBinding(),
      withViewTransitions({
        skipInitialTransition: true,
        onViewTransitionCreated: ({ transition, from, to }) => {
          if (leaf(from).routeConfig === leaf(to).routeConfig) transition.types?.add('instant');
        },
      }),
    ),
    // The REST API, same-origin (proxied to the API in development, see proxy.conf.json), with
    // the demo session's token.
    provideHttpClient(withFetch(), withInterceptors([authInterceptor])),
    // Lucide at the token stroke (2) with round caps and joins, its own default.
    provideLucideConfig({ strokeWidth: tokens.icon.stroke }),
  ],
};

function leaf(route: ActivatedRouteSnapshot): ActivatedRouteSnapshot {
  return route.firstChild ? leaf(route.firstChild) : route;
}
