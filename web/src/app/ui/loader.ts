import { Component, input } from '@angular/core';
import { tokens } from '../tokens';

/**
 * The loader (PLAN.md §5.5, for approval): the brand mark, its orange dot riding round the ring
 * while something loads. The mark's look lives in components.css (`.ui-loader`), so the page
 * that shows before the app starts (index.html) draws the same one.
 * - page: 40px, while a page or its first data loads
 * - block: 28px, in place of a list that's loading
 * - inline: 16px, in a button that's busy; the button says what's happening
 */
@Component({
  selector: 'ui-loader',
  template: `
    <svg class="ui-loader" [attr.viewBox]="viewBox" aria-hidden="true">
      <circle
        [attr.cx]="mark.ring.cx"
        [attr.cy]="mark.ring.cy"
        [attr.r]="mark.ring.r"
        [attr.stroke-width]="mark.ring.stroke"
        fill="none"
        stroke="currentColor"
      />
      <circle
        class="ui-loader-dot"
        [attr.cx]="mark.dot.cx"
        [attr.cy]="mark.dot.cy"
        [attr.r]="mark.dot.r"
        [attr.stroke-width]="mark.dot.stroke"
      />
    </svg>
    @if (size() !== 'inline') {
      <span class="sr-only">{{ label() }}</span>
    }
  `,
  host: {
    '[attr.data-size]': 'size()',
    '[attr.role]': "size() === 'inline' ? null : 'status'",
  },
  styles: `
    :host {
      display: grid;
      place-items: center;
      color: var(--ui-text-primary);
    }
    :host([data-size='block']) .ui-loader {
      width: var(--spacing-28);
      height: var(--spacing-28);
    }
    :host([data-size='inline']) {
      display: inline-grid;
      flex: none;
      color: inherit;
    }
    :host([data-size='inline']) .ui-loader {
      width: var(--icon-size-16);
      height: var(--icon-size-16);
    }
  `,
})
export class Loader {
  readonly size = input<'page' | 'block' | 'inline'>('block');
  /** Read out to screen readers: what's loading. */
  readonly label = input('Loading');
  protected readonly mark = tokens.brand.mark;
  protected readonly viewBox = `0 0 ${tokens.brand.mark.viewBox} ${tokens.brand.mark.viewBox}`;
}
