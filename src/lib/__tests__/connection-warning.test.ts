import { describe, expect, it } from 'vitest';

import { selectConnectionWarning } from '@/lib/connection-warning';

const inCall = {
  state: 'inCall',
  isReconnecting: false,
  connectionQuality: 'good' as const,
  connectionQualityReason: null,
  packetLossRatio: 0,
};

describe('selectConnectionWarning', () => {
  it('shows nothing while the call is fine', () => {
    expect(selectConnectionWarning(inCall)).toBeNull();
  });

  it('warns about a poor connection with its reason and packet loss', () => {
    expect(
      selectConnectionWarning({
        ...inCall,
        connectionQuality: 'poor',
        connectionQualityReason: 'Packet loss is 12%',
        packetLossRatio: 0.123,
      }),
    ).toEqual({ kind: 'poor', reason: 'Packet loss is 12%', packetLossPercent: 12 });
  });

  it('shows one banner at a time: joining, then reconnecting, then poor quality', () => {
    const poor = { ...inCall, connectionQuality: 'poor' as const, connectionQualityReason: 'High latency: 900ms' };
    expect(selectConnectionWarning({ ...poor, state: 'joiningRoom', isReconnecting: true })).toEqual({
      kind: 'joining',
    });
    expect(selectConnectionWarning({ ...poor, isReconnecting: true })).toEqual({ kind: 'reconnecting' });
    expect(selectConnectionWarning(poor)?.kind).toBe('poor');
  });

  it('warns only during the call', () => {
    expect(selectConnectionWarning({ ...inCall, state: 'endingCall', connectionQuality: 'poor' })).toBeNull();
    expect(selectConnectionWarning({ ...inCall, state: 'mediaReady', isReconnecting: true })).toBeNull();
  });
});
