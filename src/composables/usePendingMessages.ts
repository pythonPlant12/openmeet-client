import { tryOnScopeDispose } from '@vueuse/core';
import { type Ref, ref } from 'vue';

import type { PendingMessageStatus } from '@/components/dashboard-page/chat/message-status';
import { recordedVoiceMessageDetails, shareDecodedVoiceMessage } from '@/components/dashboard-page/chat/voice-message';
import { plainContent } from '@/lib/message-format';
import type { ConversationMessage } from '@/services/social-api';

/** What the reader sent, kept so a failed send can be tried again. */
export interface MessageDraft {
  conversationId: string;
  content: string;
  formatted: boolean;
  files: File[];
  replyTo: ConversationMessage | null;
}

interface PendingMessage {
  draft: MessageDraft;
  status: PendingMessageStatus;
  /** The newest stored sequence when the message was sent; its stored copy comes after it. */
  after: number;
  /** The stored copy's sequence, once the send response named it. */
  storedSequence?: number;
}

// Pending messages use sequences above any real one, so they stay last when live updates re-sort the thread.
const PENDING_SEQUENCE_BASE = Number.MAX_SAFE_INTEGER - 1_000_000;
let lastPendingSequence = PENDING_SEQUENCE_BASE;

function pendingAttachmentPath(sequence: number, index: number) {
  return `pending-attachment:${sequence}:${index}`;
}

/**
 * The reader's own messages that show in the thread before the server stores them: a clock while they send or
 * upload, and Retry when the send fails. Attachments show from the local files. The stored copy replaces its pending
 * copy whichever way it arrives first, the send response or a live update, and keeps the local files instead of
 * downloading them again.
 */
export function usePendingMessages(options: {
  messages: Ref<ConversationMessage[]>;
  attachmentUrls: Ref<Record<string, string>>;
}) {
  const { messages, attachmentUrls } = options;
  const pending = ref(new Map<number, PendingMessage>());
  // Stored messages that replaced a pending copy, which already played the entrance animation.
  const settledSequences = new Set<number>();
  // The object URLs of the local files, released with the pending messages.
  const localObjectUrls = new Set<string>();

  function isPending(message: ConversationMessage) {
    return pending.value.has(message.sequence);
  }

  function pendingStatus(message: ConversationMessage): PendingMessageStatus | null {
    return pending.value.get(message.sequence)?.status ?? null;
  }

  function wasSettled(sequence: number) {
    return settledSequences.has(sequence);
  }

  /** The pending copy of a draft from `sender`. Add it to the thread to show it. */
  function create(
    draft: MessageDraft,
    sender: { id: string; name: string; nickname?: string | null },
  ): ConversationMessage {
    lastPendingSequence += 1;
    const sequence = lastPendingSequence;
    const after = messages.value.reduce(
      (newest, message) => (isPending(message) ? newest : Math.max(newest, message.sequence)),
      0,
    );
    const localUrls = Object.fromEntries(
      draft.files.map((file, index) => [pendingAttachmentPath(sequence, index), URL.createObjectURL(file)]),
    );
    Object.values(localUrls).forEach((url) => localObjectUrls.add(url));
    attachmentUrls.value = { ...attachmentUrls.value, ...localUrls };
    pending.value = new Map(pending.value).set(sequence, { draft, status: 'sending', after });
    const replyTo = draft.replyTo;
    return {
      sequence,
      conversationId: draft.conversationId,
      senderId: sender.id,
      senderName: sender.name,
      senderNickname: sender.nickname ?? undefined,
      content: draft.content,
      formatted: draft.formatted,
      createdAt: new Date().toISOString(),
      replyTo: replyTo
        ? {
            sequence: replyTo.sequence,
            senderId: replyTo.senderId,
            senderIsGuest: replyTo.senderIsGuest,
            senderName: replyTo.senderName,
            senderNickname: replyTo.senderNickname ?? '',
            content: plainContent(replyTo),
            attachmentFileName: replyTo.attachments?.[0]?.fileName ?? null,
            attachmentCount: replyTo.attachments?.length || null,
          }
        : null,
      reactions: [],
      attachments: draft.files.map((file, index) => ({
        id: pendingAttachmentPath(sequence, index),
        fileName: file.name,
        contentType: file.type,
        byteSize: file.size,
        url: pendingAttachmentPath(sequence, index),
        voice: recordedVoiceMessageDetails(file),
      })),
    };
  }

  function update(sequence: number, change: Partial<PendingMessage>) {
    const entry = pending.value.get(sequence);
    if (entry) pending.value = new Map(pending.value).set(sequence, { ...entry, ...change });
  }

  /** The send stored the message as `stored`; the next settle replaces the pending copy with it. */
  function confirm(sequence: number, stored: ConversationMessage) {
    update(sequence, { storedSequence: stored.sequence });
  }

  function fail(sequence: number) {
    update(sequence, { status: 'failed' });
  }

  /** Marks a failed message as sending again and returns its draft, or null when it is not a failed message. */
  function retry(sequence: number) {
    const entry = pending.value.get(sequence);
    if (entry?.status !== 'failed') return null;
    update(sequence, { status: 'sending' });
    return entry.draft;
  }

  function matchesDraft(stored: ConversationMessage, pendingMessage: ConversationMessage, entry: PendingMessage) {
    const fileNames = (stored.attachments ?? []).map((attachment) => attachment.fileName);
    return (
      stored.senderId === pendingMessage.senderId &&
      stored.sequence > entry.after &&
      stored.content === entry.draft.content &&
      (stored.replyTo?.sequence ?? null) === (entry.draft.replyTo?.sequence ?? null) &&
      fileNames.length === entry.draft.files.length &&
      fileNames.every((name, index) => name === entry.draft.files[index]!.name)
    );
  }

  /** The thread without the pending copies whose stored copies it already holds. */
  function settle(list: ConversationMessage[]) {
    if (!pending.value.size) return list;
    const stored = list.filter((message) => !isPending(message));
    const used = new Set<number>();
    const replaced = new Set<number>();
    list
      .filter((message) => isPending(message))
      .forEach((pendingMessage) => {
        const entry = pending.value.get(pendingMessage.sequence)!;
        const match =
          stored.find((message) => message.sequence === entry.storedSequence) ??
          stored.find((message) => !used.has(message.sequence) && matchesDraft(message, pendingMessage, entry));
        if (!match) return;
        used.add(match.sequence);
        replaced.add(pendingMessage.sequence);
        settledSequences.add(match.sequence);
        // The stored copy keeps the local files and, for a voice message, what was already decoded.
        (pendingMessage.attachments ?? []).forEach((attachment, index) => {
          const storedPath = match.attachments?.[index]?.url;
          const localUrl = attachmentUrls.value[attachment.url];
          if (!storedPath) return;
          if (localUrl && !attachmentUrls.value[storedPath]) {
            attachmentUrls.value = { ...attachmentUrls.value, [storedPath]: localUrl };
          }
          shareDecodedVoiceMessage(attachment.url, storedPath);
        });
      });
    if (!replaced.size) return list;
    const remaining = new Map(pending.value);
    replaced.forEach((sequence) => remaining.delete(sequence));
    pending.value = remaining;
    return list.filter((message) => !replaced.has(message.sequence));
  }

  /**
   * Forgets every pending message, such as when the thread shows another conversation, and releases the URLs of
   * their local files, also where a stored copy took them over: the stored copy downloads its files again.
   */
  function clear() {
    pending.value = new Map();
    settledSequences.clear();
    if (!localObjectUrls.size) return;
    attachmentUrls.value = Object.fromEntries(
      Object.entries(attachmentUrls.value).filter(([, url]) => !localObjectUrls.has(url)),
    );
    localObjectUrls.forEach((url) => URL.revokeObjectURL(url));
    localObjectUrls.clear();
  }

  tryOnScopeDispose(clear);

  return { isPending, pendingStatus, wasSettled, create, confirm, fail, retry, settle, clear };
}
