import {
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { LucideChevronDown, LucideMessageCircle } from '@lucide/angular';
import { AccountMenu } from '../account/account-menu';
import type { SupportChat } from '../core/support/support-thread';
import { AuthSession } from '../core/auth/auth-session';
import { LiveHub, type HubState } from '../core/live/live-hub';
import { tokens } from '../tokens';
import {
  BottomSheet,
  Button,
  Legend,
  MapControls,
  Skeleton,
  Stat,
  Wordmark,
  type LegendItem,
  type SheetSnap,
} from '../ui';
import { AddRider } from './add-rider';
import { DispatchStore, type LiveStats, type RidersBatch } from './dispatch-store';
import { LiveMap } from './live-map';
import { OrdersPanel } from './orders-panel';
import type { OrderSummary } from './queue';
import { SearchPalette } from './search-palette';
import { SelectedRider } from './selected-rider';
import { SupportInbox } from './support-inbox';
import { SupportPanel } from './support-panel';
import { Toasts } from './toasts';

const ms = (duration: string) => parseFloat(duration);
const RECONNECTING_AFTER = ms(tokens.motion.duration.reconnectingAfter);
const DIM_AFTER = ms(tokens.motion.duration.markersDimAfter);
const px = (value: string) => parseFloat(value);
const FULL_LAYOUT = `(min-width: ${tokens.layout.breakpoints.dashboardFull})`;
const SHEET_LAYOUT = `(max-width: ${px(tokens.layout.breakpoints.dashboardDrawer) - 1}px)`;
/** Narrower than the phone design (390 px): the top bar shows the mark without the name. */
const NARROW_LAYOUT = `(max-width: ${px(tokens.layout.phoneDesignSize) - 1}px)`;
/** Narrower than the dashboard design (1440 px): the top bar no longer fits on one row. */
const STACKED_BAR = `(max-width: ${px(tokens.layout.dashboardDesignSize) - 1}px)`;
/** Phones: too narrow for the four stats in a row. */
const PHONE_LAYOUT = `(max-width: ${tokens.layout.breakpoints.phoneMax})`;

/**
 * The dispatcher dashboard `/dispatch` (PLAN.md §5.2, design: dashboard.png): the live map with
 * the top bar, the order queue, the selected rider, the legend and map controls over it.
 */
@Component({
  selector: 'app-dispatch-page',
  imports: [
    AccountMenu,
    AddRider,
    BottomSheet,
    Button,
    Legend,
    LiveMap,
    LucideChevronDown,
    LucideMessageCircle,
    MapControls,
    NgTemplateOutlet,
    OrdersPanel,
    SearchPalette,
    SelectedRider,
    Skeleton,
    Stat,
    SupportPanel,
    Toasts,
    Wordmark,
  ],
  providers: [DispatchStore, SupportInbox],
  templateUrl: './dispatch-page.html',
  styleUrl: './dispatch-page.css',
  host: {
    class: 'theme-dark',
    role: 'main',
    '(document:keydown)': 'onKey($event)',
    '(document:pointerdown)': 'pointerDown($event)',
  },
})
export class DispatchPage {
  protected readonly store = inject(DispatchStore);
  protected readonly inbox = inject(SupportInbox);
  private readonly session = inject(AuthSession);

  protected readonly map = viewChild.required(LiveMap);
  private readonly orders = viewChild(OrdersPanel);
  private readonly search = viewChild.required(SearchPalette);
  private readonly toasts = viewChild.required(Toasts);
  private readonly topBar = viewChild.required<ElementRef<HTMLElement>>('topBar');
  private readonly controls = viewChild.required<ElementRef<HTMLElement>>('controls');
  private readonly bottomSheet = viewChild(BottomSheet);
  private readonly host: HTMLElement = inject(ElementRef).nativeElement;
  private readonly supportButton = viewChild.required<string, ElementRef<HTMLElement>>(
    'supportButton',
    { read: ElementRef },
  );
  private readonly supportPanel = viewChild<SupportPanel, ElementRef<HTMLElement>>(SupportPanel, {
    read: ElementRef,
  });
  private readonly injector = inject(Injector);

  protected readonly supportOpen = signal(false);
  protected readonly addRiderOpen = signal(false);
  protected readonly supportLabel = computed(() => {
    const waiting = this.inbox.waiting();
    return waiting > 0 ? `Support, ${waiting} need a reply` : 'Support';
  });

  /** The screen's height, where the top bar ends, and (small screens) where the map controls end. */
  private readonly screenHeight = signal(innerHeight);
  private readonly topBarBottom = signal(0);
  private readonly controlsBottom = signal(0);
  /** Small screens: how much of the screen the bottom sheet covers where it rests. */
  protected readonly sheetCover = computed(() =>
    this.sheet() ? (this.bottomSheet()?.covers() ?? 0) : 0,
  );

  protected readonly hubState = signal<HubState>('connecting');
  /** When the connection was lost, on the `performance.now()` clock. */
  private readonly lostAt = signal<number | null>(null);

  protected readonly sheet = signal(matchMedia(SHEET_LAYOUT).matches);
  protected readonly wide = signal(matchMedia(FULL_LAYOUT).matches);
  protected readonly narrow = signal(matchMedia(NARROW_LAYOUT).matches);
  protected readonly stacked = signal(matchMedia(STACKED_BAR).matches);
  protected readonly phone = signal(matchMedia(PHONE_LAYOUT).matches);
  protected readonly sheetSnap = signal<SheetSnap>('peek');
  /** Small screens: the stats open from the Live chip. */
  protected readonly statsOpen = signal(false);
  /** Map layers: just the riders, without restaurants and other riders' routes. */
  protected readonly quiet = signal(false);
  /** Panels over the map (the drawer, the sheet fully open) stop below the top bar. */
  protected readonly panelTop = computed(() => this.topBarBottom());

  protected readonly loading = computed(() => this.store.phase() === 'loading');
  protected readonly stats = computed<LiveStats | null>(() => this.store.stats());
  protected readonly hasSelection = computed(() => this.store.selection()?.riderId != null);
  protected readonly averageDelivery = computed(() => {
    const minutes = this.stats()?.averageDeliveryMinutes;
    return minutes == null ? '–' : `${minutes} min`;
  });

  /** "Reconnecting…" once the connection has been gone for more than 5 s (PLAN.md §5.2). */
  protected readonly reconnecting = computed(() => {
    this.store.now();
    const lost = this.lostAt();
    return lost !== null && performance.now() - lost > RECONNECTING_AFTER;
  });
  /** Markers dim to 50% after 10 s. */
  protected readonly dimmed = computed(() => {
    this.store.now();
    const lost = this.lostAt();
    return lost !== null && performance.now() - lost > DIM_AFTER;
  });

  /** "updated 2s ago": since the last rider positions. */
  protected readonly updatedAgo = computed(() => {
    this.store.now();
    const last = this.store.lastBatch();
    return last === null ? null : Math.max(0, Math.floor((performance.now() - last) / 1000));
  });

  protected readonly legend = computed<LegendItem[]>(() => {
    const stats = this.stats();
    return [
      { kind: 'available', label: 'Available', count: stats?.ridersFree ?? 0 },
      { kind: 'on-delivery', label: 'On a delivery', count: stats?.ridersOnDelivery ?? 0 },
      { kind: 'late', label: 'Running late', count: stats?.runningLate ?? 0 },
      { kind: 'restaurant', label: 'Restaurant' },
    ];
  });

  /**
   * The map credit rides above the sheet while there's room under the map controls; above
   * that, it stays at the bottom behind the sheet rather than run into them.
   */
  protected readonly creditBottom = computed(() => {
    const cover = this.sheetCover();
    const room = this.screenHeight() - cover - this.controlsBottom();
    return room >= px(tokens.layout.minTouchTarget) ? cover : 0;
  });

  /**
   * Small screens: the sheet comes to rest over the map controls. They fade out rather than show
   * half above its edge, and come back as it lowers.
   */
  protected readonly controlsCovered = computed(
    () => this.sheet() && this.screenHeight() - this.sheetCover() < this.controlsBottom(),
  );

  /** Room the panels take, so the camera centres a selection in the map that's visible. */
  protected readonly padding = computed(() => {
    const space = px(tokens.layout.dashboardPadding);
    if (this.sheet()) {
      // Clear of the map controls under the top bar (unless the sheet is over them) and of the
      // credit while it rides above the sheet, so a selection never lands behind either. Never
      // more than the screen below the top, so the map keeps a centre.
      const top = (this.controlsCovered() ? this.topBarBottom() : this.controlsBottom()) + space;
      const credit = this.creditBottom() > 0 ? this.map().creditHeight() : 0;
      const bottom = Math.min(
        this.sheetCover() + credit + space,
        this.screenHeight() - top - space,
      );
      return { top, right: space, bottom, left: space };
    }
    const top = this.topBarBottom() + space;
    const left = px(tokens.layout.ordersPanelWidth) + 2 * space;
    const right = this.hasSelection() ? px(tokens.layout.riderCardWidth) + 2 * space : space;
    return { top, right, bottom: space, left };
  });

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const bar = this.topBar().nativeElement;
      const controls = this.controls().nativeElement;
      const observer = new ResizeObserver(() => {
        this.screenHeight.set(this.host.clientHeight);
        this.topBarBottom.set(bar.getBoundingClientRect().bottom);
        this.controlsBottom.set(controls.getBoundingClientRect().bottom);
      });
      for (const element of [this.host, bar, controls]) observer.observe(element);
      destroyRef.onDestroy(() => observer.disconnect());
    });
    for (const [query, target] of [
      [SHEET_LAYOUT, this.sheet],
      [FULL_LAYOUT, this.wide],
      [NARROW_LAYOUT, this.narrow],
      [STACKED_BAR, this.stacked],
      [PHONE_LAYOUT, this.phone],
    ] as const) {
      const media = matchMedia(query);
      const listener = () => target.set(media.matches);
      media.addEventListener('change', listener);
      destroyRef.onDestroy(() => media.removeEventListener('change', listener));
    }

    const hub = new LiveHub({
      token: () => this.session.token(),
      onConnect: async (connection) => {
        this.store.holdMessages();
        await connection.invoke('JoinDispatch');
        // Chats are only ever added to, so they merge without waiting for the snapshot.
        void this.inbox.load();
        void this.inbox.open()?.load();
        await this.store.loadSnapshot().catch(() => {});
      },
      onUnauthorized: () => this.session.expire(),
    });
    hub.on('riders:batch', (batch: RidersBatch) => this.store.onBatch(batch));
    hub.on('order:changed', (order: OrderSummary, at: string) =>
      this.store.onOrderChanged(order, at),
    );
    hub.on('stats:changed', (stats: LiveStats, at: string) => this.store.onStatsChanged(stats, at));
    hub.on('support:changed', (chat: SupportChat) => this.inbox.onChanged(chat));
    // Sign in first, so the snapshot request carries the token.
    void this.session.token().then(
      () => hub.start(),
      () => {
        this.store.failed.set(true);
        void hub.start();
      },
    );
    destroyRef.onDestroy(() => void hub.stop());

    // Track how long the connection has been gone, and say so when it's back.
    effect(() => {
      const state = hub.state();
      this.hubState.set(state);
      untracked(() => {
        if (state === 'live') {
          if (this.reconnecting()) this.toasts().show('Reconnected');
          this.lostAt.set(null);
        } else if (state !== 'connecting' && this.lostAt() === null) {
          this.lostAt.set(performance.now());
        }
      });
    });

    // On small screens the sheet opens to show the selected rider.
    effect(() => {
      if (this.hasSelection() && this.sheet()) untracked(() => this.sheetSnap.set('half'));
    });
  }

  protected close(): void {
    this.store.clearSelection();
  }

  protected toggleSupport(): void {
    if (this.supportOpen()) {
      this.closeSupport(true);
      return;
    }
    this.addRiderOpen.set(false);
    this.supportOpen.set(true);
    afterNextRender(
      () => {
        const panel = this.supportPanel()?.nativeElement;
        (
          panel?.querySelector<HTMLElement>('[data-chat], input') ?? panel?.querySelector('button')
        )?.focus();
      },
      { injector: this.injector },
    );
  }

  /** Esc, the close button, Show on map or a click outside. Focus goes back to Support when it was inside. */
  protected closeSupport(restoreFocus: boolean): void {
    if (!this.supportOpen()) return;
    const active = document.activeElement;
    const inside = active === document.body || this.supportPanel()?.nativeElement.contains(active);
    this.supportOpen.set(false);
    if (restoreFocus && inside) this.supportButton().nativeElement.focus();
  }

  /** From the account menu: Add rider opens where Support does, so Support closes. */
  protected openAddRider(): void {
    this.closeSupport(false);
    this.addRiderOpen.set(true);
    afterNextRender(() => this.host.querySelector<HTMLElement>('app-add-rider input')?.focus(), {
      injector: this.injector,
    });
  }

  /** Esc or Cancel: focus goes back to the account button. */
  protected closeAddRider(): void {
    if (!this.addRiderOpen()) return;
    this.addRiderOpen.set(false);
    this.host.querySelector<HTMLElement>('app-account-menu button')?.focus();
  }

  protected showOrder(code: string): void {
    this.store.selectOrder(code);
    this.closeSupport(true);
  }

  protected pointerDown(event: PointerEvent): void {
    if (!this.supportOpen()) return;
    const target = event.target as Node | null;
    const inside =
      this.supportPanel()?.nativeElement.contains(target) ||
      this.supportButton().nativeElement.contains(target);
    if (!inside) this.closeSupport(false);
  }

  protected searchOrders(): void {
    this.search().focus();
  }

  /** Keyboard (PLAN.md §5.2): ↑ / ↓ orders, Enter selects, Esc closes, / or Ctrl K search, + / − zoom. */
  protected onKey(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target as HTMLElement | null;
    const typing = !!target?.closest('input, textarea, select, [contenteditable="true"]');
    const onMap = !!target?.closest('.maplibregl-canvas-container, .maplibregl-canvas');
    switch (event.key) {
      case 'Escape':
        if (this.addRiderOpen()) {
          event.preventDefault();
          this.closeAddRider();
        } else if (this.supportOpen()) {
          event.preventDefault();
          this.closeSupport(true);
        } else if (this.store.selection()) {
          event.preventDefault();
          this.close();
        }
        break;
      case '/':
        if (typing) return;
        event.preventDefault();
        this.search().focus();
        break;
      case 'ArrowDown':
      case 'ArrowUp':
        if (typing || onMap) return;
        event.preventDefault();
        this.orders()?.focusRow(event.key === 'ArrowDown' ? 1 : -1);
        break;
      case '+':
      case '=':
        if (typing || onMap) return;
        event.preventDefault();
        this.map().zoomIn();
        break;
      case '-':
      case '_':
        if (typing || onMap) return;
        event.preventDefault();
        this.map().zoomOut();
        break;
    }
  }
}
