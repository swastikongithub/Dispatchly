import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { LngLat } from '../dispatch/route-geometry';
import type { Address } from '../order/order-flow';
import { AddressForm } from './address-form';

const home: Address = {
  label: 'Home',
  address: '14, Sujan Singh Park',
  area: 'Khan Market',
  location: { lat: 28.6009, lng: 77.2276 },
};
const gym: Address = {
  label: 'Gym',
  address: 'B-14, Lajpat Nagar II',
  area: 'Lajpat Nagar',
  location: { lat: 28.5677, lng: 77.2433 },
};

@Component({
  imports: [AddressForm],
  template: `
    <app-address-form
      [pin]="pin()"
      [saved]="saved()"
      [editing]="editing()"
      (moveTo)="moved.push($event)"
      (done)="done.push($event)"
      (removed)="removed.push($event)"
    />
  `,
})
class Host {
  readonly pin = signal<LngLat | null>([77.2167, 28.6315]);
  readonly saved = signal<Address[]>([]);
  readonly editing = signal<Address | null>(null);
  readonly moved: LngLat[] = [];
  readonly done: Address[] = [];
  readonly removed: string[] = [];
}

describe('AddressForm', () => {
  let http: HttpTestingController;

  function render(change: (host: Host) => void = () => {}) {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(Host);
    change(fixture.componentInstance);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const search = el.querySelector<HTMLInputElement>('ui-search-field input')!;
    const typeIn = (input: HTMLInputElement, text: string) => {
      input.value = text;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };
    const street = () => el.querySelector<HTMLInputElement>('#address-street');
    const button = (text: string) =>
      [...el.querySelectorAll('button')].find((b) => b.textContent!.trim() === text)!;
    const message = () => el.querySelector('#address-name-message')!.textContent!.trim();
    return {
      fixture,
      host: fixture.componentInstance,
      el,
      search,
      typeIn,
      street,
      button,
      message,
    };
  }

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    http.verify();
    vi.useRealTimers();
  });

  it('searches near the pin once the typing pauses, and lists the places in place of the form', async () => {
    const { fixture, el, search, typeIn, street } = render();
    search.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    typeIn(search, 'su');
    expect(el.textContent).toContain('Type 3 letters or more.');
    expect(street()).toBeNull();

    typeIn(search, 'suj');
    typeIn(search, 'sujan');
    await vi.advanceTimersByTimeAsync(250);
    // Only the last of what was typed is searched for.
    const request = http.expectOne((r) => r.url === '/api/v1/places');
    expect(request.request.params.get('q')).toBe('sujan');
    expect(request.request.params.get('near')).toBe('28.6315,77.2167');
    request.flush([
      { name: 'Sujan Singh Park', detail: 'Rabindra Nagar, New Delhi', location: home.location },
    ]);
    fixture.detectChanges();

    const options = el.querySelectorAll('[role="option"]');
    expect(options.length).toBe(1);
    expect(options[0]!.getAttribute('aria-selected')).toBe('true');
    expect(search.getAttribute('aria-expanded')).toBe('true');
  });

  it('takes the pin to the place picked, which starts the house and street', async () => {
    const { fixture, host, search, typeIn, street } = render();
    search.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    typeIn(search, 'sujan singh park');
    await vi.advanceTimersByTimeAsync(250);
    http
      .expectOne((r) => r.url === '/api/v1/places')
      .flush([
        { name: 'Sujan Singh Park', detail: 'Rabindra Nagar, New Delhi', location: home.location },
      ]);
    fixture.detectChanges();

    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    fixture.detectChanges();
    expect(host.moved).toEqual([[77.2276, 28.6009]]);
    expect(search.value).toBe('Sujan Singh Park');
    expect(street()!.value).toBe('Sujan Singh Park');
  });

  it('says when nothing matches, and when the search isn’t working', async () => {
    const { fixture, el, search, typeIn } = render();
    search.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    typeIn(search, 'zzzz');
    await vi.advanceTimersByTimeAsync(250);
    http.expectOne((r) => r.url === '/api/v1/places').flush([]);
    fixture.detectChanges();
    expect(el.textContent).toContain('Nothing matches “zzzz”.');

    typeIn(search, 'zzzzz');
    await vi.advanceTimersByTimeAsync(250);
    http
      .expectOne((r) => r.url === '/api/v1/places')
      .flush(null, { status: 503, statusText: 'Service Unavailable' });
    fixture.detectChanges();
    expect(el.textContent).toContain('Search isn’t working right now.');
  });

  it('saves the pin under the name, as the first of Home and Work not used yet', async () => {
    const { fixture, host, street, typeIn, button } = render((h) => h.saved.set([home]));
    expect(button('Work').getAttribute('aria-pressed')).toBe('true');

    typeIn(street()!, '  B-14, Lajpat Nagar II ');
    button('Save address').click();
    const request = http.expectOne('/api/v1/customer/addresses');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      label: 'Work',
      lat: 28.6315,
      lng: 77.2167,
      address: 'B-14, Lajpat Nagar II',
    });
    const saved = { ...gym, label: 'Work', location: { lat: 28.6315, lng: 77.2167 } };
    request.flush(saved);
    await vi.waitFor(() => expect(host.done).toEqual([saved]));
    fixture.detectChanges();
  });

  it('asks for the house and street, and a name for Other', () => {
    const { fixture, el, street, typeIn, button } = render();
    button('Save address').click();
    fixture.detectChanges();
    expect(el.querySelector('#address-street-message')!.textContent!.trim()).toBe(
      'Add the house and street.',
    );

    typeIn(street()!, '14, Sujan Singh Park');
    button('Other').click();
    fixture.detectChanges();
    button('Save address').click();
    fixture.detectChanges();
    expect(el.querySelector('#address-name-message')!.textContent!.trim()).toBe(
      'Name the address, like Gym or Parents.',
    );
  });

  it('warns that a name already used replaces that address', () => {
    const { fixture, el, button, typeIn, message } = render((h) => h.saved.set([home, gym]));
    // Home and Work: Work isn't used, so it starts there.
    button('Home').click();
    fixture.detectChanges();
    expect(message()).toBe('You have a Home address already. Saving replaces it.');

    button('Other').click();
    fixture.detectChanges();
    typeIn(el.querySelector<HTMLInputElement>('#address-name')!, 'gym');
    expect(message()).toBe('You have a gym address already. Saving replaces it.');
  });

  it('opens a saved address as it was saved, and renaming it deletes the old name', async () => {
    const { fixture, host, el, street, typeIn, button, message } = render((h) => {
      h.saved.set([home, gym]);
      h.editing.set(gym);
    });
    expect(street()!.value).toBe('B-14, Lajpat Nagar II');
    expect(el.querySelector<HTMLInputElement>('#address-name')!.value).toBe('Gym');
    // Its own name isn't another address.
    expect(message()).toBe('A name you’ll know it by, like Gym or Parents.');

    typeIn(el.querySelector<HTMLInputElement>('#address-name')!, 'Parents');
    button('Save address').click();
    const save = http.expectOne('/api/v1/customer/addresses');
    expect(save.request.body.label).toBe('Parents');
    save.flush({ ...gym, label: 'Parents' });
    await vi.waitFor(() => http.expectOne('/api/v1/customer/addresses/Gym').flush(null));
    await vi.waitFor(() => expect(host.done.map((a) => a.label)).toEqual(['Parents']));
    fixture.detectChanges();
  });

  it('deletes the address, even if it was already gone', async () => {
    const { fixture, host, button } = render((h) => {
      h.saved.set([home]);
      h.editing.set(home);
    });
    button('Delete address').click();
    const request = http.expectOne('/api/v1/customer/addresses/Home');
    expect(request.request.method).toBe('DELETE');
    request.flush(
      { status: 404, title: 'Not found', code: 'address_not_found' },
      { status: 404, statusText: 'Not Found' },
    );
    await vi.waitFor(() => expect(host.removed).toEqual(['Home']));
    fixture.detectChanges();
  });

  it('says why a save was refused', async () => {
    const { fixture, el, street, typeIn, button } = render();
    typeIn(street()!, '14, Sujan Singh Park');
    button('Save address').click();
    http
      .expectOne('/api/v1/customer/addresses')
      .flush(
        { status: 422, title: 'Outside the delivery area', code: 'outside_delivery_area' },
        { status: 422, statusText: 'Unprocessable Entity' },
      );
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(el.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
        'No restaurant delivers there yet. Check the pin is on the door.',
      );
    });
  });
});
