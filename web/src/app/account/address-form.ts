import {
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { LucideMapPin } from '@lucide/angular';
import { firstValueFrom, type Subscription } from 'rxjs';
import { ApiClient, problemOf, type Api } from '../core/api/api-client';
import { lngLat, type LngLat } from '../dispatch/route-geometry';
import { sameLabel as same, type Address } from '../order/order-flow';
import { Button, Loader, SearchField, Segmented, type SegmentOption } from '../ui';

export type Place = Api['PlaceSuggestion'];

/** The search starts at this many letters, as the server asks. */
export const MIN_QUERY = 3;
/** Waits for a pause in the typing before searching (an input rule, not a motion value). */
const PAUSE_MS = 250;
/** Up to this many, as the server keeps (Customer.MaxLabelLength). */
const MAX_NAME = 40;

type Choice = 'Home' | 'Work' | 'Other';
const CHOICES: SegmentOption[] = [
  { value: 'Home', label: 'Home' },
  { value: 'Work', label: 'Work' },
  { value: 'Other', label: 'Other' },
];

/** The search's results: none yet, coming, in, or the search isn't working. */
interface Results {
  places: Place[] | null;
  pending: boolean;
  failed: boolean;
}
const NONE: Results = { places: null, pending: false, failed: false };

/**
 * Adding or changing a saved address (PLAN.md §5.5, for approval): the map's pin is the door. A
 * search as you type (OpenStreetMap's places, through the API) takes the pin to the place picked;
 * the house and street say where the door is; and it's saved as Home, Work or a name. Built from
 * the search field and its results (the dashboard's search), the sign-in page's fields and the
 * segmented control.
 */
@Component({
  selector: 'app-address-form',
  imports: [Button, Loader, LucideMapPin, SearchField, Segmented],
  template: `
    <ui-search-field
      placeholder="Search for an area, street or building"
      label="Search for the address"
      [keyboardShortcut]="false"
      [value]="query()"
      [combobox]="true"
      [expanded]="listed()"
      [controls]="listId"
      [activeDescendant]="activeId()"
      (valueChange)="type($event)"
      (keydown)="onKey($event)"
      (focusin)="focused.set(true)"
      (focusout)="onFocusOut($event)"
    />

    @if (open()) {
      <div class="results">
        @if (results().places; as places) {
          <ul [id]="listId" role="listbox" aria-label="Places">
            @for (place of places; track $index; let i = $index) {
              <li
                role="option"
                [id]="optionId(i)"
                [attr.aria-selected]="i === active()"
                (pointerdown)="$event.preventDefault()"
                (click)="pick(place)"
                (pointermove)="active.set(i)"
              >
                <svg lucideMapPin aria-hidden="true"></svg>
                <span class="text">
                  <span class="name">{{ place.name }}</span>
                  <span class="detail">{{ place.detail }}</span>
                </span>
              </li>
            } @empty {
              <li class="none" role="presentation">
                Nothing matches “{{ query().trim() }}”. Move the map to put the pin on the door.
              </li>
            }
          </ul>
        } @else if (results().failed) {
          <p class="none" role="status">
            Search isn’t working right now. Move the map to put the pin on the door.
          </p>
        } @else if (results().pending) {
          <ui-loader class="searching" label="Searching" />
        } @else {
          <p class="none">Type {{ minQuery }} letters or more.</p>
        }
      </div>
    } @else {
      <div class="field themed">
        <label for="address-street">House and street</label>
        <div class="control">
          <input
            #streetField
            id="address-street"
            type="text"
            autocomplete="address-line1"
            maxlength="200"
            [value]="street()"
            [attr.aria-invalid]="streetError() ? true : null"
            aria-describedby="address-street-message"
            (input)="street.set(streetField.value); streetError.set(null)"
            (keydown.enter)="save()"
          />
        </div>
        <p id="address-street-message" class="message" [class.error]="!!streetError()">
          {{ streetError() ?? 'Add the flat or house number, so your rider finds the door.' }}
        </p>
      </div>

      <div class="field themed">
        <span class="label" id="address-name-label">Save as</span>
        <ui-segmented
          label="Save as"
          [options]="choices"
          [value]="choice()"
          (valueChange)="choose($event)"
        />
        @if (choice() === 'Other') {
          <div class="control name-control">
            <input
              #nameField
              id="address-name"
              type="text"
              [attr.maxlength]="maxName"
              aria-labelledby="address-name-label"
              [value]="name()"
              [attr.aria-invalid]="nameError() ? true : null"
              aria-describedby="address-name-message"
              (input)="name.set(nameField.value); nameError.set(null)"
              (keydown.enter)="save()"
            />
          </div>
        }
        <p id="address-name-message" class="message" [class.error]="!!nameError()">
          @if (nameError(); as error) {
            {{ error }}
          } @else if (replaces()) {
            You have a {{ label().trim() }} address already. Saving replaces it.
          } @else if (choice() === 'Other') {
            A name you’ll know it by, like Gym or Parents.
          }
        </p>
      </div>

      <div class="actions" uiSheetPeek>
        <button type="button" uiButton class="wide" [loading]="saving()" (click)="save()">
          {{ saving() ? 'Saving…' : 'Save address' }}
        </button>
        @if (editing()) {
          <button
            type="button"
            uiButton="secondary"
            class="wide"
            [loading]="removing()"
            (click)="remove()"
          >
            {{ removing() ? 'Deleting…' : 'Delete address' }}
          </button>
        }
        @if (failed(); as message) {
          <p class="failed" role="alert">{{ message }}</p>
        }
      </div>
    }
  `,
  styleUrl: '../auth/auth-fields.css',
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--spacing-18);
    }
    .field + .field {
      margin-top: 0;
    }
    .label {
      display: block;
      margin-bottom: var(--spacing-8);
      font-size: var(--text-ui);
      font-weight: var(--font-weight-medium);
      color: var(--ui-text-secondary);
    }
    .name-control {
      margin-top: var(--spacing-8);
    }
    .message:empty {
      display: none;
    }
    .actions {
      display: flex;
      flex-direction: column;
      gap: var(--spacing-8);
    }
    .wide {
      width: 100%;
    }
    .failed {
      margin: 0;
      font-size: var(--text-ui);
      color: var(--ui-late-text);
    }

    /* The places, as the dashboard search lists its results. */
    ul {
      list-style: none;
      margin: calc(var(--spacing-8) * -1) calc(var(--spacing-6) * -1) 0;
      padding: 0;
    }
    [role='option'] {
      display: flex;
      align-items: flex-start;
      gap: var(--spacing-10);
      padding: var(--spacing-10);
      border-radius: var(--radius-control);
      cursor: pointer;
    }
    [role='option'][aria-selected='true'] {
      background: var(--ui-selected);
    }
    [role='option'] svg {
      flex: none;
      width: var(--icon-size-18);
      height: var(--icon-size-18);
      color: var(--ui-text-secondary);
    }
    .text {
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: var(--spacing-3);
    }
    .name {
      font-size: var(--text-ui);
      font-weight: var(--font-weight-semibold);
    }
    .detail,
    .none {
      font-size: var(--text-meta);
      color: var(--ui-text-secondary);
    }
    .detail {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .none {
      margin: 0;
      padding: var(--spacing-10) 0;
    }
    .searching {
      padding: var(--spacing-24) 0;
    }
  `,
})
export class AddressForm {
  private readonly api = inject(ApiClient);
  private readonly host: HTMLElement = inject(ElementRef).nativeElement;
  private readonly field = viewChild.required(SearchField);

  /** Where the pin is: the middle of the visible map. The search looks near it first. */
  readonly pin = input<LngLat | null>(null);
  /** The customer's saved addresses, for the names they've used. */
  readonly saved = input<readonly Address[]>([]);
  /** The saved address being changed; null for a new one. */
  readonly editing = input<Address | null>(null);

  /** A place was picked: the map takes the pin there. */
  readonly moveTo = output<LngLat>();
  /** Saved: the address as the server keeps it. */
  readonly done = output<Address>();
  /** Deleted: the name it was saved as. */
  readonly removed = output<string>();

  protected readonly listId = `places-${Math.random().toString(36).slice(2)}`;
  protected readonly choices = CHOICES;
  protected readonly minQuery = MIN_QUERY;
  protected readonly maxName = MAX_NAME;

  protected readonly query = signal('');
  protected readonly focused = signal(false);
  protected readonly active = signal(0);
  protected readonly results = signal<Results>(NONE);
  /** A place was picked: the field shows it, and the list stays closed until more is typed. */
  private readonly picked = signal(false);

  protected readonly street = signal('');
  protected readonly streetError = signal<string | null>(null);
  protected readonly choice = signal<Choice>('Home');
  protected readonly name = signal('');
  protected readonly nameError = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly removing = signal(false);
  protected readonly failed = signal<string | null>(null);

  /** The search's suggestions are showing, in place of the rest of the form. */
  readonly open = computed(
    () => this.focused() && !this.picked() && this.query().trim().length > 0,
  );
  protected readonly listed = computed(() => this.open() && this.results().places !== null);
  protected readonly activeId = computed(() =>
    this.listed() && this.results().places?.length ? this.optionId(this.active()) : null,
  );
  /** The name it'll be saved as. */
  readonly label = computed(() => (this.choice() === 'Other' ? this.name() : this.choice()));
  /** Another saved address has that name, and saving puts this one in its place. */
  protected readonly replaces = computed(() => {
    const label = this.label().trim();
    const editing = this.editing();
    return (
      !!label &&
      !(editing && same(editing.label, label)) &&
      this.saved().some((a) => same(a.label, label))
    );
  });

  private timer?: ReturnType<typeof setTimeout>;
  private request?: Subscription;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.timer);
      this.request?.unsubscribe();
    });

    // A saved address opens as it was saved; a new one as the first of Home and Work not used yet.
    effect(() => {
      const editing = this.editing();
      untracked(() => {
        if (editing) {
          this.street.set(editing.address);
          const preset = CHOICES.find((c) => c.value !== 'Other' && same(c.value, editing.label));
          this.choice.set((preset?.value as Choice | undefined) ?? 'Other');
          this.name.set(preset ? '' : editing.label);
        } else {
          const used = (label: string) => this.saved().some((a) => same(a.label, label));
          this.choice.set(!used('Home') ? 'Home' : !used('Work') ? 'Work' : 'Other');
        }
      });
    });
  }

  protected optionId(index: number): string {
    return `${this.listId}-${index}`;
  }

  /** What's typed is searched for once the typing pauses; the last places stay until new ones come. */
  protected type(text: string): void {
    this.query.set(text);
    this.picked.set(false);
    this.active.set(0);
    clearTimeout(this.timer);
    this.request?.unsubscribe();
    const q = text.trim();
    if (q.length < MIN_QUERY) {
      this.results.set(NONE);
      return;
    }
    this.results.update((r) => ({ ...r, pending: true, failed: false }));
    this.timer = setTimeout(() => this.search(q), PAUSE_MS);
  }

  protected onKey(event: KeyboardEvent): void {
    const places = this.listed() ? (this.results().places ?? []) : [];
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        if (!places.length) return;
        event.preventDefault();
        this.active.update(
          (i) => (i + (event.key === 'ArrowDown' ? 1 : places.length - 1)) % places.length,
        );
        queueMicrotask(() =>
          document.getElementById(this.optionId(this.active()))?.scrollIntoView({
            block: 'nearest',
          }),
        );
        break;
      case 'Enter': {
        const place = places[this.active()];
        if (place) {
          event.preventDefault();
          this.pick(place);
        }
        break;
      }
      case 'Escape':
        // Esc closes the places first; the page's own Esc doesn't see it.
        if (this.open()) {
          event.stopPropagation();
          this.picked.set(true);
        }
        break;
    }
  }

  protected onFocusOut(event: FocusEvent): void {
    const field = event.currentTarget as HTMLElement;
    if (!field.contains(event.relatedTarget as Node | null)) this.focused.set(false);
  }

  /** The pin goes to the place, and its name starts the house and street if they're empty. */
  protected pick(place: Place): void {
    this.query.set(place.name);
    this.picked.set(true);
    this.moveTo.emit(lngLat(place.location));
    if (!this.street().trim()) {
      this.street.set(place.name);
      this.streetError.set(null);
    }
    this.field().blur();
  }

  protected choose(value: string): void {
    this.choice.set(value as Choice);
    this.nameError.set(null);
    if (value === 'Other') {
      queueMicrotask(() => this.host.querySelector<HTMLInputElement>('#address-name')?.focus());
    }
  }

  protected async save(): Promise<void> {
    const pin = this.pin();
    if (!pin || this.saving() || this.removing()) return;
    const address = this.street().trim();
    const label = this.label().trim();
    if (!address) {
      this.streetError.set('Add the house and street.');
      this.host.querySelector<HTMLInputElement>('#address-street')?.focus();
      return;
    }
    if (!label) {
      this.nameError.set('Name the address, like Gym or Parents.');
      this.host.querySelector<HTMLInputElement>('#address-name')?.focus();
      return;
    }
    this.saving.set(true);
    this.failed.set(null);
    let saved: Address;
    try {
      const body = { label, lat: pin[1], lng: pin[0], address };
      saved = await firstValueFrom(this.api.post('/api/v1/customer/addresses', { body }));
      // Renamed: the old name goes.
      const before = this.editing();
      if (before && !same(before.label, label)) {
        await firstValueFrom(
          this.api.delete('/api/v1/customer/addresses/{label}', { path: { label: before.label } }),
        ).catch(() => undefined);
      }
    } catch (error) {
      const code = problemOf(error)?.code;
      this.failed.set(
        code === 'outside_delivery_area'
          ? 'No restaurant delivers there yet. Check the pin is on the door.'
          : code === 'too_many_addresses'
            ? 'You can save up to 10 addresses. Delete one first.'
            : 'Couldn’t save the address. Try again.',
      );
      return;
    } finally {
      this.saving.set(false);
    }
    this.done.emit(saved);
  }

  protected async remove(): Promise<void> {
    const editing = this.editing();
    if (!editing || this.removing() || this.saving()) return;
    this.removing.set(true);
    this.failed.set(null);
    try {
      await firstValueFrom(
        this.api.delete('/api/v1/customer/addresses/{label}', { path: { label: editing.label } }),
      );
    } catch (error) {
      // Already gone is as good as deleted.
      if (problemOf(error)?.status !== 404) {
        this.failed.set('Couldn’t delete the address. Try again.');
        this.removing.set(false);
        return;
      }
    }
    this.removing.set(false);
    this.removed.emit(editing.label);
  }

  private search(q: string): void {
    const pin = this.pin();
    const near = pin ? `${pin[1].toFixed(4)},${pin[0].toFixed(4)}` : undefined;
    this.request = this.api.get('/api/v1/places', { query: near ? { q, near } : { q } }).subscribe({
      next: (places) => this.results.set({ places, pending: false, failed: false }),
      error: () => this.results.set({ places: null, pending: false, failed: true }),
    });
  }
}
