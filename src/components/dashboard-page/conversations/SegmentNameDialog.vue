<script setup lang="ts">
import { ref, watch } from 'vue';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  HarborDialogContent,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LoadingRipple } from '@/components/ui/loading';

/** The same limit as the server's. */
const MAX_TITLE_LENGTH = 32;

// Names a new segment, or renames one. `chatName` is set when the new segment starts with that chat.
const props = defineProps<{
  open: boolean;
  mode: 'create' | 'rename';
  initialTitle?: string;
  chatName?: string;
  busy: boolean;
}>();
const emit = defineEmits<{
  (event: 'update:open', value: boolean): void;
  (event: 'submit', title: string): void;
}>();

const title = ref('');
watch(
  () => props.open,
  (open) => {
    if (open) title.value = props.initialTitle ?? '';
  },
  { immediate: true },
);

function submit() {
  const trimmed = title.value.trim();
  if (trimmed && !props.busy) emit('submit', trimmed);
}
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)"
    ><HarborDialogContent
      overlay-class="bg-harbor-shade/30 backdrop-blur-md"
      class="marketing-font w-[calc(100%-2rem)] max-w-md rounded-[1.75rem] border-harbor-line bg-harbor-surface p-6 text-harbor-ink shadow-[0_24px_70px_rgba(16,47,53,0.18)] sm:w-full"
      ><DialogHeader
        ><DialogTitle>{{ mode === 'create' ? 'New segment' : 'Rename segment' }}</DialogTitle
        ><DialogDescription class="text-harbor-muted">{{
          mode === 'rename'
            ? 'Only you see your segments.'
            : chatName
              ? `${chatName} goes into the new segment. Only you see your segments.`
              : 'Group the chats you choose under one chip above your chat list. Only you see it.'
        }}</DialogDescription></DialogHeader
      >
      <form class="space-y-4" @submit.prevent="submit">
        <div class="space-y-2">
          <Label for="segment-title">Name</Label
          ><Input
            id="segment-title"
            v-model="title"
            required
            autofocus
            autocomplete="off"
            :maxlength="MAX_TITLE_LENGTH"
            placeholder="For example, Work"
            :disabled="busy"
            class="h-11 rounded-xl border-harbor-line bg-harbor-surface focus-visible:ring-0"
          />
        </div>
        <DialogFooter
          ><Button type="button" variant="pill" size="pill" :disabled="busy" @click="emit('update:open', false)"
            >Cancel</Button
          ><Button type="submit" variant="pill-accent" size="pill" :disabled="busy || !title.trim()"
            ><LoadingRipple v-if="busy" size="sm" />{{ mode === 'create' ? 'Create' : 'Save' }}</Button
          ></DialogFooter
        >
      </form></HarborDialogContent
    ></Dialog
  >
</template>
