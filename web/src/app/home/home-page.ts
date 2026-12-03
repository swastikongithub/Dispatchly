import { NgTemplateOutlet } from '@angular/common';
import {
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
import { firstValueFrom } from 'rxjs';
import { AccountMenu } from '../account/account-menu';
import { ApiClient } from '../core/api/api-client';
import { AuthSession, type Role } from '../core/auth/auth-session';
import { DemoCustomer, provideDemoCustomer } from '../core/auth/demo-customer';
import { km } from '../dispatch/queue';
import { mapSheetLayout } from '../order/map-sheet-layout';
import { OrderMap } from '../order/order-map';
import { rupees, type Address, type Restaurant } from '../order/order-flow';
import { RestaurantRow } from '../order/restaurant-row';
import { tokens } from '../tokens';
import { BottomSheet, Button, IconButton, Loader, Panel, Skeleton } from '../ui';
import { OrderProgress } from './order-progress';

const SKELETON_ROWS = 6;

/** The top bar's way back in for whoever is signed in, as on the landing header. */
/** Narrower than the phone design (390 px), as on the dashboard. */
const NARROW_LAYOUT = `(max-width: ${parseFloat(tokens.layout.phoneDesignSize) - 1}px)`;

const OWN_PAGE: Record<Role, { link: string; label: string }> = {
  Dispatcher: { link: '/dispatch', label: 'Open dashboard' },
  Customer: { link: '/order', label: 'New order' },
  Rider: { link: '/rider', label: 'Open rider app' },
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
    Loader,
    NgTemplateOutlet,
    OrderMap,
    OrderProgress,
    Panel,
    RestaurantRow,
    RouterLink,
    Skeleton,
  ],
  templateUrl: './home-page.html',
  styleUrls: ['../order/order-page.css', './home-page.css'],
  providers: [...provideDemoCustomer()],
  host: { class: 'theme-light', role: 'main' },
})
export class HomePage {
  /** Calls carry the demo customer's token: the list is the same for everyone. */
  private readonly api = inject(ApiClient);
  private readonly demo = inject(DemoCustomer);
  private readonly session = inject(AuthSession);
  private readonly topBar = viewChild.required<ElementRef<HTMLElement>>('topBar');
  private readonly sheetRef = viewChild(BottomSheet);

  private readonly layout = mapSheetLayout(this.topBar, this.sheetRef);
  protected readonly panel = this.layout.panel;
  protected readonly padding = this.layout.padding;
  protected readonly creditBottom = this.layout.creditBottom;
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
    return role ? OWN_PAGE[role] : null;
  });
  private readonly narrow = signal(matchMedia(NARROW_LAYOUT).matches);
  /**
   * A dispatcher's or rider's own-page button is wider than a customer's: on a narrow phone the
   * logo beside it is the mark without the name, as the dashboard's is.
   */
  protected readonly markOnly = computed(
    () => this.narrow() && !!this.ownPage() && !this.customer(),
  );
  /** Where ordering from the open restaurant starts, after signing in if need be. */
  protected readonly orderLink = computed(() => `/order?restaurant=${this.selectedId()}`);

  protected readonly skeletons = Array.from({ length: SKELETON_ROWS }, (_, i) => i);
  protected readonly km = km;
  protected readonly rupees = rupees;

  constructor() {
    void this.load();
    const narrow = matchMedia(NARROW_LAYOUT);
    const change = (event: MediaQueryListEvent) => this.narrow.set(event.matches);
    narrow.addEventListener('change', change);
    inject(DestroyRef).onDestroy(() => narrow.removeEventListener('change', change));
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
