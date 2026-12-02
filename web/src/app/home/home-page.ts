import { NgTemplateOutlet } from '@angular/common';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideChevronLeft } from '@lucide/angular';
import type { PaddingOptions } from 'maplibre-gl';
import { firstValueFrom } from 'rxjs';
import { AccountMenu } from '../account/account-menu';
import { ApiClient } from '../core/api/api-client';
import { AuthSession, destinationFor, type Role } from '../core/auth/auth-session';
import { DemoCustomer, provideDemoCustomer } from '../core/auth/demo-customer';
import { km } from '../dispatch/queue';
import { OrderMap } from '../order/order-map';
import { rupees, type Address, type Restaurant } from '../order/order-flow';
import { RestaurantRow } from '../order/restaurant-row';
import { tokens } from '../tokens';
import { BottomSheet, Button, IconButton, Panel, Wordmark } from '../ui';

const px = (value: string) => parseFloat(value);
/** Desktop: the sheet becomes a 400px panel floating on the left, as on the order page. */
const PANEL_LAYOUT = `(min-width: ${tokens.layout.breakpoints.dashboardDrawer})`;
const INSET = px(tokens.layout.phoneOverlayInset);
const PANEL_WIDTH = px(tokens.layout.trackingDesktopSheetWidth);
const SKELETON_ROWS = 6;

/** The top bar's way back in for whoever is signed in, as on the landing header. */
const OWN_PAGE: Record<Role, string> = {
  Dispatcher: 'Open dashboard',
  Customer: 'New order',
  Rider: 'Open rider app',
};

/**
 * The home page `/home` (PLAN.md §5.5, built from the system for approval): open to anyone, and
 * where signing out lands. The order page's light map and sheet list the restaurants near the
 * demo customer's address; one opens its menu, and ordering from it asks the visitor to sign in
 * (or goes straight to the order page for a signed-in customer).
 */
@Component({
  selector: 'app-home-page',
  imports: [
    AccountMenu,
    BottomSheet,
    Button,
    IconButton,
    LucideChevronLeft,
    NgTemplateOutlet,
    OrderMap,
    Panel,
    RestaurantRow,
    RouterLink,
    Wordmark,
  ],
  templateUrl: './home-page.html',
  styleUrls: ['../order/order-page.css', './home-page.css'],
  providers: [...provideDemoCustomer()],
  host: { class: 'theme-light' },
})
export class HomePage {
  /** Calls carry the demo customer's token: the list is the same for everyone. */
  private readonly api = inject(ApiClient);
  private readonly demo = inject(DemoCustomer);
  private readonly session = inject(AuthSession);
  private readonly topBar = viewChild.required<ElementRef<HTMLElement>>('topBar');
  private readonly sheetRef = viewChild(BottomSheet);

  protected readonly panel = signal(matchMedia(PANEL_LAYOUT).matches);
  protected readonly sheetSnap = signal<'peek' | 'half' | 'full'>('half');

  protected readonly address = signal<Address | null>(null);
  protected readonly restaurants = signal<Restaurant[]>([]);
  protected readonly loading = signal(true);
  protected readonly failed = signal(false);
  protected readonly selectedId = signal<number | null>(null);
  protected readonly hovered = signal<number | null>(null);

  protected readonly selected = computed(
    () => this.restaurants().find((r) => r.id === this.selectedId()) ?? null,
  );
  /** The map's pin is where the list is measured from, named by its area: it's no one's Home. */
  protected readonly pin = computed(() => {
    const address = this.address();
    return address ? { ...address, label: address.area } : null;
  });
  protected readonly customer = computed(() => this.session.current()?.role === 'Customer');
  protected readonly ownPage = computed(() => {
    const role = this.session.current()?.role;
    return role ? { link: destinationFor(role, null), label: OWN_PAGE[role] } : null;
  });
  /** Where ordering from the open restaurant starts, after signing in if need be. */
  protected readonly orderLink = computed(() => `/order?restaurant=${this.selectedId()}`);

  protected readonly skeletons = Array.from({ length: SKELETON_ROWS }, (_, i) => i);
  protected readonly km = km;
  protected readonly rupees = rupees;

  private readonly topBarBottom = signal(0);
  protected readonly padding = computed<Required<PaddingOptions>>(() => {
    const top = this.topBarBottom();
    if (this.panel()) return { top, right: 0, bottom: 0, left: INSET + PANEL_WIDTH };
    return { top, right: 0, bottom: this.sheetRef()?.covers() ?? 0, left: 0 };
  });
  private readonly screenHeight = signal(innerHeight);
  /** The map credit rides above the sheet while there's room, as on the order page. */
  protected readonly creditBottom = computed(() => {
    if (this.panel()) return 0;
    const cover = this.padding().bottom;
    const room = this.screenHeight() - cover - this.topBarBottom();
    return room >= px(tokens.layout.minTouchTarget) ? cover : 0;
  });

  constructor() {
    const destroyRef = inject(DestroyRef);
    const media = matchMedia(PANEL_LAYOUT);
    const listener = () => this.panel.set(media.matches);
    media.addEventListener('change', listener);
    destroyRef.onDestroy(() => media.removeEventListener('change', listener));

    const host: HTMLElement = inject(ElementRef).nativeElement;
    afterNextRender(() => {
      const bar = this.topBar().nativeElement;
      const observer = new ResizeObserver(() => {
        this.topBarBottom.set(bar.getBoundingClientRect().bottom);
        this.screenHeight.set(host.clientHeight);
      });
      observer.observe(bar);
      observer.observe(host);
      destroyRef.onDestroy(() => observer.disconnect());
    });

    void this.load();
  }

  /** The demo customer's address, then the restaurants nearest to it. */
  protected async load(): Promise<void> {
    this.loading.set(true);
    this.failed.set(false);
    try {
      await this.demo.token();
      const [address] = await firstValueFrom(this.api.get('/api/v1/customer/addresses'));
      if (!address) throw new Error('No saved address.');
      this.address.set(address);
      const near = `${address.location.lat},${address.location.lng}`;
      this.restaurants.set(
        await firstValueFrom(this.api.get('/api/v1/restaurants', { query: { near } })),
      );
    } catch {
      // A token the server no longer takes is renewed on Try again.
      this.demo.expire();
      this.failed.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  protected open(restaurant: Restaurant): void {
    this.selectedId.set(restaurant.id);
    this.hovered.set(null);
    this.sheetSnap.set('full');
  }

  protected pick(id: number): void {
    const restaurant = this.restaurants().find((r) => r.id === id);
    if (restaurant) this.open(restaurant);
  }

  /** Back from a menu to the list. */
  protected back(): void {
    this.selectedId.set(null);
    this.sheetSnap.set('half');
  }
}
