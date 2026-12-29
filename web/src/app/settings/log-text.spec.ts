import { actionText } from './log-text';

const entry = { id: '1', at: '2026-12-28T10:00:00.000Z', subject: '', times: 1 };

describe('actionText', () => {
  it('names the agent or the owner', () => {
    expect(actionText({ ...entry, agent: 'Claude', action: 'print-started' })).toBe(
      'Claude started a print',
    );
    expect(actionText({ ...entry, agent: null, action: 'signed-in' })).toBe('You signed in');
  });

  it('does not blame the agent whose request found a lost device', () => {
    expect(actionText({ ...entry, agent: 'Claude', action: 'device-lost' })).toBe(
      'Notifications stopped on a device',
    );
  });

  it('does not say that the owner failed to sign in', () => {
    const failed = { ...entry, agent: null, action: 'sign-in-failed' };
    expect(actionText(failed)).toBe('A failed sign-in');
    expect(actionText({ ...failed, times: 7 })).toBe('7 failed sign-ins');
  });
});
