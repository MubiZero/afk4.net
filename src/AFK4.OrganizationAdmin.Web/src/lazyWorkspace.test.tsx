import { describe, expect, it } from 'bun:test';
import { Suspense } from 'react';
import { render, screen } from '@testing-library/react';
import { WorkspaceErrorBoundary } from './WorkspaceErrorBoundary';
import { lazyWorkspace } from './lazyWorkspace';

describe('lazyWorkspace', () => {
  it('shows the section once its chunk arrives', async () => {
    const Section = lazyWorkspace(async () => ({ default: ({ name }: { name: string }) => <p>{name} открыт</p> }));
    render(
      <Suspense fallback={<p>ждём</p>}>
        <Section name="Склад" />
      </Suspense>
    );
    expect(await screen.findByText('Склад открыт')).toBeInTheDocument();
  });

  it('survives a short network failure by retrying the chunk', async () => {
    let attempts = 0;
    const Section = lazyWorkspace(
      async () => {
        attempts += 1;
        if (attempts < 3) throw new Error('chunk offline');
        return { default: () => <p>открылся</p> };
      },
      [1, 1]
    );
    render(
      <Suspense fallback={null}>
        <Section />
      </Suspense>
    );
    expect(await screen.findByText('открылся')).toBeInTheDocument();
    expect(attempts).toBe(3);
  });

  it('gives up with the section error after the last retry', async () => {
    const Section = lazyWorkspace(async () => {
      throw new Error('chunk offline');
    }, [1]);
    const originalError = console.error;
    console.error = () => {};
    try {
      render(
        <WorkspaceErrorBoundary message="не открылся">
          <Suspense fallback={null}>
            <Section />
          </Suspense>
        </WorkspaceErrorBoundary>
      );
      expect(await screen.findByText('не открылся')).toBeInTheDocument();
    } finally {
      console.error = originalError;
    }
  });
});
