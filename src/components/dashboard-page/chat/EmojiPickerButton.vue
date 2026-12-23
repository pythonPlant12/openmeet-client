<script setup lang="ts">
import { Database, Picker } from 'emoji-picker-element';
import emojiDataUrl from 'emoji-picker-element-data/en/emojibase/data.json?url';
import { Smile } from 'lucide-vue-next';
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui';
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';

import { Button } from '@/components/ui/button';
import { LoadingRipple } from '@/components/ui/loading';
import { useOverlayFocusReturn } from '@/lib/overlay-focus';

defineProps<{
  prefersReducedMotion: boolean;
  disabled?: boolean;
}>();

const emit = defineEmits<{ (event: 'pick', emoji: string): void }>();
const mount = ref<HTMLElement | null>(null);
const isOpen = ref(false);
const isLoading = ref(false);
const error = ref('');
let picker: Picker | null = null;
let database: Database | null = null;
let loadPromise: Promise<void> | null = null;

function insertEmoji(event: CustomEvent<{ unicode?: string }>) {
  const emoji = event.detail.unicode;
  // The picker stays open for several picks.
  if (emoji) emit('pick', emoji);
}

async function ensurePicker() {
  if (!mount.value) return;
  if (picker) {
    if (picker.parentElement !== mount.value) mount.value.append(picker);
    return;
  }
  if (loadPromise) return loadPromise;

  isLoading.value = true;
  error.value = '';
  loadPromise = (async () => {
    try {
      database ??= new Database({ dataSource: emojiDataUrl, locale: 'en' });
      await database.ready();
      if (!mount.value) return;

      picker = new Picker({ dataSource: emojiDataUrl, locale: 'en' });
      picker.addEventListener('emoji-click', insertEmoji);
      mount.value.append(picker);
    } catch (cause) {
      console.error('[EmojiPickerButton] Failed to load emoji picker:', cause);
      error.value = 'Emoji data could not load. Check storage access, then retry.';
      await database
        ?.close()
        .catch((closeError) => console.error('[EmojiPickerButton] Failed to close emoji database:', closeError));
      database = null;
    } finally {
      isLoading.value = false;
      loadPromise = null;
    }
  })();

  return loadPromise;
}

watch(isOpen, (open) => {
  if (open) void nextTick(ensurePicker);
});

onBeforeUnmount(() => {
  picker?.removeEventListener('emoji-click', insertEmoji);
  picker?.remove();
  void database?.close().catch((cause) => console.error('[EmojiPickerButton] Failed to close emoji database:', cause));
});

// Focus returns to the emoji button only for keyboard users; see lib/overlay-focus.ts.
const focusReturn = useOverlayFocusReturn();
</script>

<template>
  <!-- A portalled popover, like the app's menus: it stays on top of everything and inside the viewport. -->
  <PopoverRoot v-model:open="isOpen">
    <PopoverTrigger as-child>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        class="harbor-ghost-action size-[2.625rem] shrink-0 rounded-full text-harbor-icon [&_svg]:size-[1.375rem]"
        :class="{ 'bg-harbor-hover !text-harbor-ink': isOpen }"
        aria-label="Choose emoji"
        title="Choose emoji"
        :disabled="disabled"
      >
        <Smile class="size-5" />
      </Button>
    </PopoverTrigger>
    <PopoverPortal>
      <!-- Picking an emoji focuses the composer on pointer devices; that must not close the picker. -->
      <PopoverContent
        side="top"
        align="end"
        :side-offset="8"
        :collision-padding="12"
        class="z-[2000] flex max-h-[var(--reka-popover-content-available-height)] w-[min(22rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl bg-harbor-surface p-1 shadow-harbor-raised focus:outline-none"
        :class="
          prefersReducedMotion
            ? ''
            : 'origin-[var(--reka-popover-content-transform-origin)] data-[state=closed]:animate-out data-[state=open]:animate-in data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=open]:duration-200 data-[state=closed]:duration-150'
        "
        @open-auto-focus.prevent="focusReturn.onOpenAutoFocus"
        @close-auto-focus="focusReturn.onCloseAutoFocus"
        @focus-outside.prevent
      >
        <div v-if="isLoading" class="flex min-h-64 items-center justify-center">
          <LoadingRipple class="size-6 text-harbor-accent" />
        </div>
        <div v-else-if="error" class="flex min-h-48 flex-col items-center justify-center gap-3 px-5 text-center">
          <p class="text-sm leading-5 text-harbor-danger-strong">{{ error }}</p>
          <Button
            type="button"
            variant="outline"
            class="rounded-full border-harbor-line bg-harbor-surface text-harbor-ink-soft"
            @click="ensurePicker"
          >
            Retry
          </Button>
        </div>
        <div
          ref="mount"
          data-emoji-picker-mount
          class="max-h-[min(26rem,55dvh)] min-h-0 flex-1 overflow-y-auto [&>emoji-picker]:w-full"
          :class="{ hidden: isLoading || error }"
        />
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>

<!-- Not scoped: the picker element is created in script. It reads its colours from these properties, so they follow the
     app's appearance rather than the device's. -->
<style>
[data-emoji-picker-mount] emoji-picker {
  --border-size: 0;
  --background: rgb(var(--harbor-surface));
  --border-color: rgb(var(--harbor-line));
  --indicator-color: rgb(var(--harbor-accent));
  --input-border-color: rgb(var(--harbor-line));
  --input-border-radius: 999px;
  --input-padding: 0.25rem 0.75rem;
  --input-font-color: rgb(var(--harbor-ink));
  --input-placeholder-color: rgb(var(--harbor-muted));
  --outline-color: rgb(var(--harbor-subtle));
  --category-font-color: rgb(var(--harbor-ink));
  --button-hover-background: rgb(var(--harbor-hover));
  --button-active-background: rgb(var(--harbor-line));
}
</style>
