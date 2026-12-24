import { useEventListener } from '@vueuse/core';
import { type Ref, computed, nextTick, ref, watch } from 'vue';

import { withoutGiphyLine } from '@/components/dashboard-page/chat/chat-composer';
import { messageStatus as statusOfMessage } from '@/components/dashboard-page/chat/message-status';
import { isVoiceMessageFileName, recordedVoiceMessageDetails } from '@/components/dashboard-page/chat/voice-message';
import { toast } from '@/components/ui/toast';
import { useAttachmentCache } from '@/composables/useAttachmentCache';
import { useMessageEdits } from '@/composables/useMessageEdits';
import { type MessageDraft, usePendingMessages } from '@/composables/usePendingMessages';
import { composeMessage } from '@/lib/code-highlight';
import { type MessageBody, isBlankMessage } from '@/lib/message-format';
import { toggledReactions } from '@/pages/dashboard-chat-state';
import { playHaptic } from '@/services/haptics';
import {
  type Conversation,
  type ConversationMessage,
  type GifSearchResult,
  type MessageReaction,
  type MessageReceipts,
  isGuestChatCredential,
  socialApi,
} from '@/services/social-api';

const MESSAGE_PAGE_SIZE = 50;
const MAX_AUTO_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_MESSAGE_ATTACHMENTS = 10;
const MAX_MESSAGE_ATTACHMENT_TOTAL_BYTES = 25 * 1024 * 1024;

/** The scroll controls of the chat thread that shows the conversation. */
export interface ConversationChatScroller {
  scrollToBottom: (behavior?: ScrollBehavior) => void;
  isNearBottom: () => boolean;
  getScrollState: () => { height: number; top: number } | null;
  restoreScroll: (state: { height: number; top: number } | null) => void;
  scrollToMessage: (sequence: number) => boolean;
}

export interface ConversationChatOptions {
  conversationId: Ref<string | null | undefined>;
  accessToken: Ref<string | null | undefined>;
  /** The reader's own ID, which decides which messages are theirs. */
  localUserId: Ref<string | null | undefined>;
  /**
   * Whether the reader sees the chat. Loading the latest messages marks the conversation read, so they load only
   * while it is visible; while hidden, the conversation's unread count is followed instead.
   */
  visible: Ref<boolean>;
  scroller: Ref<ConversationChatScroller | null | undefined>;
}

/**
 * One conversation's chat outside the dashboard, such as the chat panel of a call: its messages, composer, GIF
 * search, reactions, and unread count, kept up to date by the `conversations` live update.
 */
export function useConversationChat(options: ConversationChatOptions) {
  const { conversationId, accessToken, localUserId, visible, scroller } = options;

  const conversation = ref<Conversation | null>(null);
  const messages = ref<ConversationMessage[]>([]);
  const content = ref('');
  const replyTo = ref<ConversationMessage | null>(null);
  const attachments = ref<File[]>([]);
  const isLoading = ref(false);
  const isLoadingOlder = ref(false);
  const isSending = ref(false);
  const unreadStartSequence = ref<number | null>(null);
  const serverUnreadCount = ref(0);
  const nextBefore = ref<number | null>(null);
  const animatedSequences = ref(new Set<number>());
  // How far the other participants have received and read the conversation, from its latest messages.
  const receipts = ref<MessageReceipts | null>(null);
  // Every conversation change or reset bumps it, so late responses for the previous state are dropped.
  let revision = 0;
  let messageRequest = 0;
  let conversationRequest = 0;
  // Every read of the latest messages bumps it, so an unread count fetched before that read is dropped.
  let readRevision = 0;
  const reactionRequestByMessage = new Map<number, number>();

  // A guest's ID is their participant ID, new for every join, so their attachments stay in memory only.
  const cacheScope = () => (isGuestChatCredential(accessToken.value ?? '') ? null : localUserId.value);
  const attachmentCache = useAttachmentCache(cacheScope, (path) =>
    socialApi.loadConversationAttachment(accessToken.value ?? '', path),
  );
  // Every message shows in the thread as soon as it is sent, with a clock while it sends or uploads.
  const pending = usePendingMessages({ messages, attachmentUrls: attachmentCache.urls });
  const edits = useMessageEdits({
    messages,
    conversationId: () => conversationId.value,
    accessToken: () => accessToken.value,
  });
  const gifResults = ref<GifSearchResult[]>([]);
  const isSearchingGifs = ref(false);
  const gifSearchError = ref('');
  const gifPreviewCache = useAttachmentCache(cacheScope, (path) =>
    socialApi.loadConversationAttachment(accessToken.value ?? '', path),
  );
  const gifPreviewUrls = computed(() =>
    Object.fromEntries(
      gifResults.value.flatMap((gif) => {
        const url = gifPreviewCache.urls.value[socialApi.gifImagePath(gif.id, 'preview')];
        return url ? [[gif.id, url]] : [];
      }),
    ),
  );
  let gifSearchRequest = 0;

  /** Unread messages while the chat is hidden; none while the reader sees it. */
  const unreadCount = computed(() => (visible.value ? 0 : serverUnreadCount.value));
  const isGroup = computed(() => conversation.value?.kind === 'group');
  const isMeetingChat = computed(() => conversation.value?.kind === 'meeting');

  function isLocal(message: ConversationMessage) {
    return message.senderId === localUserId.value;
  }

  /**
   * The status of the reader's own messages; other people's messages have none. A meeting chat message carries the
   * receipts of the people it went to.
   */
  function messageStatus(message: ConversationMessage) {
    return statusOfMessage({
      sequence: message.sequence,
      local: isLocal(message),
      pending: pending.pendingStatus(message),
      receipts: message.receipts ?? receipts.value,
    });
  }

  function shouldAnimate(message: ConversationMessage) {
    return animatedSequences.value.has(message.sequence);
  }

  function animate(sequences: number[]) {
    if (sequences.length) animatedSequences.value = new Set([...animatedSequences.value, ...sequences]);
  }

  function reset() {
    revision += 1;
    messageRequest += 1;
    conversationRequest += 1;
    conversation.value = null;
    messages.value = [];
    pending.clear();
    edits.reset();
    receipts.value = null;
    content.value = '';
    replyTo.value = null;
    attachments.value = [];
    unreadStartSequence.value = null;
    serverUnreadCount.value = 0;
    nextBefore.value = null;
    animatedSequences.value = new Set();
    isLoading.value = false;
    isLoadingOlder.value = false;
    clearGifSearch();
    attachmentCache.clear();
  }

  // Images, videos, audio, and PDFs in the newest messages load by themselves, up to a total size.
  watch(messages, (nextMessages) => {
    let remaining = MAX_AUTO_ATTACHMENT_BYTES;
    const paths = nextMessages
      .slice()
      .reverse()
      .flatMap((message) => message.attachments ?? [])
      .filter((attachment) => {
        const type = attachment.contentType;
        const previewable =
          type.startsWith('image/') ||
          type.startsWith('video/') ||
          type.startsWith('audio/') ||
          type === 'application/pdf';
        if (!previewable || attachment.byteSize > remaining) return false;
        remaining -= attachment.byteSize;
        return true;
      })
      .map((attachment) => attachment.url);
    void attachmentCache.ensure(paths);
  });

  // Returns the load so a file card can download on the first press once the file is ready.
  function loadAttachment(path: string) {
    return attachmentCache.ensure([path]);
  }

  /** The conversation itself: its kind, title, and unread count. */
  async function loadConversation() {
    const id = conversationId.value;
    const token = accessToken.value;
    if (!id || !token) return;
    const request = ++conversationRequest;
    const startedAfterRead = readRevision;
    try {
      const found = await socialApi.getConversation(token, id);
      if (request !== conversationRequest || conversationId.value !== id) return;
      conversation.value = found;
      // While the chat is visible its messages are read as they arrive, so the count only matters while hidden.
      if (!visible.value && startedAfterRead === readRevision) serverUnreadCount.value = found.unreadCount;
    } catch (error) {
      console.error('[ConversationChat] Failed to load the conversation:', error);
    }
  }

  /** Loads the newest page and merges it into the thread. The server marks the conversation read. */
  async function loadLatest() {
    const id = conversationId.value;
    const token = accessToken.value;
    if (!id || !token) return;
    const request = ++messageRequest;
    // A conversation response that started before this read would bring back the old unread count.
    readRevision += 1;
    const isFirstLoad = !messages.value.length;
    isLoading.value = true;
    try {
      const response = await socialApi.listConversationMessages(token, id, undefined, MESSAGE_PAGE_SIZE);
      if (request !== messageRequest || conversationId.value !== id) return;
      const wasNearBottom = scroller.value?.isNearBottom() ?? true;
      const previous = new Set(messages.value.map((message) => message.sequence));
      const latest = response.messages.slice().reverse();
      const merged = new Map(messages.value.map((message) => [message.sequence, message]));
      latest.forEach((message) => merged.set(message.sequence, message));
      messages.value = pending.settle([...merged.values()].sort((left, right) => left.sequence - right.sequence));
      receipts.value = {
        deliveredThroughSequence: response.deliveredThroughSequence,
        readThroughSequence: response.readThroughSequence,
      };
      edits.applyLatest(response);
      // A stored copy that replaced its pending copy already played the entrance.
      const added = latest.filter(
        (message) => !previous.has(message.sequence) && !pending.wasSettled(message.sequence),
      );
      if (isFirstLoad) {
        unreadStartSequence.value = response.firstUnreadSequence;
        nextBefore.value = response.nextBefore;
      } else {
        animate(added.map((message) => message.sequence));
      }
      serverUnreadCount.value = 0;
      await nextTick();
      if (isFirstLoad) scroller.value?.scrollToBottom('auto');
      else if (added.length && wasNearBottom) scroller.value?.scrollToBottom('smooth');
    } catch (error) {
      console.error('[ConversationChat] Failed to load messages:', error);
      if (request === messageRequest) toast({ title: 'Could not load messages. Try again.', variant: 'destructive' });
    } finally {
      if (request === messageRequest) isLoading.value = false;
    }
  }

  async function loadOlder() {
    const id = conversationId.value;
    const token = accessToken.value;
    const before = nextBefore.value;
    if (!id || !token || before === null || isLoading.value || isLoadingOlder.value) return false;
    const request = ++messageRequest;
    const scrollState = scroller.value?.getScrollState() ?? null;
    isLoadingOlder.value = true;
    try {
      const response = await socialApi.listConversationMessages(token, id, before, MESSAGE_PAGE_SIZE);
      if (request !== messageRequest || conversationId.value !== id) return false;
      const existing = new Set(messages.value.map((message) => message.sequence));
      const older = response.messages
        .slice()
        .reverse()
        .filter((message) => !existing.has(message.sequence));
      messages.value = [...older, ...messages.value];
      nextBefore.value = response.nextBefore;
      isLoadingOlder.value = false;
      await nextTick();
      scroller.value?.restoreScroll(scrollState);
      return true;
    } catch (error) {
      console.error('[ConversationChat] Failed to load older messages:', error);
      if (request === messageRequest) {
        toast({ title: 'Could not load older messages. Try again.', variant: 'destructive' });
      }
      return false;
    } finally {
      if (request === messageRequest) isLoadingOlder.value = false;
    }
  }

  /** Loads older pages until the first unread message is in the thread, then scrolls to it. */
  async function loadUnread(sequence: number) {
    while (!messages.value.some((message) => message.sequence === sequence) && nextBefore.value !== null) {
      if (!(await loadOlder())) break;
    }
    if (!messages.value.some((message) => message.sequence === sequence)) return;
    await nextTick();
    scroller.value?.scrollToMessage(sequence);
  }

  async function send() {
    const id = conversationId.value;
    const token = accessToken.value;
    const userId = localUserId.value;
    const body = isBlankMessage(content.value) ? { content: '', formatted: false } : composeMessage(content.value);
    const files = attachments.value;
    if (!id || !token || !userId || (!body.content && !files.length) || isLoading.value || isSending.value) return;
    isSending.value = true;
    const draft: MessageDraft = { conversationId: id, ...body, files, replyTo: replyTo.value };
    // Own messages never show their sender's name, so the pending copy needs none.
    const shown = pending.create(draft, { id: userId, name: '' });
    messages.value = [...messages.value, shown];
    animate([shown.sequence]);
    // A voice message is sent straight from the recorder, so text typed meanwhile stays in the composer.
    const isVoiceMessage = !body.content && files.length === 1 && isVoiceMessageFileName(files[0]!.name);
    if (!isVoiceMessage) content.value = '';
    attachments.value = [];
    replyTo.value = null;
    await nextTick();
    scroller.value?.scrollToBottom('smooth');
    await deliver(shown.sequence, draft, token);
  }

  /** Sends a failed message again. */
  async function retry(message: ConversationMessage) {
    const token = accessToken.value;
    if (!token || isSending.value) return;
    const draft = pending.retry(message.sequence);
    if (!draft) return;
    isSending.value = true;
    await deliver(message.sequence, draft, token);
  }

  /** Stores the draft shown as the pending message `sequence`. A failure leaves it in the thread with Retry. */
  async function deliver(sequence: number, draft: MessageDraft, token: string) {
    const sendRevision = revision;
    try {
      const body: MessageBody = { content: draft.content, formatted: draft.formatted };
      const sent = draft.files.length
        ? await socialApi.createConversationMessageWithAttachments(
            token,
            draft.conversationId,
            body,
            draft.files,
            draft.replyTo?.sequence,
            recordedVoiceMessageDetails,
          )
        : await socialApi.createConversationMessage(token, draft.conversationId, body, draft.replyTo?.sequence);
      if (sendRevision !== revision) return;
      playHaptic('light');
      pending.confirm(sequence, sent);
      const stored = messages.value.some((message) => message.sequence === sent.sequence)
        ? messages.value
        : [...messages.value, sent].sort((left, right) => left.sequence - right.sequence);
      messages.value = pending.settle(stored);
    } catch (error) {
      console.error('[ConversationChat] Failed to send message:', error);
      playHaptic('error');
      if (sendRevision === revision) pending.fail(sequence);
    } finally {
      isSending.value = false;
    }
  }

  // Reactions update at once; the server's summary replaces the guess, and a failure restores it.
  async function toggleReaction(message: ConversationMessage, emoji: string) {
    const token = accessToken.value;
    // A message that is still sending has no stored copy to react to yet.
    if (!token || pending.isPending(message)) return;
    const reactionRevision = revision;
    const request = (reactionRequestByMessage.get(message.sequence) ?? 0) + 1;
    reactionRequestByMessage.set(message.sequence, request);
    const previous = message.reactions ?? [];
    const isLatest = () => reactionRevision === revision && reactionRequestByMessage.get(message.sequence) === request;
    playHaptic('selection');
    setReactions(message.sequence, toggledReactions(previous, emoji));
    try {
      const reactions = await socialApi.toggleMessageReaction(token, message.conversationId, message.sequence, emoji);
      if (isLatest()) setReactions(message.sequence, reactions);
    } catch (error) {
      console.error('[ConversationChat] Failed to update reaction:', error);
      if (isLatest()) setReactions(message.sequence, previous);
      toast({ title: 'Could not update the reaction.', variant: 'destructive' });
    }
  }

  function setReactions(sequence: number, reactions: MessageReaction[]) {
    messages.value = messages.value.map((message) =>
      message.sequence === sequence ? { ...message, reactions } : message,
    );
  }

  function clearGifSearch() {
    gifSearchRequest += 1;
    gifResults.value = [];
    isSearchingGifs.value = false;
    gifSearchError.value = '';
    gifPreviewCache.clear();
  }

  async function searchGifs(query: string) {
    const token = accessToken.value;
    const search = query.trim();
    if (!search || !token) {
      clearGifSearch();
      return;
    }
    const request = ++gifSearchRequest;
    isSearchingGifs.value = true;
    gifSearchError.value = '';
    try {
      const results = await socialApi.searchGifs(token, search);
      if (request === gifSearchRequest) gifResults.value = results;
    } catch (error) {
      console.error('[ConversationChat] Failed to search GIFs:', error);
      if (request === gifSearchRequest) {
        gifResults.value = [];
        gifSearchError.value = 'GIF search is unavailable.';
      }
    } finally {
      if (request === gifSearchRequest) isSearchingGifs.value = false;
    }
  }

  // One batch, so the cache loads a few at a time: the server refuses Giphy requests past its limit at once.
  function loadGifPreviews(gifs: GifSearchResult[]) {
    void gifPreviewCache.ensure(gifs.map((gif) => socialApi.gifImagePath(gif.id, 'preview')));
  }

  /** A chosen GIF becomes an image attachment in the composer, replacing the `/giphy` command. */
  async function selectGif(gif: GifSearchResult) {
    const token = accessToken.value;
    if (!token || isSending.value) return;
    if (attachments.value.length >= MAX_MESSAGE_ATTACHMENTS) {
      toast({ title: `You can send up to ${MAX_MESSAGE_ATTACHMENTS} attachments at once.`, variant: 'destructive' });
      return;
    }
    const command = content.value;
    const gifRevision = revision;
    content.value = withoutGiphyLine(command);
    try {
      const image = await socialApi.loadGifImage(token, gif.id);
      if (gifRevision !== revision) return;
      const total = attachments.value.reduce((sum, attachment) => sum + attachment.size, 0) + image.size;
      if (total > MAX_MESSAGE_ATTACHMENT_TOTAL_BYTES) {
        toast({ title: 'Attachments in one message must total 25 MB or less.', variant: 'destructive' });
        content.value = command;
        return;
      }
      attachments.value = [...attachments.value, new File([image], `giphy-${gif.id}.webp`, { type: 'image/webp' })];
      clearGifSearch();
    } catch (error) {
      console.error('[ConversationChat] Failed to attach GIF:', error);
      if (gifRevision !== revision) return;
      content.value = command;
      toast({ title: 'Could not attach this GIF. Try another one.', variant: 'destructive' });
    }
  }

  watch(
    [conversationId, accessToken],
    ([id], previous) => {
      if (id !== previous?.[0]) reset();
      if (!id) return;
      void loadConversation();
      if (visible.value) void loadLatest();
    },
    { immediate: true },
  );

  watch(visible, (isVisible) => {
    if (isVisible) {
      // Messages that arrived while hidden animate in when the chat opens again.
      void loadLatest();
    } else {
      void loadConversation();
    }
  });

  // A new message or reaction in any of the user's conversations announces the `conversations` live update.
  useEventListener(window, 'openmeet:social-conversations-updated', () => {
    if (!conversationId.value) return;
    if (visible.value) void loadLatest();
    else void loadConversation();
  });

  return {
    conversation,
    isGroup,
    isMeetingChat,
    messages,
    content,
    replyTo,
    attachments,
    isLoading,
    isLoadingOlder,
    isSending,
    unreadStartSequence,
    unreadCount,
    attachmentUrls: computed(() => attachmentCache.urls.value),
    isAttachmentLoading: attachmentCache.isLoading,
    hasAttachmentError: attachmentCache.hasError,
    loadAttachment,
    gifResults,
    isSearchingGifs,
    gifSearchError,
    gifPreviewUrls,
    isGifPreviewLoading: (id: string) => gifPreviewCache.isLoading(socialApi.gifImagePath(id, 'preview')),
    isLocal,
    messageStatus,
    shouldAnimate,
    loadOlder,
    loadUnread,
    send,
    retry,
    unreadEdits: edits.unreadEdits,
    editMessage: edits.edit,
    markEditSeen: edits.markSeen,
    toggleReaction,
    searchGifs,
    loadGifPreviews,
    selectGif,
  };
}
