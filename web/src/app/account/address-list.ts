import { Component, input, output } from '@angular/core';
import {
  LucideBriefcase,
  LucideCheck,
  LucideChevronRight,
  LucideHouse,
  LucideMapPin,
  LucidePlus,
} from '@lucide/angular';
import type { Address } from '../order/order-flow';

/**
 * A customer's saved addresses (PLAN.md §5.5, for approval), with Add address at the foot. Choosing
 * one (the order page) marks the one being delivered to; editing them (the account menu's
 * settings) leads on to each. Built from the account menu's rows.
 */
@Component({
  selector: 'app-address-list',
  imports: [
    LucideBriefcase,
    LucideCheck,
    LucideChevronRight,
    LucideHouse,
    LucideMapPin,
    LucidePlus,
  ],
  template: `
    <ul class="rows" [attr.aria-label]="label()">
      @for (address of addresses(); track address.label) {
        @let current = mode() === 'choose' && address.label === currentLabel();
        <li>
          <button
            type="button"
            class="row"
            [attr.aria-current]="current || null"
            (click)="pick.emit(address)"
          >
            @switch (kind(address.label)) {
              @case ('home') {
                <svg lucideHouse aria-hidden="true"></svg>
              }
              @case ('work') {
                <svg lucideBriefcase aria-hidden="true"></svg>
              }
              @default {
                <svg lucideMapPin aria-hidden="true"></svg>
              }
            }
            <span class="text">
              <span class="title">{{ address.label }}</span>
              <span class="sub">{{ address.address }} · {{ address.area }}</span>
            </span>
            @if (current) {
              <svg lucideCheck class="end current" aria-hidden="true"></svg>
            } @else if (mode() === 'edit') {
              <svg lucideChevronRight class="end" aria-hidden="true"></svg>
            }
          </button>
        </li>
      }
      @if (canAdd()) {
        <li>
          <button type="button" class="row add" (click)="add.emit()">
            <svg lucidePlus aria-hidden="true"></svg>
            <span class="title">Add address</span>
          </button>
        </li>
      }
    </ul>
  `,
  styles: `
    :host {
      display: block;
    }
    .rows {
      list-style: none;
      margin: 0 calc(var(--spacing-8) * -1);
      padding: 0;
    }
    .row {
      display: flex;
      align-items: center;
      gap: var(--spacing-12);
      width: 100%;
      min-height: var(--spacing-min-touch-target);
      padding: var(--spacing-10) var(--spacing-8);
      border: 0;
      border-radius: var(--radius-item);
      background: none;
      color: var(--ui-text-primary);
      font: inherit;
      text-align: left;
      cursor: pointer;
      transition:
        background-color var(--duration-fast) var(--ease-standard),
        transform var(--duration-instant) var(--ease-standard);
    }
    .row:hover {
      background: var(--ui-raised-hover);
    }
    .row:active {
      transform: scale(var(--scale-press));
    }
    .row:focus-visible {
      outline: var(--focus-width) solid var(--ui-focus);
      outline-offset: calc(var(--focus-width) * -1);
    }
    .row svg {
      flex: none;
      width: var(--icon-size-18);
      height: var(--icon-size-18);
      color: var(--ui-text-secondary);
    }
    .row .current {
      color: var(--ui-accent-text);
    }
    .text {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: var(--spacing-2);
    }
    .title {
      font-size: var(--text-body-small);
      font-weight: var(--font-weight-semibold);
    }
    .sub {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: var(--text-meta);
      color: var(--ui-text-secondary);
    }
    .add .title {
      font-size: var(--text-ui);
    }
  `,
})
export class AddressList {
  readonly addresses = input.required<readonly Address[]>();
  /** Choose one to deliver to, or open one to change it. */
  readonly mode = input<'choose' | 'edit'>('choose');
  /** The one being delivered to, marked when choosing. */
  readonly currentLabel = input<string | null>(null);
  /** There's room for another (the server keeps 10). */
  readonly canAdd = input(true);
  readonly label = input('Saved addresses');

  readonly pick = output<Address>();
  readonly add = output<void>();

  protected kind(label: string): 'home' | 'work' | 'other' {
    const name = label.trim().toLowerCase();
    return name === 'home' ? 'home' : name === 'work' ? 'work' : 'other';
  }
}
