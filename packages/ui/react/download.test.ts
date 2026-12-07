import { afterEach, expect, it, mock, spyOn } from 'bun:test';
import { downloadBlob, downloadTextFile } from './download';

const createObjectURL = mock((_blob: Blob) => 'blob:test');
const revokeObjectURL = mock((_url: string) => undefined);
Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true });
Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true });

afterEach(() => {
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
});

function captureClicks() {
  const clicked: { name: string; attached: boolean }[] = [];
  const spy = spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push({ name: this.download, attached: document.body.contains(this) });
  });
  return { clicked, restore: () => spy.mockRestore() };
}

it('скачивает файл через ссылку в документе и потом убирает её и адрес', () => {
  const { clicked, restore } = captureClicks();
  downloadBlob('a.zip', new Blob(['x']));
  restore();
  expect(clicked).toEqual([{ name: 'a.zip', attached: true }]);
  expect(document.querySelector('a[download]')).toBeNull();
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:test');
});

it('освобождает адрес, даже если клик упал', () => {
  const spy = spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
    throw new Error('boom');
  });
  expect(() => downloadBlob('a.zip', new Blob(['x']))).toThrow('boom');
  spy.mockRestore();
  expect(document.querySelector('a[download]')).toBeNull();
  expect(revokeObjectURL).toHaveBeenCalledTimes(1);
});

async function lastBlobText(): Promise<string> {
  const blob = createObjectURL.mock.calls.at(-1)![0];
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await blob.arrayBuffer());
}

it('csv получает метку порядка байтов для Excel, а чужая метка не удваивается', async () => {
  const { restore } = captureClicks();
  downloadTextFile('a.csv', 'Имя;Сумма', 'text/csv;charset=utf-8');
  expect(await lastBlobText()).toBe('﻿Имя;Сумма');
  downloadTextFile('b.CSV', '﻿Имя');
  expect(await lastBlobText()).toBe('﻿Имя');
  restore();
});

it('не-csv остаётся как есть', async () => {
  const { restore } = captureClicks();
  downloadTextFile('чек.txt', 'Итого');
  expect(await lastBlobText()).toBe('Итого');
  expect(createObjectURL.mock.calls.at(-1)![0].type).toBe('text/plain;charset=utf-8');
  restore();
});
