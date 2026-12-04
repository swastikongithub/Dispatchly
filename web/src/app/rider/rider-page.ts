import { NgTemplateOutlet } from '@angular/common';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { LucideLocateFixed, LucideMapPin, LucideNavigation2, LucidePhone } from '@lucide/angular';
import type { PaddingOptions } from 'maplibre-gl';
import { HttpErrorResponse } from '@angular/common/http';
import { ApiClient } from '../core/api/api-client';
import { AuthSession } from '../core/auth/auth-session';
import { LiveHub } from '../core/live/live-hub';
import { SupportThread, type SupportMessage } from '../core/support/support-thread';
import { tokens } from '../tokens';
import { callLink } from '../tracking/tracking-flow';
import {
  BottomSheet,
  Button,
  Chip,
  IconButton,
  Loader,
  Panel,
  Skeleton,
  SlideToConfirm,
} from '../ui';
import { dropLine, earnedLabel, itemsOf, navigateLink, paymentOf, readyLabel } from './rider-flow';
import { RiderChat } from './rider-chat';
import { RiderMap } from './rider-map';
import { RiderTopBar } from './rider-top-bar';
import { DeliveryRefused, RiderStore, type RidersBatch, type RiderTaskView } from './rider-store';

const px = (value: string) => parseFloat(value);
const ms = (duration: string) => parseFloat(duration);
/** Desktop: the sheet becomes a panel floating on the left, as on the tracking page. */
const PANEL_LAYOUT = `(min-width: ${tokens.layout.breakpoints.dashboardDrawer})`;
const INSET = px(tokens.layout.phoneOverlayInset);
const PANEL_WIDTH = px(tokens.layout.trackingDesktopSheetWidth);
/** Room kept for the map credit above the sheet: a touch target, as on the tracking page. */
const CREDIT_ROW = px(tokens.layout.minTouchTarget);
/** "+₹48" stays this long after a delivery before it fades. */
const EARNED_FOR = ms(tokens.motion.duration.deliveredFadeDelay);
const CODE_SHAKE = ms(tokens.motion.duration.codeShake);
const NEW_TASK_BUZZ = ms(tokens.motion.duration.base);

/**
 * The rider app `/rider` (PLAN.md §5.4, designs/html/rider.html): the dark map, today's earnings,
 * the Online switch and a sheet (a floating panel on desktop) with the current task: the pickup
 * step as designed, then the drop step (§5.5), each confirmed with Slide to confirm. Report a
 * problem opens the rider's chat with dispatch about the order (RiderChat, §5.5).
 */
@Component({
  selector: 'app-rider-page',
  imports: [
    BottomSheet,
    Button,
    Chip,
    IconButton,
    Loader,
    LucideLocateFixed,
    LucideMapPin,
    LucideNavigation2,
    LucidePhone,
    NgTemplateOutlet,
    Panel,
    RiderChat,
    RiderMap,
    RiderTopBar,
    Skeleton,
    SlideToConfirm,
  ],
  providers: [RiderStore],
  templateUrl: './rider-page.html',
  styleUrl: './rider-page.css',
  host: {
    class: 'theme-dark',
    role: 'main',
    '[style.--top-bar-bottom.px]': 'topBarBottom()',
  },
})
export class RiderPage {
  protected readonly store = inject(RiderStore);
  private readonly session = inject(AuthSession);
  private readonly api = inject(ApiClient);
  private readonly injector = inject(Injector);
  private readonly topBar = viewChild.required('topBar', { read: ElementRef<HTMLElement> });
  private readonly sheetRef = viewChild(BottomSheet);
  private readonly slider = viewChild(SlideToConfirm);
  private readonly codeField = viewChild<ElementRef<HTMLInputElement>>('codeField');
  private readonly reportLink = viewChild<ElementRef<HTMLElement>>('report');
  protected readonly map = viewChild.required(RiderMap);

  protected readonly panel = signal(matchMedia(PANEL_LAYOUT).matches);
  protected readonly sheetSnap = signal<'peek' | 'half' | 'full'>('peek');

  protected readonly self = this.store.self;
  protected readonly task = this.store.task;
  protected readonly online = computed(() => (this.self()?.status ?? 'Offline') !== 'Offline');
  protected readonly pickupStep = computed(() => this.task()?.status === 'Assigned');
  protected readonly ready = computed(() => {
    const task = this.task();
    return task ? readyLabel(task.readyAt, this.store.now()) : '';
  });
  protected readonly items = computed(() => {
    const task = this.task();
    return task ? itemsOf(task) : null;
  });
  protected readonly payment = computed(() => {
    const task = this.task();
    return task ? paymentOf(task) : null;
  });
  protected readonly drop = computed(() => {
    const task = this.task();
    return task ? dropLine(task) : '';
  });
  protected readonly customer = computed(() => this.task()?.drop.customerFirstName ?? 'Customer');
  protected readonly navigate = computed(() => {
    const task = this.task();
    return task ? navigateLink(task) : '';
  });
  protected readonly callCafe = computed(() => {
    const task = this.task();
    return task ? callLink(task.restaurant.phone) : '';
  });

  /** The switch's request is out. */
  protected readonly switching = signal(false);
  protected readonly switchError = signal('');
  /**
   * The step whose confirmation is being saved. Only that step's slider shows it: the next step's
   * slider can appear before the answer does (its message can come first) and must start ready.
   */
  protected readonly confirming = signal<'pickup' | 'delivery' | null>(null);
  protected readonly confirmError = signal('');
  protected readonly code = signal('');
  protected readonly wrongCode = signal(false);
  protected readonly shaking = signal(false);
  private readonly taskCode = computed(() => this.task()?.code ?? null);
  /** The rider's chat with dispatch about the current order. */
  protected readonly thread = computed(() => {
    const code = this.taskCode();
    return code ? new SupportThread(this.api, code, 'Rider') : null;
  });
  protected readonly chatOpen = signal(false);
  /** Dispatch wrote while the chat wasn't open: Report a problem shows a dot until it is. */
  protected readonly unread = signal(false);
  /** The last key change, for screen readers. */
  protected readonly announced = signal('');

  protected readonly topBarBottom = signal(0);
  private readonly screenHeight = signal(innerHeight);
  /** Room the sheet or panel and the top bar take on each side of the map. */
  protected readonly padding = computed<Required<PaddingOptions>>(() => {
    const top = this.topBarBottom();
    if (this.panel()) return { top, right: 0, bottom: 0, left: INSET + PANEL_WIDTH };
    return { top, right: 0, bottom: this.sheetRef()?.covers() ?? 0, left: 0 };
  });
  /** The map credit rides above the sheet while there's room for it under the top bar. */
  private readonly creditRides = computed(
    () =>
      !this.panel() &&
      this.screenHeight() - this.padding().bottom - this.topBarBottom() >= CREDIT_ROW,
  );
  protected readonly creditBottom = computed(() =>
    this.creditRides() ? this.padding().bottom : 0,
  );
  protected readonly mapPadding = computed<Required<PaddingOptions>>(() => {
    const padding = this.padding();
    if (this.panel()) return padding;
    return { ...padding, bottom: padding.bottom + (this.creditRides() ? CREDIT_ROW : 0) };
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

    // A new step: the sheet rises for a task and settles without one. A new task also buzzes the
    // phone; each step is announced (PLAN.md §5.4). What's there on first load is just shown.
    let shown: { code: string | null; status: string | null } | null = null;
    effect(() => {
      if (this.store.phase() !== 'ready') return;
      const task = this.task();
      const step = { code: task?.code ?? null, status: task?.status ?? null };
      untracked(() => {
        if (shown && shown.code === step.code && shown.status === step.status) return;
        if (shown) this.onStep(step.code !== null && step.code !== shown.code);
        shown = step;
        this.sheetSnap.set(task ? 'full' : 'peek');
      });
    });

    // "+₹48" fades a few seconds after a delivery.
    effect((onCleanup) => {
      if (!this.store.earned()) return;
      const timer = setTimeout(() => this.store.earned.set(null), EARNED_FOR);
      onCleanup(() => clearTimeout(timer));
    });

    // Join the rider's group and the public one (her position), then read the day.
    const hub = new LiveHub({
      token: () => this.session.token(),
      onConnect: async (connection) => {
        this.store.holdMessages();
        await connection.invoke('JoinRider');
        await connection.invoke('JoinPublic');
        await this.store.load();
        if (this.chatOpen()) void this.thread()?.load();
      },
      onUnauthorized: () => this.session.expire(),
    });
    const onTask = (view: RiderTaskView, at: string) => this.store.onTask(view, at);
    hub.on('task:assigned', onTask);
    hub.on('task:changed', onTask);
    hub.on('riders:batch', (batch: RidersBatch) => this.store.onBatch(batch));
    // The public group's city numbers and new orders: not shown here, handled so SignalR doesn't
    // warn of them.
    hub.on('stats:changed', () => {});
    hub.on('order:placed', () => {});
    hub.on('support:message', (message: SupportMessage) => this.onSupport(message));
    void this.session.token().then(
      () => hub.start(),
      () => void hub.start(),
    );
    destroyRef.onDestroy(() => void hub.stop());
  }

  protected async toggleOnline(): Promise<void> {
    if (this.switching()) return;
    const online = !this.online();
    this.switching.set(true);
    this.switchError.set('');
    try {
      await this.store.setOnline(online);
      this.announced.set(online ? 'You’re online' : 'You’re offline');
    } catch (error) {
      this.switchError.set(
        error instanceof HttpErrorResponse && error.status === 409
          ? 'Finish this delivery before going offline.'
          : `Couldn’t go ${online ? 'online' : 'offline'}. Try again.`,
      );
    } finally {
      this.switching.set(false);
    }
  }

  protected async confirmPickup(): Promise<void> {
    this.confirming.set('pickup');
    this.confirmError.set('');
    try {
      await this.store.pickup();
    } catch {
      this.confirmError.set('Couldn’t confirm the pickup. Try again.');
      this.slider()?.reset();
    } finally {
      this.confirming.set(null);
    }
  }

  protected async confirmDelivery(): Promise<void> {
    this.confirming.set('delivery');
    this.confirmError.set('');
    this.wrongCode.set(false);
    try {
      const earned = await this.store.deliver(this.code());
      this.announced.set(`Delivered. ${earnedLabel(earned.paise)} earned`);
    } catch (error) {
      this.slider()?.reset();
      if (error instanceof DeliveryRefused && error.wrongCode) {
        this.wrongCode.set(true);
        this.shake();
        this.codeField()?.nativeElement.focus();
      } else {
        this.confirmError.set('Couldn’t confirm the delivery. Try again.');
      }
    } finally {
      this.confirming.set(null);
    }
  }

  protected openChat(): void {
    this.unread.set(false);
    this.chatOpen.set(true);
  }

  /** Back to the task, with focus on Report a problem. */
  protected closeChat(): void {
    this.chatOpen.set(false);
    afterNextRender(() => this.reportLink()?.nativeElement.focus(), { injector: this.injector });
  }

  private onSupport(message: SupportMessage): void {
    const thread = this.thread();
    if (!thread || message.code !== thread.code) return;
    thread.add(message);
    if (message.sender === 'Dispatcher' && !this.chatOpen()) {
      this.unread.set(true);
      this.announced.set('New message from dispatch');
    }
  }

  protected setCode(value: string): void {
    const digits = value.replace(/\D/g, '').slice(0, 4);
    this.code.set(digits);
    this.wrongCode.set(false);
    const field = this.codeField()?.nativeElement;
    if (field && field.value !== digits) field.value = digits;
  }

  /** Once, 300 ms (PLAN.md §5.4); not at all with reduced motion. */
  private shake(): void {
    this.shaking.set(false);
    requestAnimationFrame(() => {
      this.shaking.set(true);
      setTimeout(() => this.shaking.set(false), CODE_SHAKE);
    });
  }

  private onStep(newTask: boolean): void {
    // The chat is about one order; another one, or none, closes it.
    if (newTask || !this.task()) {
      this.chatOpen.set(false);
      this.unread.set(false);
    }
    this.code.set('');
    this.wrongCode.set(false);
    this.confirmError.set('');
    const task = this.task();
    if (!task) {
      this.announced.set('Waiting for orders near you');
      return;
    }
    if (newTask) {
      if (matchMedia('(pointer: coarse)').matches) navigator.vibrate?.(NEW_TASK_BUZZ);
      this.announced.set(`New order: pick up from ${task.restaurant.name}`);
    } else if (task.status !== 'Assigned') {
      this.announced.set(`Picked up. Drop at ${task.drop.area}`);
    }
  }
}
