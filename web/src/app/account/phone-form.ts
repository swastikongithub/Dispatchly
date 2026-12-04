import {
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { isPhone, serverError } from '../auth/auth-form';
import { ApiClient, problemOf, type Api } from '../core/api/api-client';
import { Button, Skeleton } from '../ui';

export type Profile = Api['Profile'];

/**
 * A customer's phone number, which they need to order so their rider can call them (PLAN.md §5.5):
 * the sign-in page's field, in the page's colours, and Save number. In the account menu's
 * settings.
 */
@Component({
  selector: 'app-phone-form',
  imports: [Button, Skeleton],
  template: `
    <form class="themed" novalidate (submit)="save($event)">
      <label [for]="fieldId()">Phone number</label>
      <div class="control" [uiSkeleton]="current() === undefined">
        <input
          #phoneField
          type="tel"
          inputmode="tel"
          autocomplete="tel"
          [id]="fieldId()"
          [value]="phone()"
          [disabled]="current() === undefined"
          [attr.aria-invalid]="error() ? true : null"
          [attr.aria-describedby]="fieldId() + '-message'"
          (input)="phone.set(phoneField.value); error.set(null); done.set(false)"
        />
      </div>
      <p class="message" aria-live="polite" [id]="fieldId() + '-message'" [class.error]="!!error()">
        @if (error(); as error) {
          {{ error }}
        } @else if (done()) {
          Saved. Your rider can call you on it.
        } @else {
          You’ll need it to order, so your rider can call you.
        }
      </p>
      <button
        uiButton="secondary"
        type="submit"
        class="save"
        [loading]="saving()"
        [unavailable]="!changed()"
      >
        {{ saving() ? 'Saving…' : 'Save number' }}
      </button>
    </form>
  `,
  styleUrl: '../auth/auth-fields.css',
  styles: `
    :host {
      display: block;
    }
    .save {
      width: 100%;
      margin-top: var(--spacing-12);
    }
  `,
})
export class PhoneForm {
  private readonly api = inject(ApiClient);

  /** The number saved on the account: null for none yet, undefined while it loads. */
  readonly current = input<string | null | undefined>(undefined);
  readonly fieldId = input('phone');
  /** Saved: the account as it is now. */
  readonly saved = output<Profile>();

  protected readonly phone = signal('');
  protected readonly error = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly done = signal(false);
  protected readonly changed = computed(
    () => !!this.phone().trim() && this.phone().trim() !== (this.current() ?? ''),
  );

  constructor() {
    effect(() => {
      const current = this.current();
      untracked(() => this.phone.set(current ?? ''));
    });
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (this.saving() || !this.changed()) return;
    if (!isPhone(this.phone())) {
      this.error.set('Enter a 10-digit mobile number.');
      return;
    }
    this.saving.set(true);
    try {
      const body = { phone: this.phone().trim() };
      const profile = await firstValueFrom(this.api.patch('/api/v1/me', { body }));
      this.phone.set(profile.phone ?? '');
      this.done.set(true);
      this.saved.emit(profile);
    } catch (error) {
      this.error.set(serverError(problemOf(error)?.code));
    } finally {
      this.saving.set(false);
    }
  }
}
