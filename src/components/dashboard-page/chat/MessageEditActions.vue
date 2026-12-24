<script setup lang="ts">
import { Button } from '@/components/ui/button';

// Cancel and Save for a message being edited, the same in its bubble and in the window-sized editor.
defineProps<{ saving: boolean; canSave: boolean }>();
const emit = defineEmits<{ (event: 'cancel'): void; (event: 'save'): void }>();
</script>

<template>
  <Button type="button" variant="pill" size="pill" class="!h-9 px-4" :disabled="saving" @click="emit('cancel')"
    >Cancel</Button
  >
  <Button
    type="button"
    variant="pill-accent"
    size="pill"
    class="!h-9 px-4"
    :disabled="!canSave"
    :aria-busy="saving"
    @click="emit('save')"
    >Save</Button
  >
</template>
