import { describe, expect, it } from 'vitest';

import {
  type ConversationActivity,
  sortConversationsByActivity,
  toggledReactions,
  upsertConversationByActivity,
} from '@/pages/dashboard-chat-state';
import type { Conversation } from '@/services/social-api';

const first: Conversation = {
  id: 'first',
  kind: 'direct',
  title: null,
  accessPolicy: null,
  groupCode: null,
  avatarUrl: null,
  role: null,
  otherUserId: 'friend-1',
  messageCount: 0,
  unreadCount: 0,
  markedUnread: false,
  pinnedAt: null,
  liveCall: null,
  createdAt: '2026-08-01T12:00:00Z',
  updatedAt: '2026-08-01T12:00:00Z',
};

const second: Conversation = {
  ...first,
  id: 'second',
  otherUserId: 'friend-2',
  updatedAt: '2026-08-02T12:00:00Z',
};

describe('dashboard chat state', () => {
  it('moves sent and delivered conversations to most-recent position', () => {
    const activity: Record<string, ConversationActivity> = {
      first: { lastActivityAt: Date.parse('2026-08-03T12:00:00Z'), unreadCount: 0 },
    };

    expect(sortConversationsByActivity([second, first], activity).map(({ id }) => id)).toEqual(['first', 'second']);
  });

  it('keeps pinned conversations first, newest pin first, above newer activity', () => {
    const third: Conversation = { ...first, id: 'third', updatedAt: '2026-08-05T12:00:00Z' };
    const olderPin: Conversation = { ...first, pinnedAt: '2026-08-01T13:00:00Z' };
    const newerPin: Conversation = { ...second, pinnedAt: '2026-08-01T14:00:00Z' };
    const activity: Record<string, ConversationActivity> = {
      third: { lastActivityAt: Date.parse('2026-08-06T12:00:00Z'), unreadCount: 1 },
    };

    expect(sortConversationsByActivity([third, olderPin, newerPin], activity).map(({ id }) => id)).toEqual([
      'second',
      'first',
      'third',
    ]);
  });

  it('adds a draft conversation only once its first message is delivered', () => {
    const activity: Record<string, ConversationActivity> = {
      first: { lastActivityAt: Date.parse('2026-08-04T12:00:00Z'), unreadCount: 0 },
    };

    expect(upsertConversationByActivity([second], first, activity).map(({ id }) => id)).toEqual(['first', 'second']);
  });
});

describe('toggledReactions', () => {
  it('adds, joins, leaves, and removes reactions for the viewer', () => {
    const added = toggledReactions([], '👍');
    expect(added).toEqual([{ emoji: '👍', count: 1, reactedByMe: true }]);

    const joined = toggledReactions([{ emoji: '❤️', count: 2, reactedByMe: false }], '❤️');
    expect(joined).toEqual([{ emoji: '❤️', count: 3, reactedByMe: true }]);

    expect(toggledReactions(joined, '❤️')).toEqual([{ emoji: '❤️', count: 2, reactedByMe: false }]);
    expect(toggledReactions(added, '👍')).toEqual([]);
  });
});
