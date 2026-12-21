import { describe, expect, it } from 'vitest';

import { liveFriendship } from '@/lib/friendship';

const sam = { id: 'sam', name: 'Sam Lee', email: '', isOnline: false };
const empty = { friends: [], incomingRequests: [], outgoingRequests: [] };

describe('liveFriendship', () => {
  it('follows the live friends list once it has loaded', () => {
    expect(liveFriendship('sam', { ...empty, friends: [{ ...sam, friendshipId: 'f-1' }] }, 'none')).toBe('friends');
    expect(
      liveFriendship('sam', { ...empty, incomingRequests: [{ id: 'r-1', user: sam, createdAt: '' }] }, 'none'),
    ).toBe('requestReceived');
    expect(
      liveFriendship('sam', { ...empty, outgoingRequests: [{ id: 'r-2', userId: 'sam', createdAt: '' }] }, 'none'),
    ).toBe('requestSent');
  });

  it('treats someone missing from every list as a stranger, even when the loaded profile said otherwise', () => {
    // They cancelled their request, or declined mine, after the profile loaded.
    expect(liveFriendship('sam', empty, 'requestReceived')).toBe('none');
    expect(liveFriendship('sam', empty, 'requestSent')).toBe('none');
  });

  it('uses the profile until the friends list has loaded', () => {
    expect(liveFriendship('sam', null, 'requestSent')).toBe('requestSent');
  });
});
