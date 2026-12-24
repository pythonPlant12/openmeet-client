<script setup lang="ts">
import { Check } from 'lucide-vue-next';
import { computed, nextTick, ref, watch } from 'vue';

import { SearchPill } from '@/components/ui/search-pill';

import { type CommandGroup, type MessageCommand, findCommands } from './commands';

// A search field over a list of commands. The keyboard works from the search field, and from the message field when
// it passes its keys on.
const props = defineProps<{
  groups: CommandGroup[];
  label: string;
  /** The name of the command that describes the text now. */
  current?: string;
}>();
const emit = defineEmits<{ (event: 'select', command: MessageCommand): void }>();
const query = defineModel<string>('query', { default: '' });

const search = ref<{ focus: (options?: FocusOptions) => void } | null>(null);
const list = ref<HTMLElement | null>(null);
const selected = ref(0);

const found = computed<CommandGroup[]>(() =>
  query.value.trim() ? [{ label: '', commands: findCommands(props.groups, query.value) }] : props.groups,
);
const commands = computed(() => found.value.flatMap((group) => group.commands));
const optionId = (command?: MessageCommand) => (command ? `chat-command-option-${command.name}` : undefined);
const activeOption = computed(() => optionId(commands.value[selected.value]));

watch(query, () => (selected.value = 0));
async function move(to: number) {
  selected.value = to;
  await nextTick();
  list.value?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
}

/** Moves through the list or chooses from it. Returns whether the key was for the list. */
function handleKey(event: KeyboardEvent) {
  const count = commands.value.length;
  if (event.isComposing || !count) return false;
  if (event.key === 'ArrowDown') void move((selected.value + 1) % count);
  else if (event.key === 'ArrowUp') void move((selected.value - 1 + count) % count);
  else if (event.key === 'Enter' || event.key === 'Tab') emit('select', commands.value[selected.value]!);
  else return false;
  event.preventDefault();
  event.stopPropagation();
  return true;
}

function handleSearchKey(event: KeyboardEvent) {
  // Without a match Enter does nothing, rather than sending the message.
  if (!handleKey(event) && event.key === 'Enter') event.preventDefault();
}

defineExpose({ handleKey, activeOption, focusSearch: () => search.value?.focus({ preventScroll: true }) });
</script>

<template>
  <div class="flex min-h-0 flex-col">
    <SearchPill
      ref="search"
      v-model="query"
      :label="label"
      clear-label="Clear the search"
      class="m-1 mb-2 shrink-0"
      @keydown="handleSearchKey"
    />
    <div
      id="chat-command-menu"
      ref="list"
      data-chat-command-menu
      role="listbox"
      :aria-label="label"
      class="min-h-0 flex-1 overflow-y-auto overscroll-contain"
    >
      <div v-for="group in found" :key="group.label" role="group" :aria-label="group.label || undefined">
        <p v-if="group.label && found.length > 1" class="px-2.5 pb-1 pt-2 text-xs font-semibold text-harbor-muted">
          {{ group.label }}
        </p>
        <button
          v-for="command in group.commands"
          :id="optionId(command)"
          :key="command.name"
          type="button"
          role="option"
          tabindex="-1"
          :data-command="command.name"
          :aria-selected="commands[selected] === command"
          class="flex min-h-10 w-full items-center gap-2.5 rounded-xl px-2.5 text-left text-sm text-harbor-ink"
          :class="{ 'bg-harbor-hover': commands[selected] === command }"
          @mousedown.prevent
          @pointermove="selected = commands.indexOf(command)"
          @click="emit('select', command)"
        >
          <component :is="command.icon" class="size-4 shrink-0 text-harbor-icon" />
          <span class="min-w-0 flex-1 truncate font-medium">{{ command.label }}</span>
          <Check v-if="command.name === current" class="size-4 shrink-0 text-harbor-accent" />
          <span class="shrink-0 text-xs text-harbor-muted">/{{ command.name }}</span>
        </button>
      </div>
      <p v-if="!commands.length" class="px-2.5 py-2 text-sm text-harbor-muted">No commands found.</p>
    </div>
  </div>
</template>
