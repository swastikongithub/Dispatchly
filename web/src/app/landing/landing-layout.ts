import { DestroyRef, Injectable, inject, signal, type Signal } from '@angular/core';
import { tokens } from '../tokens';

const { landingCompact } = tokens.layout.breakpoints;

/**
 * The landing's phone breakpoint (PLAN.md §5.1, "Responsive"), for what its sections draw; their
 * CSS has the same breakpoints as media queries, so the prerendered page is laid out right.
 */
@Injectable()
export class LandingLayout {
  private readonly destroyRef = inject(DestroyRef);

  /** ≤ 768 px: the hero map without its toast, and the ride's own layout. */
  readonly compact = this.media(`(max-width: ${landingCompact})`);

  private media(query: string): Signal<boolean> {
    // At build time (the prerendered landing), the wide one.
    if (typeof matchMedia !== 'function') return signal(false).asReadonly();
    const list = matchMedia(query);
    const matches = signal(list.matches);
    const change = (event: MediaQueryListEvent) => matches.set(event.matches);
    list.addEventListener('change', change);
    this.destroyRef.onDestroy(() => list.removeEventListener('change', change));
    return matches.asReadonly();
  }
}
