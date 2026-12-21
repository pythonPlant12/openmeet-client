import type { ConnectionQuality } from '@/xstate/machines/webrtc/types';

/** A poor connection's reason, in the person's language, and the share of packets lost. */
export interface PoorConnection {
  reason: string | null;
  packetLossPercent: number;
}

/** The connection banner the call shows. Every call screen state shows the same one, in its own form. */
export type ConnectionWarning = { kind: 'joining' } | { kind: 'reconnecting' } | ({ kind: 'poor' } & PoorConnection);

export interface ConnectionWarningInput {
  /** The WebRTC machine's state name, such as `joiningRoom` or `inCall`. */
  state: string;
  isReconnecting: boolean;
  connectionQuality: ConnectionQuality;
  connectionQualityReason: string | null;
  packetLossRatio: number | null | undefined;
}

/** One banner at a time: joining, then reconnecting, then a poor-quality warning. */
export function selectConnectionWarning(input: ConnectionWarningInput): ConnectionWarning | null {
  if (input.state === 'joiningRoom') return { kind: 'joining' };
  if (input.state !== 'inCall') return null;
  if (input.isReconnecting) return { kind: 'reconnecting' };
  if (input.connectionQuality !== 'poor') return null;
  return {
    kind: 'poor',
    reason: input.connectionQualityReason,
    packetLossPercent: Math.round((input.packetLossRatio || 0) * 100),
  };
}
