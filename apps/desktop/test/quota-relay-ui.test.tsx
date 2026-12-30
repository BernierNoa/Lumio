// @vitest-environment jsdom
import { DEFAULT_SETTINGS, type Provider, type ProviderStatus } from '@lumio/protocol';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  QuotaRelayEditor,
  RelayActions,
  relayTargets,
} from '../src/renderer/src/app/QuotaRelay';

afterEach(cleanup);
const status = (provider: Provider, state: ProviderStatus['state']) =>
  ({ provider, state, models: [] }) as unknown as ProviderStatus;

describe('relais entre abonnements (interface)', () => {
  it('ne propose que les autres fournisseurs activés et connectés', () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      enabledProviders: { ...DEFAULT_SETTINGS.enabledProviders, agy: false },
    };
    const providers = [
      status('claude', 'ok'),
      status('codex', 'ok'),
      status('agy', 'ok'),
      status('opencode', 'not_logged_in'),
    ];
    expect(relayTargets('claude', settings, providers)).toEqual(['codex']);
  });

  it('lance un seul relais à la fois', () => {
    const onRelay = vi.fn(() => new Promise(() => undefined));
    render(<RelayActions targets={['codex', 'agy']} onRelay={onRelay} />);
    fireEvent.click(screen.getByTestId('quota-relay-codex'));
    fireEvent.click(screen.getByTestId('quota-relay-agy'));
    expect(onRelay.mock.calls).toEqual([['codex']]);
  });

  it('ajoute à la suite et retire de la chaîne', () => {
    const onChange = vi.fn();
    render(
      <QuotaRelayEditor value={['agy']} candidates={['claude', 'codex', 'agy']} onChange={onChange} />,
    );
    fireEvent.click(screen.getByTestId('relay-provider-codex'));
    fireEvent.click(screen.getByTestId('relay-provider-agy'));
    expect(onChange.mock.calls).toEqual([[['agy', 'codex']], [[]]]);
  });
});
