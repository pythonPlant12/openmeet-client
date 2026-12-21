import type { Friendship, FriendsResponse } from '@/services/social-api';

/**
 * The viewer's friendship with a person, from the live friends list. The list refreshes on every `Friends`
 * event, so it wins over the friendship the profile reported when it loaded. Before the list has loaded
 * (`null`), the profile's value is the best known.
 */
export function liveFriendship(userId: string, lists: FriendsResponse | null, loaded: Friendship): Friendship {
  if (!lists) return loaded;
  if (lists.friends.some((friend) => friend.id === userId)) return 'friends';
  if (lists.incomingRequests.some((request) => request.user.id === userId)) return 'requestReceived';
  if (lists.outgoingRequests.some((request) => request.userId === userId)) return 'requestSent';
  return 'none';
}
