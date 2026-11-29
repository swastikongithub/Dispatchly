import { DestroyRef, Injectable, inject, signal, type Signal } from '@angular/core';
import { tokens } from '../tokens';

const { landingCompact, landingPhonesOnly } = tokens.layout.breakpoints;

/** The landing page's two breakpoints (PLAN.md §5.1, "Responsive"), for its sections. */
@Injectable()
export class LandingLayout {
  private readonly destroyRef = inject(DestroyRef);

  /** ≤ 768 px: the shorter hero map without its toast, stats 2 × 2, steps stacked. */
  readonly compact = this.media(`(max-width: ${landingCompact})`);
  /** ≤ 480 px: only the phone frames among the devices. */
  readonly phonesOnly = this.media(`(max-width: ${landingPhonesOnly})`);

  private media(query: string): Signal<boolean> {
    const list = matchMedia(query);
    const matches = signal(list.matches);
    const change = (event: MediaQueryListEvent) => matches.set(event.matches);
    list.addEventListener('change', change);
    this.destroyRef.onDestroy(() => list.removeEventListener('change', change));
    return matches.asReadonly();
  }
}
