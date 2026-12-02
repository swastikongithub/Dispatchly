import {
  afterNextRender,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  signal,
  type Signal,
} from '@angular/core';
import type { PaddingOptions } from 'maplibre-gl';
import { tokens } from '../tokens';
import type { BottomSheet } from '../ui';

const px = (value: string) => parseFloat(value);
/** Desktop: the sheet becomes a 400px panel floating on the left (PLAN.md §5.3, as tracking). */
const PANEL_LAYOUT = `(min-width: ${tokens.layout.breakpoints.dashboardDrawer})`;
const INSET = px(tokens.layout.phoneOverlayInset);
const PANEL_WIDTH = px(tokens.layout.trackingDesktopSheetWidth);

export interface MapSheetLayout {
  /** Desktop: the panel on the left instead of the bottom sheet. */
  readonly panel: Signal<boolean>;
  /** Room the sheet or panel and the top bar take on each side of the map, for the camera. */
  readonly padding: Signal<Required<PaddingOptions>>;
  /** How far up the map credit sits, to stay in view above the sheet. */
  readonly creditBottom: Signal<number>;
}

/**
 * The light map pages (order, home): the map under a top bar of floating buttons, with a
 * bottom sheet on phones or a panel floating on the left on desktop. Call it from the page's
 * constructor, with the page's top bar and sheet.
 */
export function mapSheetLayout(
  topBar: Signal<ElementRef<HTMLElement>>,
  sheet: Signal<BottomSheet | undefined>,
): MapSheetLayout {
  const destroyRef = inject(DestroyRef);
  const host: HTMLElement = inject(ElementRef).nativeElement;

  const media = matchMedia(PANEL_LAYOUT);
  const panel = signal(media.matches);
  const listener = () => panel.set(media.matches);
  media.addEventListener('change', listener);
  destroyRef.onDestroy(() => media.removeEventListener('change', listener));

  // Where the top bar ends, so the sheet stops below it and the camera keeps clear of it.
  const topBarBottom = signal(0);
  const screenHeight = signal(innerHeight);
  afterNextRender(() => {
    const bar = topBar().nativeElement;
    const observer = new ResizeObserver(() => {
      topBarBottom.set(bar.getBoundingClientRect().bottom);
      screenHeight.set(host.clientHeight);
    });
    observer.observe(bar);
    observer.observe(host);
    destroyRef.onDestroy(() => observer.disconnect());
  });

  const padding = computed<Required<PaddingOptions>>(() => {
    const top = topBarBottom();
    if (panel()) return { top, right: 0, bottom: 0, left: INSET + PANEL_WIDTH };
    return { top, right: 0, bottom: sheet()?.covers() ?? 0, left: 0 };
  });

  // The map credit rides above the sheet while there's room for it under the top bar; above
  // that, it stays at the bottom behind the sheet rather than run into the top bar, as on the
  // dashboard.
  const creditBottom = computed(() => {
    if (panel()) return 0;
    const cover = padding().bottom;
    const room = screenHeight() - cover - topBarBottom();
    return room >= px(tokens.layout.minTouchTarget) ? cover : 0;
  });

  return { panel: panel.asReadonly(), padding, creditBottom };
}
