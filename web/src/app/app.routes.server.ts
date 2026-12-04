import { RenderMode, ServerRoute } from '@angular/ssr';

/**
 * The landing is rendered at build time, so its pitch is in the HTML before any script runs
 * (PLAN.md §6.4: LCP < 2.5 s on 4G). Every other page is signed-in and live: rendered in the
 * browser, from index.csr.html.
 */
export const serverRoutes: ServerRoute[] = [
  { path: '', renderMode: RenderMode.Prerender },
  { path: '**', renderMode: RenderMode.Client },
];
