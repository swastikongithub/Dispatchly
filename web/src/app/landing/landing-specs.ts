import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Button } from '../ui';
import { LINKS } from './landing-links';

/** The stack, as the design lists it. */
const SPECS = [
  ['Backend', 'ASP.NET Core Web API on .NET 10, C#, Entity Framework Core'],
  ['Frontend', 'Angular 22, TypeScript, MapLibre GL vector maps'],
  ['Database', 'PostgreSQL 17 with PostGIS for spatial search'],
  ['Real time', 'SignalR pushes every rider’s position every 2 seconds'],
  ['Live state', 'Redis holds the latest position of every rider'],
  ['Routing', 'OSRM on OpenStreetMap roads for routes and ETAs'],
  ['Quality', 'xUnit tests, GitHub Actions CI, k6 load tests'],
  ['Runs on', 'Docker Compose: API, web app, database, cache and router'],
] as const;

/**
 * Tech specs, then "See it move." (design `landing.png`, the last two sections). Beside the
 * specs' title, a line tying the stack to the live map at the top (§5.5).
 */
@Component({
  selector: 'app-landing-specs',
  imports: [Button, RouterLink],
  styleUrl: './section-head.css',
  template: `
    <section id="specs" class="specs theme-light" aria-labelledby="specs-title">
      <div class="inner">
        <div class="top">
          <h2 id="specs-title" class="title" data-reveal>Tech specs</h2>
          <p class="intro" data-reveal>
            The live map and numbers at the top of this page run on this stack, right now.
          </p>
        </div>
        <dl class="list">
          @for (spec of specs; track spec[0]) {
            <div class="row" data-reveal>
              <dt>{{ spec[0] }}</dt>
              <dd>{{ spec[1] }}</dd>
            </div>
          }
        </dl>
      </div>
    </section>
    <section class="cta" aria-labelledby="cta-title">
      <h2 id="cta-title" class="cta-title" data-reveal>See it move.</h2>
      <p class="cta-lead" data-reveal>
        The city is running right now. Open the dashboard and watch the next order find its rider.
      </p>
      <div class="actions" data-reveal>
        <a uiButton="primary" routerLink="/dispatch">Open live dashboard</a>
        <a uiButton="outline" class="source" [href]="github">View source on GitHub</a>
      </div>
    </section>
  `,
  styles: `
    :host {
      display: block;
    }
    .specs {
      background: var(--color-light-surface-alt);
      color: var(--color-light-text-primary);
      padding: var(--spacing-section-padding-y) var(--spacing-page-gutter);
    }
    .inner {
      max-width: var(--spacing-content-max-width);
      margin: 0 auto;
    }
    .title,
    .cta-title {
      margin: 0;
      font-family: var(--font-display);
      font-size: var(--text-section-title);
      line-height: var(--text-section-title--line-height);
      letter-spacing: var(--text-section-title--letter-spacing);
      font-weight: var(--text-section-title--font-weight);
    }
    .list {
      margin: var(--spacing-48) 0 0;
    }
    .row {
      display: flex;
      flex-wrap: wrap;
      gap: var(--spacing-6) var(--spacing-24);
      padding: var(--spacing-22) 0;
      border-top: var(--border-width-hairline) solid var(--color-light-divider);
      font-size: var(--text-spec);
    }
    .row:last-child {
      border-bottom: var(--border-width-hairline) solid var(--color-light-divider);
    }
    dt {
      flex: 0 0 var(--spacing-landing-spec-label-width);
      font-weight: var(--font-weight-semibold);
    }
    dd {
      flex: 1 1 var(--spacing-landing-spec-value-flex-basis);
      margin: 0;
      line-height: var(--text-spec--line-height);
      color: var(--color-light-text-body);
    }
    .cta {
      padding: var(--spacing-140) var(--spacing-page-gutter);
      text-align: center;
    }
    .cta-title {
      font-size: var(--text-cta-display);
      line-height: var(--text-cta-display--line-height);
      letter-spacing: var(--text-cta-display--letter-spacing);
      font-weight: var(--text-cta-display--font-weight);
    }
    .cta-lead {
      max-width: var(--spacing-landing-cta-lead-max-width);
      margin: var(--spacing-20) auto 0;
      font-size: var(--text-cta-lead);
      line-height: var(--text-cta-lead--line-height);
      color: var(--color-dark-text-secondary-alt);
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: var(--spacing-12);
      margin-top: var(--spacing-32);
    }
    /* The design's text-only outline pill: 22 px either side. */
    .actions .source {
      padding-inline: var(--spacing-22);
    }
  `,
})
export class LandingSpecs {
  protected readonly specs = SPECS;
  protected readonly github = LINKS.github;
}
