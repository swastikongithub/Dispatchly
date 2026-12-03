import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Button, Wordmark } from '../ui';

/**
 * Where an address that leads nowhere lands (PLAN.md §5.5): the landing's canvas and type, one
 * line and a way home. The address stays as it was typed.
 */
@Component({
  selector: 'app-not-found-page',
  imports: [Button, RouterLink, Wordmark],
  template: `
    <header class="header">
      <a class="brand" routerLink="/" aria-label="Dispatchly home">
        <ui-wordmark size="landing-header" />
      </a>
    </header>
    <main class="body">
      <h1 class="title rise">This page took a wrong turn.</h1>
      <a uiButton="primary" class="rise" style="--i: 1" routerLink="/">Go home</a>
    </main>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      min-height: 100dvh;
      background: var(--color-dark-landing-canvas);
      color: var(--color-dark-text-primary-landing);
      /* The landing's own canvas and text, for the button and the wordmark on it. */
      --ui-canvas: var(--color-dark-landing-canvas);
      --ui-text-primary: var(--color-dark-text-primary-landing);
    }
    /* The landing's column: 1200 px of content inside 24 px gutters. */
    .header,
    .body {
      padding-inline: max(
        var(--spacing-page-gutter),
        calc((100% - var(--spacing-content-max-width)) / 2)
      );
    }
    .header {
      display: flex;
      padding-block: var(--spacing-18);
    }
    .brand {
      display: flex;
      color: inherit;
      text-decoration: none;
      /* Moves to its place on the next page (base.css). */
      view-transition-name: wordmark;
    }
    .body {
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: var(--spacing-36);
      padding-block: var(--spacing-72);
      text-align: center;
    }
    .title {
      margin: 0;
      font-family: var(--font-display);
      font-size: var(--text-hero-display);
      line-height: var(--text-hero-display--line-height);
      letter-spacing: var(--text-hero-display--letter-spacing);
      font-weight: var(--text-hero-display--font-weight);
      text-wrap: balance;
    }
    /* As the landing's headline: each part rises and fades in, 60 ms after the one before. */
    .rise {
      animation: rise var(--duration-headline-reveal) var(--ease-enter) both;
      animation-delay: calc(var(--duration-headline-stagger) * var(--i, 0));
    }
    @keyframes rise {
      from {
        opacity: 0;
        transform: translateY(var(--spacing-24));
      }
    }
  `,
})
export class NotFoundPage {}
