import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { ThemeProvider, useTheme } from './ThemeProvider';

const KEY = 'afk4.test.theme';

function Probe() {
  const { theme, toggle } = useTheme();
  return <button type="button" onClick={toggle}>theme:{theme}</button>;
}

describe('ThemeProvider', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove('dark');
    document.documentElement.removeAttribute('data-theme');
  });

  it('defaults to dark and sets data-theme and the dark class', () => {
    render(<ThemeProvider storageKey={KEY}><Probe /></ThemeProvider>);
    expect(screen.getByText('theme:dark')).toBeInTheDocument();
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('toggle switches the theme, applies it and remembers the choice', () => {
    const onApply = mock((_theme: string) => {});
    render(<ThemeProvider storageKey={KEY} onApply={onApply}><Probe /></ThemeProvider>);
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByText('theme:light')).toBeInTheDocument();
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(localStorage.getItem(KEY)).toBe('light');
    expect(onApply).toHaveBeenLastCalledWith('light');
  });

  it('restores a stored choice and ignores junk', () => {
    localStorage.setItem(KEY, 'light');
    const { unmount } = render(<ThemeProvider storageKey={KEY}><Probe /></ThemeProvider>);
    expect(screen.getByText('theme:light')).toBeInTheDocument();
    unmount();
    localStorage.setItem(KEY, 'purple');
    render(<ThemeProvider storageKey={KEY}><Probe /></ThemeProvider>);
    expect(screen.getByText('theme:dark')).toBeInTheDocument();
  });

  it('without a key it does not persist', () => {
    render(<ThemeProvider><Probe /></ThemeProvider>);
    fireEvent.click(screen.getByRole('button'));
    expect(localStorage.length).toBe(0);
  });
});
