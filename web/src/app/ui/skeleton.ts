import { booleanAttribute, Directive, input } from '@angular/core';

/**
 * A loading placeholder (`.ui-skeleton` in styles/components.css). Its sample text only sets the
 * size, so it is inert: screen readers don't read it out as if it were real.
 * Bare `uiSkeleton` is always a placeholder; `[uiSkeleton]="loading()"` only while loading.
 */
@Directive({
  selector: '[uiSkeleton]',
  host: {
    '[class.ui-skeleton]': 'uiSkeleton()',
    '[attr.inert]': "uiSkeleton() ? '' : null",
  },
})
export class Skeleton {
  readonly uiSkeleton = input(true, { transform: booleanAttribute });
}
