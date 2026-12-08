import { describe, expect, it } from 'bun:test';
import { renderHook } from '@testing-library/react';
import { useAdoptLoaded } from './useAdoptLoaded';

describe('useAdoptLoaded', () => {
  it('отдаёт каждый новый ответ один раз и молчит, пока ответа нет', () => {
    const adopted: string[] = [];
    const { rerender } = renderHook(({ data }: { data: string | null }) => useAdoptLoaded(data, (next) => adopted.push(next)), {
      initialProps: { data: null as string | null }
    });

    rerender({ data: null });
    rerender({ data: 'первый' });
    rerender({ data: 'первый' });
    rerender({ data: 'второй' });

    expect(adopted).toEqual(['первый', 'второй']);
  });
});
