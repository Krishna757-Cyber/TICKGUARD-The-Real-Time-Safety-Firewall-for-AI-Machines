import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Hello, State } from '@tickguard/protocol';
import { AppRoutes } from '../src/App.js';
import { ErrorBoundary, ReasonChip } from '../src/components/ui/index.js';
import { useTickguardStore } from '../src/store/useTickguardStore.js';

const LINUX_HELLO: Hello = {
  type: 'hello',
  protocol: 1,
  platform: { sysname: 'Linux', release: '6.18.0', machine: 'x86_64', node: 'sim-node' },
  policy: {
    max_speed_mps: 1.5,
    max_data_age_ms: 150,
    max_sensor_age_ms: 120,
    reaction_s: 0.1,
    brake_decel_mps2: 0.8,
    accel_mps2: 0.6,
    margin_m: 0.3,
    lease_ms: 250,
    recover_ms: 1000,
    sensor_range_m: 8,
    corridor_m: 20,
    near_stop_m: 0.6,
    caution_distance_m: 2.5,
    cap_keepalive_ms: 150,
    mode_caps_mps: [1.5, 1, 0.4, 0],
  },
  modes: ['NORMAL', 'CAUTION', 'RESTRICTED', 'PROTECTIVE_STOP'],
  faults: ['sensor_freeze', 'ai_delay', 'ai_malicious', 'ai_blind', 'ai_freeze', 'ai_crash', 'governor_kill', 'cpu_hog'],
  fault_injection: 1,
};

const SAMPLE_STATE: State = {
  type: 'state',
  t_ms: 12_500,
  robot: { pos_m: 2, speed_mps: 1.2, target_mps: 1.2, cap_mps: 1.5, lease_left_ms: 210, governor_alive: 1 },
  gov: {
    mode: 'NORMAL',
    sensor_age_ms: 10,
    obstacle_m: 8,
    allowed: 25,
    clamped: 0,
    rejected: 0,
    last_decision_us: 1.4,
    max_decision_us: 3.1,
    ticks: 1250,
  },
  ped: { active: 0, pos_m: 0 },
  faults: 2,
  ai_restarts: 0,
  gov_restarts: 0,
  hog_active: 0,
};

describe('Dashboard Shell, StatusBar, and Primitives', () => {
  beforeEach(() => {
    useTickguardStore.getState().resetStore();
  });

  it('shows host simulation banner when sysname !== QNX and greys out values on LINK LOST', () => {
    const store = useTickguardStore.getState();
    store.setWsStatus(true, 0);
    store.ingestMessage({ type: 'bridge', connected: true, target: '127.0.0.1:9000', since_ms: 1000, retry_in_ms: 0 });
    store.ingestMessage(LINUX_HELLO);
    store.ingestMessage(SAMPLE_STATE);
    store.ingestMessage({ type: 'chain', count: 42, head: 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' });

    render(
      <MemoryRouter initialEntries={['/mission']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <AppRoutes disableWsConnect />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('host-sim-banner')).toHaveTextContent('NOT RUNNING ON QNX — HOST SIMULATION');
    expect(screen.getByTestId('link-pill')).toHaveTextContent('LIVE');
    expect(screen.getByTestId('uptime-value')).not.toHaveClass('stale-value');

    // Drop target link -> LINK LOST + stale strikethrough
    act(() => {
      store.ingestMessage({ type: 'bridge', connected: false, target: '127.0.0.1:9000', since_ms: 2000, retry_in_ms: 500 });
    });

    expect(screen.getByTestId('link-pill')).toHaveTextContent('LINK LOST');
    expect(screen.getByTestId('uptime-value')).toHaveClass('stale-value');
    expect(screen.getByTestId('fault-count')).toHaveClass('stale-value');
    expect(screen.getByTestId('chain-status')).toHaveClass('stale-value');

    // Real QNX platform removes the simulation banner
    act(() => {
      store.ingestMessage({
        ...LINUX_HELLO,
        platform: { sysname: 'QNX', release: '8.0.0', machine: 'x86pc', node: 'qnx-vm' },
      });
    });
    expect(screen.queryByTestId('host-sim-banner')).toBeNull();
    expect(screen.getByTestId('platform-badge')).toHaveTextContent('QNX 8.0.0 · x86pc · qnx-vm');
  });

  it('supports keyboard navigation (1-6), shortcuts modal (?), and Space freeze toggle', () => {
    render(
      <MemoryRouter initialEntries={['/mission']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <AppRoutes disableWsConnect />
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Mission Control');

    fireEvent.keyDown(window, { key: '2' });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Temporal Analytics');

    fireEvent.keyDown(window, { key: '6' });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('QNX Proof');

    fireEvent.keyDown(window, { key: '?' });
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.keyDown(window, { key: ' ', code: 'Space' });
    expect(screen.getByTestId('frozen-badge')).toHaveTextContent('FROZEN VIEW');
  });

  it('isolates widget errors inside ErrorBoundary and displays ReasonChip explanation tooltip', () => {
    const Boom = (): never => {
      throw new Error('bad widget');
    };

    render(
      <div>
        <ErrorBoundary name="Faulty">
          <Boom />
        </ErrorBoundary>
        <ReasonChip reason="command_expired" />
      </div>,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Faulty crashed');
    const chip = screen.getByRole('button', { name: /command_expired/i });
    fireEvent.focus(chip);
    expect(screen.getByRole('tooltip')).toHaveTextContent('sensor snapshot behind this command was too old');
  });
});
