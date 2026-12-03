import { Component, inject, output, signal } from '@angular/core';
import {
  LucideCircleAlert,
  LucideCircleCheck,
  LucideEye,
  LucideEyeOff,
  LucideX,
} from '@lucide/angular';
import { firstValueFrom } from 'rxjs';
import { ApiClient, problemOf, type Api } from '../core/api/api-client';
import { isPhone, MIN_PASSWORD, serverError } from '../auth/auth-form';
import { Button, IconButton } from '../ui';

export type NewRider = Api['AddRiderRequest'];
export type NewRiderErrors = Partial<Record<keyof NewRider, string>>;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** What's wrong with a new rider, field by field; empty when they can be added. */
export function riderErrors(rider: NewRider): NewRiderErrors {
  const errors: NewRiderErrors = {};
  if (!rider.name.trim()) errors.name = 'Enter their name.';
  const email = rider.email.trim();
  if (!email) errors.email = 'Enter their email address.';
  else if (!EMAIL.test(email)) errors.email = 'Enter an email address like name@example.com.';
  if (!rider.phone.trim()) errors.phone = 'Enter their mobile number.';
  else if (!isPhone(rider.phone)) errors.phone = 'Enter a 10-digit mobile number.';
  if (!rider.vehicle.trim()) errors.vehicle = 'Enter their vehicle.';
  if (!rider.plate.trim()) errors.plate = 'Enter the number plate.';
  if (!rider.password) errors.password = 'Choose a password for them.';
  else if (rider.password.length < MIN_PASSWORD) {
    errors.password = `Use at least ${MIN_PASSWORD} characters.`;
  }
  return errors;
}

const EMPTY: NewRider = { name: '', email: '', phone: '', vehicle: '', plate: '', password: '' };

/**
 * Add rider (PLAN.md §3.4 `POST /riders`, §5.5 for approval): a dispatcher makes a rider and the
 * account they sign in with, since riders can't sign up. Opens where Support does, below the top
 * bar on the right, and is built from the support panel and the sign-in page's fields.
 */
@Component({
  selector: 'app-add-rider',
  imports: [
    Button,
    IconButton,
    LucideCircleAlert,
    LucideCircleCheck,
    LucideEye,
    LucideEyeOff,
    LucideX,
  ],
  template: `
    <div class="head">
      <h2 class="title" id="add-rider-title">Add rider</h2>
      <button
        type="button"
        uiIconButton="raised"
        shape="square"
        aria-label="Close add rider"
        (click)="closed.emit()"
      >
        <svg lucideX aria-hidden="true"></svg>
      </button>
    </div>

    @if (added(); as rider) {
      <div class="done" role="status">
        <svg lucideCircleCheck aria-hidden="true"></svg>
        <p class="done-title">{{ rider.name }} can sign in now.</p>
        <p class="lead">
          Send them their email, <strong>{{ rider.email }}</strong>, and the password you set. They
          show up on the map once they go online.
        </p>
      </div>
      <div class="actions">
        <button type="button" uiButton="secondary" size="lg" (click)="again()">Add another</button>
        <button type="button" uiButton="primary" (click)="closed.emit()">Done</button>
      </div>
    } @else {
      <p class="lead">
        They sign in with this email and password. Riders can’t sign up themselves.
      </p>
      <form class="form" novalidate (submit)="submit($event)">
        <div class="field">
          <label for="rider-name">Full name</label>
          <div class="control">
            <input
              #nameField
              id="rider-name"
              type="text"
              autocomplete="off"
              [value]="rider().name"
              [attr.aria-invalid]="errors().name ? true : null"
              [attr.aria-describedby]="errors().name ? 'rider-name-error' : null"
              (input)="set('name', nameField.value)"
            />
          </div>
          @if (errors().name; as message) {
            <p id="rider-name-error" class="message error">{{ message }}</p>
          }
        </div>

        <div class="field">
          <label for="rider-email">Email</label>
          <div class="control">
            <input
              #emailField
              id="rider-email"
              type="email"
              inputmode="email"
              autocomplete="off"
              spellcheck="false"
              [value]="rider().email"
              [attr.aria-invalid]="errors().email ? true : null"
              [attr.aria-describedby]="errors().email ? 'rider-email-error' : null"
              (input)="set('email', emailField.value)"
            />
          </div>
          @if (errors().email; as message) {
            <p id="rider-email-error" class="message error">{{ message }}</p>
          }
        </div>

        <div class="field">
          <label for="rider-phone">Mobile number</label>
          <div class="control">
            <input
              #phoneField
              id="rider-phone"
              type="tel"
              inputmode="tel"
              autocomplete="off"
              [value]="rider().phone"
              [attr.aria-invalid]="errors().phone ? true : null"
              [attr.aria-describedby]="errors().phone ? 'rider-phone-error' : 'rider-phone-hint'"
              (input)="set('phone', phoneField.value)"
            />
          </div>
          @if (errors().phone; as message) {
            <p id="rider-phone-error" class="message error">{{ message }}</p>
          } @else {
            <p id="rider-phone-hint" class="message">Customers call them on it.</p>
          }
        </div>

        <div class="pair">
          <div class="field">
            <label for="rider-vehicle">Vehicle</label>
            <div class="control">
              <input
                #vehicleField
                id="rider-vehicle"
                type="text"
                autocomplete="off"
                [value]="rider().vehicle"
                [attr.aria-invalid]="errors().vehicle ? true : null"
                [attr.aria-describedby]="errors().vehicle ? 'rider-vehicle-error' : null"
                (input)="set('vehicle', vehicleField.value)"
              />
            </div>
            @if (errors().vehicle; as message) {
              <p id="rider-vehicle-error" class="message error">{{ message }}</p>
            }
          </div>
          <div class="field">
            <label for="rider-plate">Number plate</label>
            <div class="control">
              <input
                #plateField
                id="rider-plate"
                type="text"
                autocomplete="off"
                autocapitalize="characters"
                spellcheck="false"
                [value]="rider().plate"
                [attr.aria-invalid]="errors().plate ? true : null"
                [attr.aria-describedby]="errors().plate ? 'rider-plate-error' : null"
                (input)="set('plate', plateField.value)"
              />
            </div>
            @if (errors().plate; as message) {
              <p id="rider-plate-error" class="message error">{{ message }}</p>
            }
          </div>
        </div>

        <div class="field">
          <label for="rider-password">Password</label>
          <div class="control">
            <input
              #passwordField
              id="rider-password"
              autocomplete="new-password"
              [type]="shown() ? 'text' : 'password'"
              [value]="rider().password"
              [attr.aria-invalid]="errors().password ? true : null"
              [attr.aria-describedby]="
                errors().password ? 'rider-password-error' : 'rider-password-hint'
              "
              (input)="set('password', passwordField.value)"
            />
            <button
              type="button"
              class="eye"
              aria-label="Show password"
              [attr.aria-pressed]="shown()"
              (click)="shown.set(!shown())"
            >
              @if (shown()) {
                <svg lucideEyeOff aria-hidden="true"></svg>
              } @else {
                <svg lucideEye aria-hidden="true"></svg>
              }
            </button>
          </div>
          @if (errors().password; as message) {
            <p id="rider-password-error" class="message error">{{ message }}</p>
          } @else {
            <p id="rider-password-hint" class="message">At least {{ minPassword }} characters.</p>
          }
        </div>

        @if (error(); as message) {
          <p class="alert" role="alert">
            <svg lucideCircleAlert aria-hidden="true"></svg>{{ message }}
          </p>
        }

        <div class="actions">
          <button type="button" uiButton="secondary" size="lg" (click)="closed.emit()">
            Cancel
          </button>
          <button type="submit" uiButton="primary" [loading]="saving()">
            {{ saving() ? 'Adding rider…' : 'Add rider' }}
          </button>
        </div>
      </form>
    }
  `,
  styleUrl: '../auth/auth-fields.css',
  styles: `
    /* Below the dashboard's top bar (--panel-top), on the right, where Support opens. */
    :host {
      position: absolute;
      z-index: 2;
      top: calc(var(--panel-top) + var(--spacing-12));
      right: var(--spacing-dashboard-padding);
      width: min(var(--spacing-rider-card-width), 100% - var(--spacing-dashboard-padding) * 2);
      max-height: calc(
        100% - var(--panel-top) - var(--spacing-12) - var(--spacing-dashboard-padding)
      );
      overflow-y: auto;
      overscroll-behavior: contain;
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      gap: var(--spacing-10);
      padding: var(--spacing-16) var(--spacing-12) var(--spacing-12);
      border-radius: var(--radius-panel);
      animation: add-rider-in var(--duration-base) var(--ease-enter);
    }
    @keyframes add-rider-in {
      from {
        opacity: 0;
        transform: translateY(calc(var(--spacing-8) * -1));
      }
    }
    @media (prefers-reduced-motion: reduce) {
      :host {
        animation: none;
      }
    }
    .head {
      display: flex;
      align-items: center;
      gap: var(--spacing-8);
      padding: 0 var(--spacing-4);
    }
    .title {
      flex: 1;
      margin: 0;
      font-family: var(--font-display);
      font-size: var(--text-panel-title);
      font-weight: var(--text-panel-title--font-weight);
      letter-spacing: var(--text-panel-title--letter-spacing);
    }
    .lead {
      margin: 0;
      padding: 0 var(--spacing-4);
      font-size: var(--text-meta);
      line-height: var(--text-body-small--line-height);
      color: var(--ui-text-secondary);
    }
    .lead strong {
      font-weight: var(--font-weight-semibold);
      color: var(--ui-text-primary);
      overflow-wrap: anywhere;
    }
    .form {
      padding: var(--spacing-4);
    }
    label,
    .message {
      color: var(--ui-text-secondary);
    }
    .message.error {
      color: var(--ui-late-text);
    }
    /* Side by side: equal columns that may shrink below the inputs' own width, tops aligned. */
    .pair {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: var(--spacing-12);
      margin-top: var(--spacing-18);
    }
    .pair .field + .field {
      margin-top: 0;
    }
    .pair + .field {
      margin-top: var(--spacing-18);
    }
    .actions {
      display: flex;
      justify-content: flex-end;
      gap: var(--spacing-8);
      margin-top: var(--spacing-24);
    }
    .done {
      display: flex;
      flex-direction: column;
      gap: var(--spacing-8);
      padding: var(--spacing-8) 0 0;
    }
    .done svg {
      width: var(--icon-size-22);
      height: var(--icon-size-22);
      margin-left: var(--spacing-4);
      color: var(--ui-accent);
    }
    .done-title {
      margin: 0;
      padding: 0 var(--spacing-4);
      font-size: var(--text-body-small);
      font-weight: var(--font-weight-semibold);
    }
    /* Lined up with the form's buttons, which sit inside its padding. */
    .done + .actions {
      margin-top: var(--spacing-8);
      padding: 0 var(--spacing-4) var(--spacing-4);
    }
  `,
  host: {
    class: 'ui-panel',
    role: 'dialog',
    'aria-labelledby': 'add-rider-title',
  },
})
export class AddRider {
  private readonly api = inject(ApiClient);

  readonly closed = output<void>();

  protected readonly minPassword = MIN_PASSWORD;
  protected readonly rider = signal<NewRider>(EMPTY);
  /** Shown once they've tried to add, then kept current as they type. */
  protected readonly errors = signal<NewRiderErrors>({});
  private tried = false;
  protected readonly shown = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly added = signal<Api['AddedRider'] | null>(null);

  protected set(key: keyof NewRider, value: string): void {
    this.rider.update((rider) => ({ ...rider, [key]: value }));
    if (this.tried) this.errors.set(riderErrors(this.rider()));
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (this.saving()) return;
    this.tried = true;
    const errors = riderErrors(this.rider());
    this.errors.set(errors);
    this.error.set(null);
    if (Object.keys(errors).length) return;
    this.saving.set(true);
    const rider = this.rider();
    try {
      const body = {
        ...rider,
        name: rider.name.trim(),
        email: rider.email.trim(),
        phone: rider.phone.trim(),
        vehicle: rider.vehicle.trim(),
        plate: rider.plate.trim().toUpperCase(),
      };
      this.added.set(await firstValueFrom(this.api.post('/api/v1/riders', { body })));
    } catch (error) {
      const code = problemOf(error)?.code;
      this.error.set(
        code === 'email_taken' ? 'There’s already an account with this email.' : serverError(code),
      );
    } finally {
      this.saving.set(false);
    }
  }

  protected again(): void {
    this.rider.set(EMPTY);
    this.errors.set({});
    this.tried = false;
    this.shown.set(false);
    this.added.set(null);
  }
}
