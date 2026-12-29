// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { DEFAULT_SETTINGS } from '@lumio/protocol';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LumyPcSettings } from '../src/renderer/src/lumy/LumyPcSettings';

const updateSettings = vi.fn(async () => {});
vi.mock('../src/renderer/src/chat/runtime', () => ({
  useRuntime: () => ({ app: { updateSettings } }),
  useChat: <T,>(selector: (s: { settings: typeof DEFAULT_SETTINGS }) => T): T =>
    selector({ settings: DEFAULT_SETTINGS }),
}));
afterEach(cleanup);

it('coupe le contrôle du PC', () => {
  render(<LumyPcSettings />);
  const toggle = screen.getByTestId('lumy-pc-control');
  fireEvent.click(toggle.matches('input,button') ? toggle : toggle.querySelector('input,button')!);
  expect(updateSettings).toHaveBeenCalledWith({ lumyPcControl: false });
});
