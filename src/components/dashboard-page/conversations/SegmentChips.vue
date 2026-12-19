<script setup lang="ts">
import { useEventListener, useResizeObserver } from '@vueuse/core';
import { Pencil, Plus, Trash2 } from 'lucide-vue-next';
import { nextTick, onMounted, ref, watch } from 'vue';

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { playHaptic } from '@/services/haptics';
import type { ChatSegment } from '@/services/social-api';

// The row of segment chips above the chat list: All chats, the user's segments, and a button for a new one. When
// the chips do not fit, the row scrolls sideways by swipe, trackpad, or mouse wheel, and its cut edges fade. The
// row scrolls, which also clips it vertically, so it keeps a little vertical padding for the focus ring.
const props = defineProps<{
  segments: ChatSegment[];
  /** Chats that need attention in each segment, by segment ID. */
  unreadCounts: Record<string, number>;
}>();
const emit = defineEmits<{
  create: [];
  rename: [segment: ChatSegment];
  delete: [segment: ChatSegment];
}>();
const activeId = defineModel<string | null>('active', { required: true });

// Room left beside a revealed chip, past the faded edge.
const CHIP_REVEAL_MARGIN = 32;

const scroller = ref<HTMLElement | null>(null);
const fadeStart = ref(false);
const fadeEnd = ref(false);

function select(id: string | null) {
  if (id === activeId.value) return;
  activeId.value = id;
  playHaptic('selection');
}

function updateFades() {
  const element = scroller.value;
  if (!element) return;
  fadeStart.value = element.scrollLeft > 1;
  fadeEnd.value = element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
}

// A mouse wheel only scrolls vertically, so over an overflowing row it scrolls the chips instead of the page.
useEventListener(
  scroller,
  'wheel',
  (event: WheelEvent) => {
    const element = scroller.value;
    if (!element || element.scrollWidth <= element.clientWidth) return;
    if (Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
    event.preventDefault();
    element.scrollLeft += event.deltaY;
  },
  { passive: false },
);
useEventListener(scroller, 'scroll', updateFades, { passive: true });
useResizeObserver(scroller, updateFades);

// The chosen chip scrolls into view, for example after a new segment is added at the end. Only the row scrolls;
// scrollIntoView would also move the panes around it.
function revealActiveChip() {
  const element = scroller.value;
  const chip = element?.querySelector<HTMLElement>('[aria-pressed="true"]');
  if (!element || !chip) return;
  const start = chip.offsetLeft - CHIP_REVEAL_MARGIN;
  const end = chip.offsetLeft + chip.offsetWidth + CHIP_REVEAL_MARGIN;
  if (start < element.scrollLeft) element.scrollLeft = start;
  else if (end > element.scrollLeft + element.clientWidth) element.scrollLeft = end - element.clientWidth;
  updateFades();
}

watch([activeId, () => props.segments.length], () => nextTick(revealActiveChip));
onMounted(revealActiveChip);

function countText(count: number) {
  return count > 99 ? '99+' : String(count);
}
</script>

<template>
  <div class="relative shrink-0 pb-2" data-segment-chips data-no-swipe data-rail-hidden>
    <div
      ref="scroller"
      role="group"
      aria-label="Chat segments"
      class="relative -my-1 flex touch-pan-x gap-2 overflow-x-auto overscroll-x-contain px-3 py-1 [scrollbar-width:none] lg:px-4 [&::-webkit-scrollbar]:hidden"
      :style="{
        maskImage: `linear-gradient(to right, transparent 0, #000 ${fadeStart ? '2rem' : '0'}, #000 calc(100% - ${fadeEnd ? '2rem' : '0px'}), transparent 100%)`,
      }"
    >
      <button
        type="button"
        data-segment-chip
        class="harbor-segment-chip"
        :aria-pressed="activeId === null"
        @click="select(null)"
      >
        All chats
      </button>
      <ContextMenu v-for="segment in segments" :key="segment.id" :press-open-delay="500">
        <ContextMenuTrigger as-child
          ><button
            type="button"
            data-segment-chip
            class="harbor-segment-chip"
            :aria-pressed="activeId === segment.id"
            @click="select(segment.id)"
          >
            {{ segment.title
            }}<span
              v-if="unreadCounts[segment.id]"
              class="ml-1.5 inline-flex h-[1.125rem] min-w-[1.125rem] items-center justify-center rounded-full bg-harbor-accent px-1 text-[10px] font-semibold text-white"
              :aria-label="`${unreadCounts[segment.id]} unread`"
              >{{ countText(unreadCounts[segment.id]!) }}</span
            >
          </button></ContextMenuTrigger
        >
        <ContextMenuContent class="min-w-48"
          ><ContextMenuItem @select="emit('rename', segment)"><Pencil />Rename segment</ContextMenuItem
          ><ContextMenuSeparator /><ContextMenuItem variant="danger" @select="emit('delete', segment)"
            ><Trash2 />Delete segment</ContextMenuItem
          ></ContextMenuContent
        >
      </ContextMenu>
      <button
        type="button"
        data-segment-create
        class="harbor-segment-chip !px-2"
        aria-label="New segment"
        title="New segment"
        @click="emit('create')"
      >
        <Plus class="size-4" />
      </button>
    </div>
  </div>
</template>
