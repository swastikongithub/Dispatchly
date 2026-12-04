import { entered } from './motion';

const withAnimations = (...finished: Promise<unknown>[]) =>
  ({ getAnimations: () => finished.map((p) => ({ finished: p })) }) as unknown as HTMLElement;

describe('entered', () => {
  it('is over at once for an element with no entrance', async () => {
    await expect(entered(withAnimations())).resolves.toBeUndefined();
  });

  it('is over at once for an entrance that ended before it was asked', async () => {
    await expect(entered(withAnimations(Promise.resolve()))).resolves.toBeUndefined();
  });

  it('waits for every animation, and counts one cut short as over', async () => {
    let finish!: () => void;
    const running = new Promise<void>((resolve) => (finish = resolve));
    const cut = Promise.reject(new DOMException('cancelled', 'AbortError'));
    let done = false;
    void entered(withAnimations(running, cut)).then(() => (done = true));

    await Promise.resolve();
    expect(done).toBe(false);
    finish();
    await vi.waitFor(() => expect(done).toBe(true));
  });
});
