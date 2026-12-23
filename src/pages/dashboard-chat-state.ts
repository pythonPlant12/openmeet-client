import type { Conversation, MessageReaction } from '@/services/social-api';

/** How many conversations one user can pin. The server enforces the same limit. */
export const MAX_PINNED_CONVERSATIONS = 5;

export interface ConversationActivity {
  lastActivityAt: number;
  unreadCount: number;
}

function updatedAt(conversation: Conversation) {
  const timestamp = Date.parse(conversation.updatedAt);
  return Number.isNaN(timestamp) ? 0 : timestamp;
}

// Unpinned conversations get 0, so every pin sorts above them.
function pinnedAt(conversation: Conversation) {
  const timestamp = conversation.pinnedAt ? Date.parse(conversation.pinnedAt) : 0;
  return Number.isNaN(timestamp) ? 0 : timestamp;
}

/**
 * Orders the conversations list: pinned conversations first, newest pin first, then the most recently active. Every
 * chat view and segment keeps this order.
 */
export function sortConversationsByActivity(
  conversations: Conversation[],
  activity: Record<string, ConversationActivity>,
) {
  return conversations
    .map((conversation, index) => ({
      conversation,
      index,
      pinnedAt: pinnedAt(conversation),
      activityAt: activity[conversation.id]?.lastActivityAt ?? updatedAt(conversation),
    }))
    .sort(
      (left, right) => right.pinnedAt - left.pinnedAt || right.activityAt - left.activityAt || left.index - right.index,
    )
    .map(({ conversation }) => conversation);
}

export function upsertConversationByActivity(
  conversations: Conversation[],
  conversation: Conversation,
  activity: Record<string, ConversationActivity>,
) {
  return sortConversationsByActivity(
    [conversation, ...conversations.filter((item) => item.id !== conversation.id)],
    activity,
  );
}

/** Applies the viewer's own toggle to a reaction summary before the server confirms it. */
export function toggledReactions(reactions: MessageReaction[], emoji: string): MessageReaction[] {
  const existing = reactions.find((reaction) => reaction.emoji === emoji);
  if (!existing) return [...reactions, { emoji, count: 1, reactedByMe: true }];
  if (!existing.reactedByMe) {
    return reactions.map((reaction) =>
      reaction === existing ? { ...reaction, count: reaction.count + 1, reactedByMe: true } : reaction,
    );
  }
  if (existing.count <= 1) return reactions.filter((reaction) => reaction !== existing);
  return reactions.map((reaction) =>
    reaction === existing ? { ...reaction, count: reaction.count - 1, reactedByMe: false } : reaction,
  );
}
