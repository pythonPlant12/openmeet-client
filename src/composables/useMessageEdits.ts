import { type Ref, ref } from 'vue';

import { toast } from '@/components/ui/toast';
import { composeMessage } from '@/lib/code-highlight';
import { plainContent } from '@/lib/message-format';
import { type ConversationMessage, type ConversationMessagesResponse, socialApi } from '@/services/social-api';

// Each refresh is one request, so a long history of edits updates a few messages at a time.
const MAX_REFRESHED_MESSAGES = 10;

/**
 * Edited messages of the open conversation: saving the reader's own edits, and the messages of others that were
 * edited after the reader had read them, which stay unread until they are on screen.
 */
export function useMessageEdits(options: {
  messages: Ref<ConversationMessage[]>;
  conversationId: () => string | null | undefined;
  accessToken: () => string | null | undefined;
}) {
  const { messages, conversationId, accessToken } = options;
  /** Edited messages the reader has not seen yet, oldest first. */
  const unreadEdits = ref<number[]>([]);
  // Seen here but not yet confirmed by the server, so an older response does not bring them back.
  const seen = new Set<number>();

  /** Shows the new copy, also in the quotes of the replies to it. */
  function replace(updated: ConversationMessage) {
    messages.value = messages.value.map((message) => {
      if (message.sequence === updated.sequence) return updated;
      if (message.replyTo?.sequence !== updated.sequence) return message;
      return { ...message, replyTo: { ...message.replyTo, content: plainContent(updated) } };
    });
  }

  /** Saves the editor's text as the message. Returns false, and says so, when it could not be saved. */
  async function edit(message: ConversationMessage, source: string) {
    const token = accessToken();
    if (!token) return false;
    try {
      const updated = await socialApi.editConversationMessage(
        token,
        message.conversationId,
        message.sequence,
        composeMessage(source),
      );
      if (conversationId() === message.conversationId) replace(updated);
      return true;
    } catch (error) {
      console.error('[MessageEdits] Failed to edit message:', error);
      toast({ title: 'Could not save the change. Try again.', variant: 'destructive' });
      return false;
    }
  }

  /**
   * Takes over the unread edits of the newest page. Loaded messages further back are not in that page, so the ones
   * whose text or status may have changed load again.
   */
  function applyLatest(response: ConversationMessagesResponse) {
    unreadEdits.value = (response.unreadEditSequences ?? []).filter((sequence) => !seen.has(sequence));
    const latest = new Set(response.messages.map((message) => message.sequence));
    const stale = messages.value
      .filter(
        (message) =>
          !latest.has(message.sequence) &&
          (unreadEdits.value.includes(message.sequence) ||
            // An own message someone had not read again: they may have by now.
            (message.editedAt && message.receipts && message.receipts.readThroughSequence < message.sequence)),
      )
      .slice(-MAX_REFRESHED_MESSAGES);
    stale.forEach((message) => void refresh(message));
  }

  async function refresh({ conversationId: id, sequence }: ConversationMessage) {
    const token = accessToken();
    if (!token) return;
    try {
      const response = await socialApi.listConversationMessages(token, id, sequence + 1, 1);
      const updated = response.messages.find((message) => message.sequence === sequence);
      if (updated && conversationId() === id) replace(updated);
    } catch (error) {
      console.error('[MessageEdits] Failed to refresh an edited message:', error);
    }
  }

  /** The edited message is on screen. */
  async function markSeen(sequence: number) {
    const id = conversationId();
    const token = accessToken();
    if (!id || !token || seen.has(sequence)) return;
    seen.add(sequence);
    unreadEdits.value = unreadEdits.value.filter((unread) => unread !== sequence);
    try {
      await socialApi.markMessageEditRead(token, id, sequence);
    } catch (error) {
      console.error('[MessageEdits] Failed to mark an edited message read:', error);
    } finally {
      // It can be edited again, and after a failure the next update offers it again.
      seen.delete(sequence);
    }
  }

  function reset() {
    unreadEdits.value = [];
    seen.clear();
  }

  return { unreadEdits, edit, applyLatest, markSeen, reset };
}
