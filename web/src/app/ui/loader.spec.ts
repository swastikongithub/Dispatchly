import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Button } from './button';
import { Loader } from './loader';

@Component({
  imports: [Button, Loader],
  template: `
    <ui-loader class="list" label="Loading orders" />
    <ui-loader class="inline" size="inline" />
    <button uiButton [loading]="saving()">{{ saving() ? 'Saving…' : 'Save' }}</button>
  `,
})
class Host {
  readonly saving = signal(false);
}

describe('Loader', () => {
  function render() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('says what is loading, except in a button, which says it itself', () => {
    const { el } = render();
    const list = el.querySelector('ui-loader.list')!;
    expect(list.getAttribute('role')).toBe('status');
    expect(list.textContent!.trim()).toBe('Loading orders');

    const inline = el.querySelector('ui-loader.inline')!;
    expect(inline.hasAttribute('role')).toBe(false);
    expect(inline.textContent!.trim()).toBe('');
  });

  it('draws the brand mark, its dot the part that moves', () => {
    const { el } = render();
    const circles = el.querySelectorAll('ui-loader.list circle');
    expect(circles.length).toBe(2);
    expect(circles[1]!.classList.contains('ui-loader-dot')).toBe(true);
  });

  it('leads a busy button’s text', () => {
    const { fixture, el } = render();
    const button = el.querySelector('button')!;
    expect(button.querySelector('ui-loader')).toBeNull();

    fixture.componentInstance.saving.set(true);
    fixture.detectChanges();
    expect(button.querySelector('ui-loader')?.getAttribute('data-size')).toBe('inline');
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.textContent!.trim()).toBe('Saving…');
  });
});
