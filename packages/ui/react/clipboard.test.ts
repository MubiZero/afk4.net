import { afterEach, expect, it, mock } from 'bun:test';
import { copyText } from './clipboard';

const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
function setClipboard(value: unknown) {
  Object.defineProperty(navigator, 'clipboard', { value, configurable: true });
}

afterEach(() => {
  if (original) Object.defineProperty(navigator, 'clipboard', original);
  else delete (navigator as { clipboard?: unknown }).clipboard;
});

it('true, когда браузер принял текст', async () => {
  const writeText = mock(async (_text: string) => undefined);
  setClipboard({ writeText });
  expect(await copyText('418207')).toBe(true);
  expect(writeText).toHaveBeenCalledWith('418207');
});

it('false, когда буфер отказал', async () => {
  setClipboard({ writeText: async () => { throw new Error('denied'); } });
  expect(await copyText('x')).toBe(false);
});

it('false, когда буфера обмена нет вовсе', async () => {
  setClipboard(undefined);
  expect(await copyText('x')).toBe(false);
});
