import { Location, NgTemplateOutlet } from '@angular/common';
import {
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { LucideChevronLeft, LucideChevronRight, LucideMinus, LucidePlus } from '@lucide/angular';
import { firstValueFrom } from 'rxjs';
import { AccountMenu } from '../account/account-menu';
import { AddressForm } from '../account/address-form';
import { AddressList } from '../account/address-list';
import { isPhone, serverError } from '../auth/auth-form';
import { ApiClient, problemOf } from '../core/api/api-client';
import { AuthSession, backWithin, openedFrom } from '../core/auth/auth-session';
import { km } from '../dispatch/queue';
import { lngLat } from '../dispatch/route-geometry';
import {
  BottomSheet,
  Button,
  IconButton,
  Loader,
  Panel,
  Segmented,
  Skeleton,
  type SegmentOption,
} from '../ui';
import { mapSheetLayout } from './map-sheet-layout';
import {
  itemCount,
  itemsLabel,
  liveOrderLine,
  MAX_ADDRESSES,
  placeRequest,
  rupees,
  sameLabel,
  totalPaise,
  withQuantity,
  type Address,
  type Cart,
  type LiveOrder,
  type Payment,
  type Restaurant,
} from './order-flow';
import { OrderMap, type OrderStep } from './order-map';
import { RestaurantRow } from './restaurant-row';

/** Skeleton rows while the restaurants load, as the dashboard's order list shows. */
const SKELETON_ROWS = 6;

/**
 * Order placement `/order` (PLAN.md §5.5, built from the system for approval): the light map
 * with a bottom sheet that walks the customer through picking a restaurant, setting the drop pin
 * on their saved address and placing the order, which opens its tracking page. The address it
 * goes to can be changed for another saved one, or a new one added. A customer with no address
 * yet (a new account) first puts the pin on their door and saves it. Orders still under way show
 * above the restaurants, each a way back to tracking it. The account menu's settings open a saved
 * address here (`?edit=Work`), or a new one (`?add=1`), to move its pin on the map.
 */
@Component({
  selector: 'app-order-page',
  imports: [
    AccountMenu,
    AddressForm,
    AddressList,
    BottomSheet,
    Button,
    IconButton,
    Loader,
    LucideChevronLeft,
    LucideChevronRight,
    LucideMinus,
    LucidePlus,
    NgTemplateOutlet,
    OrderMap,
    Panel,
    RestaurantRow,
    RouterLink,
    Segmented,
    Skeleton,
  ],
  templateUrl: './order-page.html',
  styleUrls: ['../auth/auth-fields.css', './order-page.css', './order-steps.css'],
  host: { class: 'theme-light', role: 'main' },
})
export class OrderPage {
  private readonly api = inject(ApiClient);
  private readonly session = inject(AuthSession);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  /** Off the page: back home, the way the customer came, never to the landing page. */
  private readonly leave = backWithin(['/home']);
  /** The settings page opened an address here, and is still the page before. */
  private readonly fromSettingsPage = openedFrom()?.split(/[?#]/)[0] === '/settings';
  private readonly topBar = viewChild.required<ElementRef<HTMLElement>>('topBar');
  private readonly sheetRef = viewChild(BottomSheet);
  private readonly addressForm = viewChild(AddressForm);
  /** `?restaurant=` from the home page: that restaurant opens once the list is in. */
  readonly restaurant = input<string>();
  /** `?edit=` from the account menu's settings: the saved address by that name, to change. */
  readonly edit = input<string>();
  /** `?add=` from the account menu's settings: a new address. */
  readonly add = input<string>();

  private readonly layout = mapSheetLayout(this.topBar, this.sheetRef);
  protected readonly panel = this.layout.panel;
  protected readonly padding = this.layout.padding;
  protected readonly creditBottom = this.layout.creditBottom;

  protected readonly step = signal<OrderStep>('restaurant');
  protected readonly sheetSnap = signal<'peek' | 'half' | 'full'>('half');

  /** The customer's saved addresses, and the one the order goes to. */
  protected readonly addresses = signal<Address[]>([]);
  protected readonly address = signal<Address | null>(null);
  /** The saved address being changed in the address step; null while adding one. */
  protected readonly editing = signal<Address | null>(null);
  /** The address step came from the account menu's settings, and goes back to the restaurants. */
  private readonly fromSettings = computed(
    () => this.edit() !== undefined || this.add() !== undefined,
  );
  /** The saved addresses are in, so `?edit=` can find its address. */
  private readonly addressesIn = signal(false);
  protected readonly restaurants = signal<Restaurant[]>([]);
  /** The customer's orders still under way, newest first. */
  protected readonly liveOrders = signal<LiveOrder[]>([]);
  protected readonly loading = signal(true);
  protected readonly failed = signal(false);
  protected readonly selectedId = signal<number | null>(null);
  protected readonly hovered = signal<number | null>(null);
  protected readonly cart = signal<Cart>({});
  protected readonly payment = signal<Payment>('Online');
  protected readonly placing = signal(false);
  protected readonly placeFailed = signal(false);
  /** The number the rider calls: undefined until known, null when the account has none yet. */
  protected readonly phone = signal<string | null | undefined>(undefined);
  /** What the customer types when there's no number yet; it's saved before the order goes. */
  protected readonly newPhone = signal('');
  protected readonly phoneError = signal<string | null>(null);

  protected readonly selected = computed(
    () => this.restaurants().find((r) => r.id === this.selectedId()) ?? null,
  );
  protected readonly count = computed(() => itemCount(this.cart()));
  protected readonly total = computed(() =>
    rupees(totalPaise(this.selected()?.menu ?? [], this.cart())),
  );
  /** The name the address being added goes by, on its pin. */
  protected readonly naming = computed(() => this.addressForm()?.label().trim() || null);
  protected readonly canAdd = computed(() => this.addresses().length < MAX_ADDRESSES);
  protected readonly skeletons = Array.from({ length: SKELETON_ROWS }, (_, i) => i);
  protected readonly payments: SegmentOption[] = [
    { value: 'Online', label: 'Pay online' },
    { value: 'Cash', label: 'Cash on delivery' },
  ];
  protected readonly km = km;
  protected readonly rupees = rupees;
  protected readonly itemsLabel = itemsLabel;
  protected readonly liveOrderLine = liveOrderLine;

  protected readonly orderMap = viewChild.required(OrderMap);

  constructor() {
    // Searching for the address, the sheet opens fully for the places; then it leaves the map to
    // the pin.
    effect(() => {
      const searching = this.addressForm()?.open() ?? false;
      untracked(() => {
        if (this.step() === 'address') this.sheetSnap.set(searching ? 'full' : 'peek');
      });
    });

    // The account menu's settings asked for an address: it opens once the addresses are in.
    effect(() => {
      const edit = this.edit();
      const add = this.add();
      if (!this.addressesIn()) return;
      untracked(() => this.openAddress(edit, add));
    });

    void this.load();
  }

  /** The saved addresses, then the restaurants nearest the first; without one, the address step. */
  protected async load(): Promise<void> {
    this.loading.set(true);
    this.failed.set(false);
    try {
      await this.session.token();
      void firstValueFrom(this.api.get('/api/v1/me')).then(
        (profile) => this.phone.set(profile.phone),
        // Unknown: the order goes, and the server says if a number is needed.
        () => undefined,
      );
      void firstValueFrom(this.api.get('/api/v1/customer/orders')).then(
        (orders) => this.liveOrders.set(orders),
        // Not known: the restaurants still show, and the order is a link away in its message.
        () => undefined,
      );
      const saved = await firstValueFrom(this.api.get('/api/v1/customer/addresses'));
      this.addresses.set(saved);
      this.addressesIn.set(true);
      const address = this.address() ?? saved[0];
      if (!address) {
        this.editing.set(null);
        this.go('address');
        return;
      }
      this.address.set(address);
      const near = `${address.location.lat},${address.location.lng}`;
      this.restaurants.set(
        await firstValueFrom(this.api.get('/api/v1/restaurants', { query: { near } })),
      );
      if (this.step() === 'restaurant' && this.selectedId() === null) {
        this.pick(Number(this.restaurant()));
      }
    } catch {
      this.failed.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  /** The address `?edit=` names (the pin starts on it), or a new one for `?add=`. */
  private openAddress(edit: string | undefined, add: string | undefined): void {
    if (edit !== undefined) {
      const address = this.addresses().find((a) => sameLabel(a.label, edit));
      if (!address) return;
      this.editing.set(address);
      this.go('address');
      this.orderMap().moveTo(lngLat(address.location));
    } else if (add !== undefined && this.canAdd()) {
      this.editing.set(null);
      this.go('address');
    }
  }

  /**
   * Done with an address the settings page opened: Back to it, where the addresses are. Says if
   * that's where the customer goes.
   */
  private backToSettingsPage(): boolean {
    if (!this.fromSettings() || !this.fromSettingsPage) return false;
    this.location.back();
    return true;
  }

  /** Off the settings' address: the page is the order page again, without `?edit=` or `?add=`. */
  private leaveSettings(): void {
    void this.router.navigate([], {
      queryParams: { edit: null, add: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  /**
   * Saved. Added from the list of addresses, it's where the order goes now. From the settings page,
   * it's back there. From the menu's settings, the order goes where it went, unless that's the
   * address just changed.
   */
  protected addressSaved(saved: Address): void {
    if (!this.fromSettings()) {
      this.deliverTo(saved, true);
      return;
    }
    if (this.backToSettingsPage()) return;
    const before = this.editing();
    const current = this.address();
    this.leaveSettings();
    if (
      !current ||
      (before && sameLabel(before.label, current.label)) ||
      sameLabel(saved.label, current.label)
    ) {
      this.deliverTo(saved, true);
      return;
    }
    this.go('restaurant');
    void firstValueFrom(this.api.get('/api/v1/customer/addresses')).then(
      (all) => this.addresses.set(all),
      () => undefined,
    );
  }

  /**
   * Deleted from the settings: back to the settings page if it opened here, else, if the order was
   * going there, it goes to the first one left.
   */
  protected addressRemoved(label: string): void {
    if (this.backToSettingsPage()) return;
    this.addresses.update((all) => all.filter((a) => !sameLabel(a.label, label)));
    this.leaveSettings();
    const current = this.address();
    if (!current || !sameLabel(current.label, label)) {
      this.go('restaurant');
      return;
    }
    const next = this.addresses()[0];
    this.address.set(null);
    this.restaurants.set([]);
    if (next) {
      this.deliverTo(next, true);
    } else {
      this.editing.set(null);
      this.go('address');
    }
  }

  protected choose(restaurant: Restaurant): void {
    if (restaurant.id !== this.selectedId()) this.cart.set({});
    this.selectedId.set(restaurant.id);
    this.hovered.set(null);
    this.go('drop');
  }

  protected pick(id: number): void {
    const restaurant = this.restaurants().find((r) => r.id === id);
    if (restaurant) this.choose(restaurant);
  }

  /**
   * Delivers to `address`, another saved one or one just saved (`fresh`): the restaurants near
   * it, from the top.
   */
  protected deliverTo(address: Address, fresh = false): void {
    const same = !fresh && address.label === this.address()?.label;
    this.go('restaurant');
    if (same) return;
    this.address.set(address);
    this.restaurants.set([]);
    this.selectedId.set(null);
    this.cart.set({});
    void this.load();
  }

  protected confirmDrop(): void {
    this.go('summary');
  }

  protected quantity(id: string): number {
    return this.cart()[id] ?? 0;
  }

  protected change(id: string, by: number): void {
    this.cart.update((cart) => withQuantity(cart, id, (cart[id] ?? 0) + by));
  }

  protected setPayment(value: string): void {
    this.payment.set(value as Payment);
  }

  /** Back a step, or off the page from the first one. */
  protected back(): void {
    const step = this.step();
    if (step === 'address' && this.backToSettingsPage()) return;
    if (step === 'summary') this.go('drop');
    else if (step === 'drop' || step === 'addresses') this.go('restaurant');
    else if (step === 'address' && this.fromSettings() && this.address()) {
      this.leaveSettings();
      this.go('restaurant');
    } else if (step === 'address' && this.address()) this.go('addresses');
    else this.leave();
  }

  protected async place(): Promise<void> {
    const restaurant = this.selected();
    const address = this.address();
    const pin = this.orderMap().pin();
    if (!restaurant || !address || !pin || this.count() === 0 || this.placing()) return;
    if (this.phone() === null && !isPhone(this.newPhone())) {
      this.phoneError.set(
        this.newPhone().trim()
          ? 'Enter a 10-digit mobile number.'
          : 'Add your phone number to order.',
      );
      return;
    }
    this.placing.set(true);
    this.placeFailed.set(false);
    let code: string;
    try {
      if (this.phone() === null) {
        const body = { phone: this.newPhone().trim() };
        this.phone.set((await firstValueFrom(this.api.patch('/api/v1/me', { body }))).phone);
      }
      const order = await firstValueFrom(
        this.api.post('/api/v1/orders', {
          body: placeRequest(restaurant, this.cart(), address, pin, this.payment()),
        }),
      );
      code = order.code;
    } catch (error) {
      const code = problemOf(error)?.code;
      if (code === 'phone_required') {
        this.phone.set(null);
        this.phoneError.set('Add your phone number to order.');
      } else if (code === 'invalid_phone') {
        this.phoneError.set(serverError(code));
      } else {
        this.placeFailed.set(true);
      }
      this.placing.set(false);
      return;
    }
    // Placed: from here on, only the tracking page.
    await this.router.navigate(['/track', code]);
  }

  protected go(step: OrderStep): void {
    this.step.set(step);
    this.placeFailed.set(false);
    // The lists open halfway so the map shows the pins; the pin steps leave the map to the pin;
    // the summary opens fully, as it's what's being read.
    this.sheetSnap.set(
      step === 'restaurant' || step === 'addresses' ? 'half' : step === 'summary' ? 'full' : 'peek',
    );
  }
}
