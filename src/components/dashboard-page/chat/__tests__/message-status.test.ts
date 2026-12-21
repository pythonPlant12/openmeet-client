import { describe, expect, it } from 'vitest';

import { messageStatus } from '../message-status';

const receipts = { deliveredThroughSequence: 20, readThroughSequence: 12 };

describe('messageStatus', () => {
  it('shows no status on other people’s messages', () => {
    expect(messageStatus({ sequence: 5, local: false, pending: null, receipts })).toBeNull();
  });

  it('follows the other participants’ received and read sequences for a stored message', () => {
    expect(messageStatus({ sequence: 12, local: true, pending: null, receipts })).toBe('read');
    expect(messageStatus({ sequence: 13, local: true, pending: null, receipts })).toBe('delivered');
    expect(messageStatus({ sequence: 20, local: true, pending: null, receipts })).toBe('delivered');
    expect(messageStatus({ sequence: 21, local: true, pending: null, receipts })).toBe('sent');
  });

  it('counts a stored message as sent until the receipts are known', () => {
    expect(messageStatus({ sequence: 3, local: true, pending: null, receipts: null })).toBe('sent');
  });

  it('keeps sending and failed while the message has no stored copy', () => {
    expect(messageStatus({ sequence: 1, local: true, pending: 'sending', receipts })).toBe('sending');
    expect(messageStatus({ sequence: 1, local: true, pending: 'failed', receipts })).toBe('failed');
  });
});
