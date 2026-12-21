import type { MessageReceipts } from '@/services/social-api';

/**
 * How far one of the reader's own messages has got: sending (no stored copy yet), sent (stored), delivered (on
 * every recipient's device), read (by every recipient), or failed (the send did not reach the server).
 */
export type MessageStatus = 'sending' | 'sent' | 'delivered' | 'read' | 'failed';

/** A message that is still on its way to the server, or that failed to get there. */
export type PendingMessageStatus = 'sending' | 'failed';

/**
 * The status shown on a message: none on other people's messages, the client-only state while the message has no
 * stored copy, and otherwise the recipients' receipts. Before the receipts are known a stored message is sent.
 */
export function messageStatus(message: {
  sequence: number;
  local: boolean;
  pending: PendingMessageStatus | null;
  receipts: MessageReceipts | null;
}): MessageStatus | null {
  if (!message.local) return null;
  if (message.pending) return message.pending;
  if (!message.receipts) return 'sent';
  if (message.sequence <= message.receipts.readThroughSequence) return 'read';
  if (message.sequence <= message.receipts.deliveredThroughSequence) return 'delivered';
  return 'sent';
}
