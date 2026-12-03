import { Component, DestroyRef, ElementRef, inject, signal } from '@angular/core';
import {
  NavigationCancel,
  NavigationCancellationCode,
  NavigationEnd,
  NavigationError,
  NavigationSkipped,
  NavigationStart,
  Router,
  RouterOutlet,
} from '@angular/router';
import { tokens } from './tokens';
import { Loader } from './ui/loader';

/** A page that's ready sooner than this never shows the loader, so it doesn't flash. */
const SHOW_AFTER = parseFloat(tokens.motion.duration.fast);

/**
 * The pages, and the loader over them while one loads (PLAN.md §5.5, for approval). The first page
 * takes over from the loader the app starts with (index.html); after that the loader shows on the
 * page being left, in its colours, once a page takes longer than a moment.
 */
@Component({
  imports: [Loader, RouterOutlet],
  selector: 'app-root',
  styleUrl: './app.css',
  templateUrl: './app.html',
})
export class App {
  protected readonly loading = signal(true);
  /** The first page has shown: from then on the loader fades in. */
  protected readonly started = signal(false);
  protected readonly theme = signal('theme-dark');

  constructor() {
    const host: HTMLElement = inject(ElementRef).nativeElement;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      clearTimeout(timer);
      this.loading.set(false);
      this.started.set(true);
    };
    const subscription = inject(Router).events.subscribe((event) => {
      if (event instanceof NavigationStart) {
        if (!this.started()) return;
        clearTimeout(timer);
        const page = host.querySelector(':scope > router-outlet + *');
        this.theme.set(page?.classList.contains('theme-light') ? 'theme-light' : 'theme-dark');
        timer = setTimeout(() => this.loading.set(true), SHOW_AFTER);
      } else if (
        event instanceof NavigationEnd ||
        event instanceof NavigationError ||
        event instanceof NavigationSkipped ||
        // A redirect goes straight on to the next page.
        (event instanceof NavigationCancel && event.code !== NavigationCancellationCode.Redirect)
      ) {
        done();
      }
    });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(timer);
      subscription.unsubscribe();
    });
  }
}
