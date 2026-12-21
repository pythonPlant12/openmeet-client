<script setup lang="ts">
import { ArrowDown, ArrowUp, FileText, Image, Mic, Plus, Reply, X } from 'lucide-vue-next';
import { AnimatePresence, motion } from 'motion-v';
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';

import ChatMessage from '@/components/dashboard-page/chat/ChatMessage.vue';
import EmojiPickerButton from '@/components/dashboard-page/chat/EmojiPickerButton.vue';
import FilePreview from '@/components/dashboard-page/chat/FilePreview.vue';
import VoiceRecorder from '@/components/dashboard-page/chat/VoiceRecorder.vue';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { LoadingRipple } from '@/components/ui/loading';
import { RoundButton } from '@/components/ui/round-button';
import { toast } from '@/components/ui/toast';
import { playHaptic } from '@/services/haptics';
import { hasNativeMediaPicker, pickNativeMedia } from '@/services/media-picker';
import type {
  ConversationMessage,
  ConversationMessageAttachment,
  GifSearchResult,
  GroupMember,
} from '@/services/social-api';

import {
  CHAT_COMMANDS,
  activeMention,
  matchingMembers,
  mentionReplacement,
  replyAttachmentLabel,
} from './chat-composer';
import type { MessageStatus } from './message-status';
import { createScrollHaptics } from './scroll-haptics';
import {
  type SenderAvatar,
  VOICE_MESSAGE_LABEL,
  canRecordVoice,
  isAudioAttachment,
  isVoiceMessageFileName,
  stableSenderAvatars,
} from './voice-message';

// The message list and composer shared by conversations and the meeting chat.
const props = withDefaults(
  defineProps<{
    /** Changing it (another conversation or room) closes pickers and highlights. */
    threadKey: string | null;
    messages: ConversationMessage[];
    loading?: boolean;
    loadingOlder?: boolean;
    sending?: boolean;
    showSender: boolean;
    prefersReducedMotion: boolean;
    shouldAnimate: (message: ConversationMessage) => boolean;
    isLocal: (message: ConversationMessage) => boolean;
    formatTime: (value: string) => string;
    attachmentUrls?: Record<string, string>;
    isAttachmentLoading?: (path: string) => boolean;
    hasAttachmentError?: (path: string) => boolean;
    loadAttachment?: (path: string) => void | Promise<void>;
    unreadStartSequence?: number | null;
    attachmentsEnabled?: boolean;
    /** Voice messages are sent as audio attachments, so they also need attachments enabled. */
    voiceMessagesEnabled?: boolean;
    commandsEnabled?: boolean;
    /** Off for a guest in a meeting chat, who may read reactions but not add them. */
    reactionsEnabled?: boolean;
    groupMembers?: GroupMember[];
    groupMembersHasMore?: boolean;
    gifResults?: GifSearchResult[];
    gifSearchLoading?: boolean;
    gifSearchError?: string;
    gifPreviewUrls?: Record<string, string>;
    isGifPreviewLoading?: (id: string) => boolean;
    emptyText?: string;
    footerNote?: string;
    placeholder?: string;
    sendLabel?: string;
    /** A header floats over the top of the history, so the first messages start below it. */
    overlayHeader?: boolean;
    /** The sender's picture shown on voice messages. */
    senderAvatar?: (message: ConversationMessage) => SenderAvatar;
    /** Only reading: the composer gives way to `readOnlyNote`, and messages take no replies or reactions. */
    readOnly?: boolean;
    readOnlyNote?: string;
    /** The status of each message, set only on the reader's own messages. */
    messageStatus?: (message: ConversationMessage) => MessageStatus | null;
  }>(),
  {
    loading: false,
    loadingOlder: false,
    sending: false,
    emptyText: 'No messages yet. Start the conversation.',
    footerNote: undefined,
    placeholder: 'Write a message',
    sendLabel: 'Send',
    attachmentUrls: () => ({}),
    isAttachmentLoading: () => false,
    hasAttachmentError: () => false,
    loadAttachment: () => undefined,
    unreadStartSequence: null,
    attachmentsEnabled: true,
    voiceMessagesEnabled: true,
    commandsEnabled: true,
    reactionsEnabled: true,
    groupMembers: () => [],
    groupMembersHasMore: false,
    gifResults: () => [],
    gifSearchLoading: false,
    gifSearchError: '',
    gifPreviewUrls: () => ({}),
    isGifPreviewLoading: () => false,
    readOnly: false,
    readOnlyNote: 'This chat is read-only.',
    messageStatus: () => null,
  },
);
const emit = defineEmits<{
  (event: 'scroll-top'): void;
  (event: 'load-unread', sequence: number): void;
  (event: 'send'): void;
  (event: 'react', message: ConversationMessage, emoji: string): void;
  (event: 'load-group-members'): void;
  (event: 'search-gifs', query: string): void;
  (event: 'load-gif-previews', gifs: GifSearchResult[]): void;
  (event: 'select-gif', gif: GifSearchResult): void;
  (event: 'retry', message: ConversationMessage): void;
}>();
const content = defineModel<string>('content', { required: true });
const replyTo = defineModel<ConversationMessage | null>('replyTo', { default: null });
const attachments = defineModel<File[]>('attachments', { default: () => [] });
const reactionPickerSequence = ref<number | null>(null);
const highlightedSequence = ref<number | null>(null);
const previewAttachments = ref<ConversationMessageAttachment[]>([]);
const previewIndex = ref(0);
let highlightTimer: number | undefined;
// Consecutive messages from one sender within this window are grouped tightly.
const MESSAGE_GROUP_WINDOW_MS = 5 * 60 * 1000;
const pane = ref<HTMLElement | null>(null);
const list = ref<HTMLElement | null>(null);
const composer = ref<HTMLTextAreaElement | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
const mediaInput = ref<HTMLInputElement | null>(null);
const previewUrls = new Map<File, string>();
let pendingBottomScroll: ScrollBehavior | null = null;
const composerCaret = ref(0);
// Typing on a phone brings up the keyboard over the home indicator area (see the composer's padding).
const isComposerFocused = ref(false);
// Only a field that opens the keyboard counts. iOS also focuses a tapped button, such as the voice message's
// send button; dropping the padding for it moved the bar under the finger, so that tap missed the button.
function opensKeyboard(target: EventTarget | null) {
  return (
    (target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && target.type === 'text')) &&
    !target.readOnly
  );
}
const commandSelection = ref(0);
const mentionSelection = ref(0);
const gifSelection = ref(0);
const mentionMenuDismissed = ref(false);
let gifSearchTimer: number | undefined;

const voiceRecorderActive = ref(false);
const stableSenderAvatar = stableSenderAvatars();
const MAX_ATTACHMENTS = 10;
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const MAX_ATTACHMENT_TOTAL_BYTES = 25 * 1024 * 1024;

const slashCommandQuery = computed(() => {
  if (!props.commandsEnabled) return null;
  if (!content.value.startsWith('/')) return null;
  const command = content.value.slice(1);
  return /\s/.test(command) ? null : command;
});
const matchingCommands = computed(() => {
  const query = slashCommandQuery.value?.toLocaleLowerCase();
  return query === null ? [] : CHAT_COMMANDS.filter((command) => command.name.includes(query));
});
const giphySearchQuery = computed(() => {
  if (!props.commandsEnabled) return null;
  const match = content.value.match(/^\/giphy(?:\s(.*))?$/i);
  return match ? (match[1] ?? '').trim() : null;
});
const activeMentionToken = computed(() => activeMention(content.value, composerCaret.value));
const matchingMentions = computed(() => {
  const mention = activeMentionToken.value;
  return mention ? matchingMembers(props.groupMembers, mention.query) : [];
});
const replyToAttachmentLabel = computed(() => (replyTo.value ? replyAttachmentLabel(replyTo.value) : ''));
const commandMenuOpen = computed(() => slashCommandQuery.value !== null && matchingCommands.value.length > 0);
const mentionMenuOpen = computed(
  () => !mentionMenuDismissed.value && activeMentionToken.value !== null && matchingMentions.value.length > 0,
);
const giphyCommandActive = computed(() => giphySearchQuery.value !== null);
const gifPickerOpen = computed(() => giphyCommandActive.value && !commandMenuOpen.value);
const activePickerId = computed(() => {
  if (commandMenuOpen.value) return 'chat-command-menu';
  if (mentionMenuOpen.value) return 'mention-menu';
  if (gifPickerOpen.value) return 'gif-picker';
  return undefined;
});
const activeOptionId = computed(() => {
  if (commandMenuOpen.value) return `chat-command-option-${matchingCommands.value[commandSelection.value]?.name}`;
  if (mentionMenuOpen.value) return `mention-option-${matchingMentions.value[mentionSelection.value]?.id}`;
  if (gifPickerOpen.value && props.gifResults[gifSelection.value]) {
    return `gif-option-${props.gifResults[gifSelection.value]!.id}`;
  }
  return undefined;
});

function highlightParts(value: string, query: string) {
  const index = value.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
  if (index < 0 || !query) return [value, '', ''];
  return [value.slice(0, index), value.slice(index, index + query.length), value.slice(index + query.length)];
}

function updateComposerCaret() {
  composerCaret.value = composer.value?.selectionStart ?? content.value.length;
}

function setComposerValue(value: string, caret: number) {
  content.value = value;
  void nextTick(() => {
    composer.value?.focus();
    composer.value?.setSelectionRange(caret, caret);
    composerCaret.value = caret;
  });
}

function selectCommand(name: string) {
  const value = `/${name} `;
  setComposerValue(value, value.length);
}

function selectMention(member: GroupMember) {
  const mention = activeMentionToken.value;
  if (!mention) return;
  const replacement = mentionReplacement(content.value, mention.start, mention.end, member.nickname);
  setComposerValue(replacement.value, replacement.caret);
}

function selectGif(gif: GifSearchResult) {
  emit('select-gif', gif);
}

// With nothing typed or attached, the send button becomes the voice message button. It stays while
// a recording is in progress, whatever happens to the text field underneath it.
// The recorder stays mounted whenever voice messages are possible, and the two buttons swap by
// visibility: mounting the recorder when a press starts made the first frames of recording stutter.
const voiceMessagesAvailable = computed(
  () => props.attachmentsEnabled && props.voiceMessagesEnabled && canRecordVoice(),
);
const showVoiceRecorder = computed(
  () =>
    voiceRecorderActive.value ||
    (voiceMessagesAvailable.value && !sendFlightActive.value && !content.value.trim() && !attachments.value.length),
);

// A voice message goes out as the message's only attachment, keeping any reply that was selected.
function sendVoiceMessage(file: File) {
  attachments.value = [file];
  emit('send');
}

const canSend = computed(
  () =>
    !giphyCommandActive.value &&
    (!!content.value.trim() || (props.attachmentsEnabled && attachments.value.length > 0)) &&
    !props.loading &&
    !props.sending,
);
// Each send replaces the arrow: the sent one flies out of the top and a fresh one rises in.
const sendAnimationKey = ref(0);
// The send button stays for the arrow's flight, even when the sent message clears the composer
// and would otherwise swap it for the microphone at once.
const SEND_FLIGHT_MS = 420;
const sendFlightActive = ref(false);
let sendFlightTimer: number | undefined;

function sendFromComposer() {
  if (canSend.value) {
    sendAnimationKey.value += 1;
    if (!props.prefersReducedMotion) {
      sendFlightActive.value = true;
      window.clearTimeout(sendFlightTimer);
      sendFlightTimer = window.setTimeout(() => (sendFlightActive.value = false), SEND_FLIGHT_MS);
    }
  }
  emit('send');
}

function submitComposer() {
  if (!giphyCommandActive.value) sendFromComposer();
}

function handleComposerKeydown(event: KeyboardEvent) {
  if (voiceRecorderActive.value) return;
  if (commandMenuOpen.value) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      commandSelection.value = (commandSelection.value + 1) % matchingCommands.value.length;
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      commandSelection.value =
        (commandSelection.value - 1 + matchingCommands.value.length) % matchingCommands.value.length;
      return;
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      selectCommand(matchingCommands.value[commandSelection.value]!.name);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setComposerValue('', 0);
      return;
    }
  }

  if (mentionMenuOpen.value) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      mentionSelection.value = (mentionSelection.value + 1) % matchingMentions.value.length;
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      mentionSelection.value =
        (mentionSelection.value - 1 + matchingMentions.value.length) % matchingMentions.value.length;
      return;
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      selectMention(matchingMentions.value[mentionSelection.value]!);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      mentionMenuDismissed.value = true;
      return;
    }
  }

  // A slash command configures an attachment; it is never a chat message on its own.
  if (gifPickerOpen.value) {
    if (event.key === 'ArrowDown' && props.gifResults.length) {
      event.preventDefault();
      gifSelection.value = (gifSelection.value + 1) % props.gifResults.length;
      return;
    }
    if (event.key === 'ArrowUp' && props.gifResults.length) {
      event.preventDefault();
      gifSelection.value = (gifSelection.value - 1 + props.gifResults.length) % props.gifResults.length;
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const selected = props.gifResults[gifSelection.value];
      if (selected) selectGif(selected);
      return;
    }
  }

  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    sendFromComposer();
  } else if (event.key === 'Escape') {
    replyTo.value = null;
  }
}

async function chooseAttachments(kind: 'file' | 'media') {
  if (props.sending) return;
  if (kind === 'media' && hasNativeMediaPicker()) {
    try {
      const { files, oversized } = await pickNativeMedia({
        kind: 'media',
        multiple: true,
        maxBytes: MAX_ATTACHMENT_BYTES,
      });
      addFiles(files, oversized > 0);
    } catch (error) {
      console.error('[ChatThread] Failed to pick photos and videos:', error);
      toast({ title: 'Could not open your photos.', variant: 'destructive' });
    }
    return;
  }
  (kind === 'file' ? fileInput.value : mediaInput.value)?.click();
}

function addAttachments(event: Event) {
  const input = event.target as HTMLInputElement;
  const selected = [...(input.files ?? [])];
  input.value = '';
  addFiles(selected);
}

function addFiles(selected: File[], rejectedForSizeAlready = false) {
  if (props.sending) return;
  let totalSize = attachments.value.reduce((sum, attachment) => sum + attachment.size, 0);
  let rejectedForSize = rejectedForSizeAlready;
  let rejectedForTotal = false;
  const allowed = selected.filter((file) => {
    if (file.size === 0 || file.size > MAX_ATTACHMENT_BYTES) {
      rejectedForSize = true;
      return false;
    }
    if (totalSize + file.size > MAX_ATTACHMENT_TOTAL_BYTES) {
      rejectedForTotal = true;
      return false;
    }
    totalSize += file.size;
    return true;
  });
  if (rejectedForSize) {
    toast({ title: 'Each attachment must be between 1 byte and 25 MB.', variant: 'destructive' });
  }
  if (rejectedForTotal)
    toast({ title: 'Attachments in one message must total 25 MB or less.', variant: 'destructive' });
  const available = MAX_ATTACHMENTS - attachments.value.length;
  if (allowed.length > available) {
    toast({ title: `You can send up to ${MAX_ATTACHMENTS} attachments at once.`, variant: 'destructive' });
  }
  if (available > 0) attachments.value = [...attachments.value, ...allowed.slice(0, available)];
}

// Files dragged from the desktop attach on drop. Without this, the browser handles the drop itself: it opens an
// image or PDF in place of the app and downloads anything it cannot show, such as a zip.
const isDraggingFiles = ref(false);
let dragDepth = 0;

function isFileDrag(event: DragEvent) {
  return !props.readOnly && props.attachmentsEnabled && !!event.dataTransfer?.types.includes('Files');
}

function onFileDragEnter(event: DragEvent) {
  if (!isFileDrag(event)) return;
  event.preventDefault();
  dragDepth += 1;
  isDraggingFiles.value = true;
}

function onFileDragOver(event: DragEvent) {
  if (!isFileDrag(event)) return;
  event.preventDefault();
  event.dataTransfer!.dropEffect = props.sending ? 'none' : 'copy';
}

function onFileDragLeave(event: DragEvent) {
  if (!isFileDrag(event)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) isDraggingFiles.value = false;
}

function onFileDrop(event: DragEvent) {
  if (!isFileDrag(event)) return;
  event.preventDefault();
  dragDepth = 0;
  isDraggingFiles.value = false;
  addFiles([...(event.dataTransfer?.files ?? [])]);
}

function removeAttachment(file: File) {
  if (props.sending) return;
  attachments.value = attachments.value.filter((attachment) => attachment !== file);
  const previewUrl = previewUrls.get(file);
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrls.delete(file);
}

function previewUrl(file: File) {
  let url = previewUrls.get(file);
  if (!url) {
    url = URL.createObjectURL(file);
    previewUrls.set(file, url);
  }
  return url;
}

function isVisualAttachment(file: File) {
  return file.type.startsWith('image/') || file.type.startsWith('video/');
}

function isVideoAttachment(file: File) {
  return file.type.startsWith('video/');
}

function formatFileSize(byteSize: number) {
  if (byteSize < 1024 * 1024) return `${Math.max(1, Math.round(byteSize / 1024))} KB`;
  return `${(byteSize / (1024 * 1024)).toFixed(byteSize >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
}

function scrollToBottom(behavior: ScrollBehavior = 'auto') {
  pendingBottomScroll = props.prefersReducedMotion ? 'auto' : behavior;
  void nextTick(() => {
    requestAnimationFrame(applyPendingBottomScroll);
  });
}
function applyPendingBottomScroll() {
  if (!pane.value || !pendingBottomScroll) return;
  pane.value.scrollTo({ top: pane.value.scrollHeight, behavior: pendingBottomScroll });
  pendingBottomScroll = null;
}
function getScrollState() {
  return pane.value ? { height: pane.value.scrollHeight, top: pane.value.scrollTop } : null;
}
function restoreScroll(state: { height: number; top: number } | null) {
  if (pane.value && state) pane.value.scrollTop = state.top + pane.value.scrollHeight - state.height;
}
function focusComposer() {
  void nextTick(() => composer.value?.focus());
}
// More hidden newer messages than this shows the jump-to-latest button.
const JUMP_TO_LATEST_THRESHOLD = 10;
const NEAR_BOTTOM_DISTANCE = 80;
const showJumpToLatest = ref(false);
const showJumpToUnread = ref(false);
let wasNearBottom = true;
let scrollFrame: number | undefined;
let paneResizeObserver: ResizeObserver | undefined;

function countMessagesBelowView() {
  const element = pane.value;
  if (!element) return 0;
  const viewBottom = element.getBoundingClientRect().bottom;
  const items = element.querySelectorAll<HTMLElement>('[data-message-sequence]');
  let hidden = 0;
  // Newest messages are last, so counting stops at the first one that is in view.
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (items[index]!.getBoundingClientRect().top < viewBottom) break;
    hidden += 1;
  }
  return hidden;
}

// The jump to unread messages only helps while the first of them is out of view, or not loaded yet.
function isMessageOutOfView(sequence: number) {
  const element = pane.value;
  const target = element?.querySelector(`[data-message-sequence="${sequence}"]`);
  if (!element || !target) return true;
  const view = element.getBoundingClientRect();
  // A floating header covers the top of the history, as tall as the history's top padding.
  const viewTop = view.top + (props.overlayHeader ? parseFloat(getComputedStyle(element).paddingTop) || 0 : 0);
  const message = target.getBoundingClientRect();
  return message.bottom <= viewTop || message.top >= view.bottom;
}

function updateScrollState() {
  scrollFrame = undefined;
  const element = pane.value;
  if (!element) return;
  wasNearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < NEAR_BOTTOM_DISTANCE;
  showJumpToLatest.value = !wasNearBottom && countMessagesBelowView() > JUMP_TO_LATEST_THRESHOLD;
  const unreadStart = props.unreadStartSequence;
  showJumpToUnread.value = wasNearBottom && unreadStart !== null && isMessageOutOfView(unreadStart);
}

function isNearBottom() {
  return wasNearBottom;
}

const scrollHaptics = createScrollHaptics();

function onPaneScroll() {
  if (pane.value) scrollHaptics.onScroll(pane.value.scrollTop);
  if (pane.value && pane.value.scrollTop < 80) emit('scroll-top');
  if (scrollFrame === undefined) scrollFrame = requestAnimationFrame(updateScrollState);
}

// The button stays during the smooth scroll and leaves through the scroll handler once near the bottom.
function jumpToLatest() {
  if (pane.value) scrollHaptics.start(pane.value.scrollTop);
  pane.value?.scrollTo({ top: pane.value.scrollHeight, behavior: props.prefersReducedMotion ? 'auto' : 'smooth' });
}

function scrollToMessage(sequence: number, { haptics = false } = {}) {
  const target = pane.value?.querySelector(`[data-message-sequence="${sequence}"]`);
  if (!target) return false;
  if (haptics && pane.value) scrollHaptics.start(pane.value.scrollTop);
  target.scrollIntoView({ block: 'center', behavior: props.prefersReducedMotion ? 'auto' : 'smooth' });
  return true;
}

function jumpToUnread() {
  const sequence = props.unreadStartSequence;
  if (sequence === null) return;
  if (!scrollToMessage(sequence, { haptics: true })) emit('load-unread', sequence);
}

// Keep a reader who was at the bottom pinned there when the composer or mobile keyboard changes
// the pane height. Readers browsing older messages retain their exact position.
function keepBottomAfterPaneResize() {
  if (wasNearBottom) scrollToBottom('auto');
}

watch(
  pane,
  (element, previous) => {
    if (previous) paneResizeObserver?.unobserve(previous);
    if (!element || !('ResizeObserver' in window)) return;
    paneResizeObserver ??= new ResizeObserver(keepBottomAfterPaneResize);
    paneResizeObserver.observe(element);
  },
  { flush: 'post' },
);

// Messages grow after they render when link and meeting cards load their details. Without this the
// newest messages slide out of view right after a chat opens. New messages scroll on their own.
let listResizeObserver: ResizeObserver | undefined;
let observedMessageCount = 0;
function keepBottomAfterListResize() {
  const count = props.messages.length;
  if (count !== observedMessageCount) {
    observedMessageCount = count;
    return;
  }
  if (wasNearBottom) scrollToBottom('auto');
}

watch(
  list,
  (element, previous) => {
    if (previous) listResizeObserver?.unobserve(previous);
    if (!element || !('ResizeObserver' in window)) return;
    observedMessageCount = props.messages.length;
    listResizeObserver ??= new ResizeObserver(keepBottomAfterListResize);
    listResizeObserver.observe(element);
  },
  { flush: 'post' },
);

watch(
  () => props.messages.length,
  () => {
    if (scrollFrame === undefined) scrollFrame = requestAnimationFrame(updateScrollState);
  },
  { flush: 'post' },
);
function flash(sequence: number) {
  highlightedSequence.value = null;
  window.clearTimeout(highlightTimer);
  // Re-adding the class on the next frame restarts the animation for repeated targets.
  requestAnimationFrame(() => {
    highlightedSequence.value = sequence;
    highlightTimer = window.setTimeout(() => (highlightedSequence.value = null), 900);
  });
}

function startReply(message: ConversationMessage) {
  // Only other people's messages can be quoted.
  if (props.isLocal(message)) return;
  playHaptic('selection');
  replyTo.value = message;
  reactionPickerSequence.value = null;
  focusComposer();
}

function react(message: ConversationMessage, emoji: string) {
  reactionPickerSequence.value = null;
  emit('react', message, emoji);
}

async function copyMessage(message: ConversationMessage) {
  try {
    await navigator.clipboard.writeText(message.content);
    toast({ title: 'Message copied', variant: 'success' });
  } catch (error) {
    console.error('[ChatThread] Failed to copy message:', error);
    toast({ title: 'Could not copy the message.', variant: 'destructive' });
  }
}

function jumpToMessage(sequence: number) {
  if (!scrollToMessage(sequence, { haptics: true })) {
    toast({ title: 'The quoted message is further back in the history.' });
    return;
  }
  flash(sequence);
}

function openPreview(nextAttachments: ConversationMessageAttachment[], index: number) {
  previewAttachments.value = nextAttachments;
  previewIndex.value = index;
}

// One reaction picker at a time; a press anywhere outside it closes it.
function closeReactionPickerOnOutsidePress(event: PointerEvent) {
  if (!(event.target as Element | null)?.closest('[data-reaction-picker]')) reactionPickerSequence.value = null;
}

watch(reactionPickerSequence, (sequence) => {
  if (sequence === null) document.removeEventListener('pointerdown', closeReactionPickerOnOutsidePress, true);
  else document.addEventListener('pointerdown', closeReactionPickerOnOutsidePress, true);
});

watch(
  () => props.threadKey,
  () => {
    scrollHaptics.cancel();
    reactionPickerSequence.value = null;
    highlightedSequence.value = null;
    commandSelection.value = 0;
    mentionSelection.value = 0;
  },
);

watch(matchingCommands, (commands) => {
  commandSelection.value = Math.min(commandSelection.value, Math.max(commands.length - 1, 0));
});

watch(matchingMentions, (members) => {
  mentionSelection.value = Math.min(mentionSelection.value, Math.max(members.length - 1, 0));
});

watch(
  () => props.gifResults,
  (results) => {
    gifSelection.value = Math.min(gifSelection.value, Math.max(results.length - 1, 0));
  },
);

watch([activeMentionToken, () => props.groupMembersHasMore], ([mention, hasMore]) => {
  mentionMenuDismissed.value = false;
  if (mention && hasMore) emit('load-group-members');
});

watch(
  giphySearchQuery,
  (query) => {
    window.clearTimeout(gifSearchTimer);
    // Clearing synchronously invalidates an in-flight request before its debounced replacement starts.
    emit('search-gifs', '');
    if (query === null || !query) {
      return;
    }
    gifSearchTimer = window.setTimeout(() => emit('search-gifs', query), 300);
  },
  { flush: 'sync' },
);

watch(
  [gifPickerOpen, () => props.gifResults],
  ([open, results]) => {
    if (open && results.length) emit('load-gif-previews', results);
  },
  { immediate: true },
);

// After the render, so the first unread message is in the DOM to measure.
watch(
  () => props.unreadStartSequence,
  () => updateScrollState(),
  { flush: 'post' },
);

watch(attachments, (nextAttachments) => {
  for (const [file, url] of previewUrls) {
    if (!nextAttachments.includes(file)) {
      URL.revokeObjectURL(url);
      previewUrls.delete(file);
    }
  }
});

window.visualViewport?.addEventListener('resize', keepBottomAfterPaneResize);

function isGroupedWithPrevious(index: number) {
  const message = props.messages[index];
  const previous = props.messages[index - 1];
  if (!message || !previous || previous.senderId !== message.senderId) return false;
  return Date.parse(message.createdAt) - Date.parse(previous.createdAt) < MESSAGE_GROUP_WINDOW_MS;
}

onBeforeUnmount(() => {
  scrollHaptics.cancel();
  window.clearTimeout(highlightTimer);
  window.clearTimeout(gifSearchTimer);
  window.clearTimeout(sendFlightTimer);
  if (scrollFrame !== undefined) cancelAnimationFrame(scrollFrame);
  paneResizeObserver?.disconnect();
  listResizeObserver?.disconnect();
  previewUrls.forEach((url) => URL.revokeObjectURL(url));
  window.visualViewport?.removeEventListener('resize', keepBottomAfterPaneResize);
  document.removeEventListener('pointerdown', closeReactionPickerOnOutsidePress, true);
});

defineExpose({ scrollToBottom, getScrollState, isNearBottom, restoreScroll, focusComposer, scrollToMessage });
</script>

<template>
  <div
    class="relative flex min-h-0 flex-1 flex-col"
    @dragenter="onFileDragEnter"
    @dragover="onFileDragOver"
    @dragleave="onFileDragLeave"
    @drop="onFileDrop"
  >
    <div
      v-if="isDraggingFiles"
      class="pointer-events-none absolute inset-2 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-harbor-accent bg-harbor-surface/90 text-sm font-semibold text-harbor-accent"
    >
      Drop files to attach
    </div>
    <div class="relative flex min-h-0 flex-1 flex-col">
      <!-- A scroller resets touch-action, so the history keeps horizontal pans away from the browser itself;
        otherwise a sideways touch where no message row covers it (an empty chat) never reaches swipe-back. -->
      <div
        ref="pane"
        class="harbor-chat-canvas min-h-0 flex-1 touch-pan-y overflow-y-auto px-3 py-4 sm:px-6 sm:py-5 lg:touch-auto"
        :class="{ '!pt-[var(--chat-messages-top,4.5rem)]': overlayHeader }"
        aria-label="Message history"
        @scroll.passive="onPaneScroll"
        @wheel.passive="scrollHaptics.cancel()"
        @touchstart.passive="scrollHaptics.cancel()"
      >
        <slot name="notice" />
        <div v-if="loadingOlder" class="flex justify-center pb-4">
          <LoadingRipple class="size-5 text-harbor-icon" />
        </div>
        <div v-if="loading && !messages.length" class="flex h-full items-center justify-center">
          <LoadingRipple class="size-7 text-harbor-icon" />
        </div>
        <p v-else-if="!messages.length" class="py-10 text-center text-sm text-harbor-muted">
          {{ emptyText }}
        </p>
        <ol v-else ref="list">
          <template v-for="(message, index) in messages" :key="message.sequence">
            <li
              v-if="message.sequence === unreadStartSequence"
              data-unread-divider
              class="my-5 flex items-center gap-3 text-xs font-semibold text-harbor-icon"
            >
              <span class="h-px flex-1 bg-harbor-faint/50" /><span>Unread messages</span
              ><span class="h-px flex-1 bg-harbor-faint/50" />
            </li>
            <ChatMessage
              :message="message"
              :grouped="isGroupedWithPrevious(index)"
              :first="index === 0"
              :show-sender="showSender"
              :local="isLocal(message)"
              :animate-in="shouldAnimate(message)"
              :highlighted="highlightedSequence === message.sequence"
              :reply-selected="replyTo?.sequence === message.sequence"
              :reaction-picker-open="reactionPickerSequence === message.sequence"
              :prefers-reduced-motion="prefersReducedMotion"
              :format-time="formatTime"
              :attachment-urls="attachmentUrls"
              :is-attachment-loading="isAttachmentLoading"
              :has-attachment-error="hasAttachmentError"
              :load-attachment="loadAttachment"
              :sender-avatar="stableSenderAvatar(senderAvatar?.(message))"
              :read-only="readOnly"
              :status="messageStatus(message)"
              :reactions-disabled="!reactionsEnabled"
              @reply="startReply(message)"
              @react="(emoji) => react(message, emoji)"
              @open-reactions="reactionPickerSequence = message.sequence"
              @copy="copyMessage(message)"
              @jump-to="jumpToMessage"
              @preview="openPreview"
              @retry="emit('retry', message)"
            />
          </template>
        </ol>
      </div>
      <AnimatePresence>
        <motion.button
          v-if="showJumpToUnread || showJumpToLatest"
          type="button"
          data-jump-to-latest
          :initial="prefersReducedMotion ? false : { opacity: 0, scale: 0.6, y: 12 }"
          :animate="{ opacity: 1, scale: 1, y: 0 }"
          :exit="prefersReducedMotion ? undefined : { opacity: 0, scale: 0.6, y: 12 }"
          :transition="prefersReducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 520, damping: 30 }"
          class="absolute bottom-4 right-4 z-30 flex size-11 items-center justify-center rounded-full bg-harbor-surface text-harbor-icon shadow-[0_6px_20px_rgba(17,27,33,0.18),0_1px_3px_rgba(17,27,33,0.1)] [@media(hover:hover)]:hover:bg-harbor-hover [@media(hover:hover)]:hover:text-harbor-ink"
          :aria-label="showJumpToUnread ? 'Go to unread messages' : 'Scroll to the latest message'"
          :title="showJumpToUnread ? 'Go to unread messages' : 'Scroll to the latest message'"
          @click="showJumpToUnread ? jumpToUnread() : jumpToLatest()"
        >
          <ArrowUp v-if="showJumpToUnread" class="size-5" /><ArrowDown v-else class="size-5" />
        </motion.button>
      </AnimatePresence>
    </div>
    <FilePreview
      v-if="previewAttachments.length"
      :attachments="previewAttachments"
      v-model:active-index="previewIndex"
      :attachment-urls="attachmentUrls"
      @close="previewAttachments = []"
    />
    <p
      v-if="readOnly"
      data-chat-read-only
      class="bg-harbor-canvas px-4 pb-[max(0.75rem,calc(env(safe-area-inset-bottom)+0.375rem))] pt-3 text-center text-xs text-harbor-muted"
    >
      {{ readOnlyNote }}
    </p>
    <!-- The composer sits on the home indicator area, so it pads for it with a little room to spare, except while
         typing: the keyboard covers that area then, and the padding would only leave a gap above it. -->
    <div
      v-else
      class="bg-harbor-canvas px-3 pt-2 sm:px-4"
      :class="isComposerFocused ? 'pb-2.5' : 'pb-[max(0.625rem,calc(env(safe-area-inset-bottom)+0.375rem))]'"
      data-composer-bar
      @focusin="isComposerFocused = opensKeyboard($event.target)"
      @focusout="isComposerFocused = false"
    >
      <p v-if="footerNote" class="mb-2 text-xs text-harbor-muted">{{ footerNote }}</p>
      <AnimatePresence>
        <motion.div
          v-if="replyTo"
          data-reply-preview
          :initial="prefersReducedMotion ? false : { opacity: 0, y: 10, height: 0 }"
          :animate="{ opacity: 1, y: 0, height: 'auto' }"
          :exit="prefersReducedMotion ? undefined : { opacity: 0, y: 10, height: 0 }"
          :transition="prefersReducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 32 }"
          class="cursor-pointer overflow-hidden"
          role="button"
          tabindex="0"
          @click="jumpToMessage(replyTo.sequence)"
          @keydown.enter.prevent="jumpToMessage(replyTo.sequence)"
          @keydown.space.prevent="jumpToMessage(replyTo.sequence)"
        >
          <div class="mb-2 flex items-center gap-2.5 rounded-2xl bg-harbor-hover px-3 py-2">
            <span
              class="flex size-7 shrink-0 items-center justify-center rounded-full bg-harbor-surface text-harbor-icon shadow-[0_1px_2px_rgba(17,27,33,0.08)]"
              ><Reply class="size-3.5"
            /></span>
            <div class="min-w-0 flex-1 text-xs">
              <p class="font-semibold text-harbor-ink">
                Replying to {{ isLocal(replyTo) ? 'yourself' : replyTo.senderName }}
                <span
                  v-if="!isLocal(replyTo) && replyTo.senderIsGuest"
                  data-sender-guest
                  class="font-medium text-harbor-subtle"
                  >Guest</span
                >
              </p>
              <p class="text-harbor-icon">
                <template v-if="replyToAttachmentLabel">
                  <strong v-if="replyTo.content" class="block font-semibold">{{ replyToAttachmentLabel }}</strong>
                  <span v-else>{{ replyToAttachmentLabel }}</span>
                  <span v-if="replyTo.content" class="block">{{ replyTo.content }}</span>
                </template>
                <template v-else>{{ replyTo.content }}</template>
              </p>
            </div>
            <button
              type="button"
              class="harbor-ghost-action shrink-0 rounded-full p-1 text-harbor-ink-soft"
              aria-label="Cancel reply"
              @click.stop="replyTo = null"
            >
              <X class="size-4" />
            </button>
          </div>
        </motion.div>
      </AnimatePresence>
      <AnimatePresence v-if="attachmentsEnabled">
        <motion.div
          v-if="attachments.length"
          :initial="prefersReducedMotion ? false : { opacity: 0, y: 8, height: 0 }"
          :animate="{ opacity: 1, y: 0, height: 'auto' }"
          :exit="prefersReducedMotion ? undefined : { opacity: 0, y: 8, height: 0 }"
          :transition="prefersReducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 32 }"
          class="overflow-hidden"
        >
          <div class="mb-2 flex gap-2 overflow-x-auto rounded-2xl bg-harbor-hover p-2">
            <article
              v-for="attachment in attachments"
              :key="`${attachment.name}-${attachment.lastModified}-${attachment.size}`"
              class="relative flex w-32 shrink-0 flex-col overflow-hidden rounded-xl border border-harbor-line bg-harbor-surface text-harbor-ink"
            >
              <img
                v-if="attachment.type.startsWith('image/')"
                :src="previewUrl(attachment)"
                :alt="attachment.name"
                class="aspect-[4/3] w-full object-cover"
              />
              <video
                v-else-if="isVideoAttachment(attachment)"
                :src="previewUrl(attachment)"
                muted
                playsinline
                preload="metadata"
                class="aspect-[4/3] w-full bg-harbor-shade object-cover"
              />
              <div v-else class="flex aspect-[4/3] items-center justify-center bg-harbor-hover text-harbor-icon">
                <Mic v-if="isAudioAttachment(attachment.type)" class="size-7" /><FileText v-else class="size-7" />
              </div>
              <div class="min-w-0 px-2 py-1.5">
                <p class="truncate text-xs font-semibold">
                  {{ isVoiceMessageFileName(attachment.name) ? VOICE_MESSAGE_LABEL : attachment.name }}
                </p>
                <p class="text-[0.6875rem] text-harbor-muted">{{ formatFileSize(attachment.size) }}</p>
              </div>
              <button
                type="button"
                class="harbor-ghost-action absolute right-1 top-1 flex size-6 items-center justify-center rounded-full bg-harbor-shade/75 text-white [@media(hover:hover)]:hover:bg-harbor-shade"
                :aria-label="`Remove ${attachment.name}`"
                :disabled="sending"
                @click="removeAttachment(attachment)"
              >
                <X class="size-3.5" />
              </button>
              <span v-if="isVisualAttachment(attachment)" class="sr-only">Media attachment</span>
            </article>
          </div>
        </motion.div>
      </AnimatePresence>
      <div
        id="chat-command-menu"
        v-if="commandMenuOpen"
        data-chat-command-menu
        class="mb-2 overflow-hidden rounded-2xl border border-harbor-line bg-harbor-surface p-1 shadow-[0_8px_24px_rgba(17,27,33,0.12)]"
        role="listbox"
        aria-label="Chat commands"
      >
        <button
          v-for="(command, index) in matchingCommands"
          :key="command.name"
          :id="`chat-command-option-${command.name}`"
          type="button"
          role="option"
          :aria-selected="index === commandSelection"
          class="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm text-harbor-ink transition-colors"
          :class="index === commandSelection ? 'bg-harbor-hover' : '[@media(hover:hover)]:hover:bg-harbor-hover'"
          @mousedown.prevent
          @click="selectCommand(command.name)"
        >
          <span class="font-semibold"
            >/{{ highlightParts(command.name, slashCommandQuery ?? '')[0]
            }}<mark
              v-if="highlightParts(command.name, slashCommandQuery ?? '')[1]"
              class="bg-transparent font-semibold text-harbor-icon"
              >{{ highlightParts(command.name, slashCommandQuery ?? '')[1] }}</mark
            >{{ highlightParts(command.name, slashCommandQuery ?? '')[2] }}</span
          >
          <span class="text-xs text-harbor-muted">{{ command.description }}</span>
        </button>
      </div>
      <div
        id="mention-menu"
        v-if="mentionMenuOpen"
        data-mention-menu
        class="mb-2 overflow-hidden rounded-2xl border border-harbor-line bg-harbor-surface p-1 shadow-[0_8px_24px_rgba(17,27,33,0.12)]"
        role="listbox"
        aria-label="Group members"
      >
        <button
          v-for="(member, index) in matchingMentions"
          :key="member.id"
          :id="`mention-option-${member.id}`"
          type="button"
          role="option"
          :aria-selected="index === mentionSelection"
          class="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm text-harbor-ink transition-colors"
          :class="index === mentionSelection ? 'bg-harbor-hover' : '[@media(hover:hover)]:hover:bg-harbor-hover'"
          @mousedown.prevent
          @click="selectMention(member)"
        >
          <span class="font-semibold"
            >@{{ highlightParts(member.nickname, activeMentionToken?.query ?? '')[0]
            }}<mark
              v-if="highlightParts(member.nickname, activeMentionToken?.query ?? '')[1]"
              class="bg-transparent font-semibold text-harbor-icon"
              >{{ highlightParts(member.nickname, activeMentionToken?.query ?? '')[1] }}</mark
            >{{ highlightParts(member.nickname, activeMentionToken?.query ?? '')[2] }}</span
          >
          <span class="truncate text-xs text-harbor-muted">{{ member.name }}</span>
        </button>
      </div>
      <div
        v-if="gifPickerOpen"
        id="gif-picker"
        data-gif-picker
        class="mb-2 overflow-hidden rounded-2xl border border-harbor-line bg-harbor-surface p-2 shadow-[0_8px_24px_rgba(17,27,33,0.12)]"
        role="listbox"
        aria-label="Giphy results"
      >
        <p v-if="!giphySearchQuery" class="px-2 py-1 text-xs text-harbor-muted">
          Search Giphy and choose a GIF to attach.
        </p>
        <p v-else-if="gifSearchLoading" class="px-2 py-1 text-xs text-harbor-muted">Searching Giphy...</p>
        <p v-else-if="gifSearchError" class="px-2 py-1 text-xs text-harbor-danger-strong">{{ gifSearchError }}</p>
        <p v-else-if="!gifResults.length" class="px-2 py-1 text-xs text-harbor-muted">No GIFs found.</p>
        <div v-else class="grid max-h-52 grid-cols-[repeat(auto-fit,minmax(7rem,1fr))] gap-1 overflow-y-auto">
          <button
            v-for="(gif, index) in gifResults"
            :key="gif.id"
            :id="`gif-option-${gif.id}`"
            type="button"
            role="option"
            :aria-selected="index === gifSelection"
            class="relative w-full self-start overflow-hidden rounded-lg bg-harbor-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-harbor-subtle"
            :style="{ aspectRatio: `${gif.width} / ${gif.height}` }"
            :aria-label="`Attach GIF: ${gif.title || 'Giphy result'}`"
            :disabled="sending"
            @focus="gifSelection = index"
            @click="selectGif(gif)"
          >
            <img
              v-if="gifPreviewUrls[gif.id]"
              :src="gifPreviewUrls[gif.id]"
              :alt="gif.title"
              class="size-full object-contain"
            />
            <LoadingRipple
              v-else-if="isGifPreviewLoading(gif.id)"
              class="absolute inset-0 m-auto size-5 text-harbor-icon"
            />
          </button>
        </div>
      </div>
      <form class="relative flex items-end gap-2" @submit.prevent="submitComposer">
        <input ref="fileInput" type="file" multiple class="sr-only" @change="addAttachments" />
        <input
          ref="mediaInput"
          type="file"
          accept="image/*,video/*"
          multiple
          class="sr-only"
          @change="addAttachments"
        />
        <!-- While recording, the recorder's bar covers these controls, so they stay mounted underneath. -->
        <DropdownMenu v-if="attachmentsEnabled">
          <DropdownMenuTrigger as-child>
            <RoundButton
              tone="plain"
              class="[&_svg]:!size-6 [&_svg]:stroke-[1.75]"
              aria-label="Add an attachment"
              title="Add an attachment"
              :disabled="sending"
            >
              <Plus />
            </RoundButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top" class="min-w-44">
            <DropdownMenuItem :disabled="sending" @select="chooseAttachments('file')">
              <FileText class="size-4" />Attach file
            </DropdownMenuItem>
            <DropdownMenuItem :disabled="sending" @select="chooseAttachments('media')">
              <Image class="size-4" />Send media
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <!-- The message pill: a white rounded field with the emoji button inside its end. -->
        <div
          class="flex min-h-11 min-w-0 flex-1 items-end rounded-[1.375rem] border border-harbor-line bg-harbor-surface shadow-[0_1px_1px_rgb(var(--harbor-ink)/0.04)]"
          :class="{ 'pointer-events-none opacity-0': voiceRecorderActive }"
        >
          <textarea
            ref="composer"
            v-model="content"
            rows="1"
            maxlength="2000"
            :placeholder="placeholder"
            :readonly="sending || voiceRecorderActive"
            :aria-busy="sending"
            :aria-expanded="!!activePickerId"
            :aria-controls="activePickerId"
            :aria-activedescendant="activeOptionId"
            aria-autocomplete="list"
            aria-label="Message"
            class="max-h-32 min-h-[2.625rem] min-w-0 flex-1 resize-none bg-transparent py-2.5 pl-4 pr-1 text-[0.9375rem] leading-[1.375rem] text-harbor-ink [field-sizing:content] placeholder:text-harbor-muted focus-visible:outline-none"
            @input="updateComposerCaret"
            @click="updateComposerCaret"
            @keyup="updateComposerCaret"
            @keydown="handleComposerKeydown"
          />
          <EmojiPickerButton
            v-model="content"
            :composer="composer"
            :prefers-reduced-motion="prefersReducedMotion"
            :disabled="sending"
          />
        </div>
        <!-- Sending keeps the composer focused, so the mobile keyboard stays open: the read-only state above
             replaces `disabled`, which would blur it, and the button below never takes focus. -->
        <VoiceRecorder
          v-if="voiceMessagesAvailable"
          v-model:active="voiceRecorderActive"
          :visible="showVoiceRecorder"
          :disabled="loading || sending"
          :prefers-reduced-motion="prefersReducedMotion"
          @send="sendVoiceMessage"
        />
        <Button
          v-show="!showVoiceRecorder"
          type="submit"
          size="icon"
          variant="accent"
          class="relative size-11 shrink-0 overflow-hidden disabled:bg-harbor-subtle disabled:bg-none disabled:opacity-100"
          :aria-label="sending ? 'Sending...' : sendLabel"
          :aria-busy="sending"
          :title="sending ? 'Sending...' : sendLabel"
          @pointerdown.prevent
          :disabled="!canSend"
          ><AnimatePresence :initial="false"
            ><motion.span
              :key="sendAnimationKey"
              data-send-arrow
              class="absolute inset-0 flex items-center justify-center"
              :initial="prefersReducedMotion ? false : { y: 22, opacity: 0, scale: 0.6 }"
              :animate="
                sending && !prefersReducedMotion
                  ? { y: [0, -3, 0], opacity: 1, scale: 1, transition: { y: { repeat: Infinity, duration: 0.7 } } }
                  : { y: 0, opacity: 1, scale: 1 }
              "
              :exit="
                prefersReducedMotion
                  ? undefined
                  : { y: -26, opacity: 0, scale: 0.8, transition: { duration: 0.18, ease: 'easeIn' } }
              "
              :transition="
                prefersReducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 520, damping: 30, delay: 0.08 }
              "
              ><ArrowUp class="size-5" /></motion.span></AnimatePresence
        ></Button>
      </form>
    </div>
  </div>
</template>
