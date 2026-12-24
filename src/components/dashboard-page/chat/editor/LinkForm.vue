<script setup lang="ts">
import type { Editor } from '@tiptap/vue-3';
import { computed, nextTick, onMounted, ref } from 'vue';

import { Button } from '@/components/ui/button';
import { safeHref } from '@/lib/message-format';

// The address of a link on the selected text, or of a new link at the caret.
const props = defineProps<{ editor: Editor }>();
const emit = defineEmits<{ (event: 'done'): void }>();

const href = ref<string>(props.editor.getAttributes('link').href ?? '');
const input = ref<HTMLInputElement | null>(null);
onMounted(async () => {
  await nextTick();
  input.value?.focus({ preventScroll: true });
});

const target = computed(() => {
  const value = href.value.trim();
  if (!value || /\s/.test(value)) return null;
  return safeHref(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`);
});

function apply() {
  if (!target.value) return;
  // At once, not a frame later as the chain does, so no key typed right after is lost.
  props.editor.view.focus();
  const chain = props.editor.chain().focus();
  if (props.editor.state.selection.empty && !props.editor.isActive('link')) {
    // Nothing is selected, so the address is its own text.
    chain.insertContent({
      type: 'text',
      text: href.value.trim(),
      marks: [{ type: 'link', attrs: { href: target.value } }],
    });
  } else {
    chain.extendMarkRange('link').setLink({ href: target.value });
  }
  chain.run();
  emit('done');
}

function remove() {
  props.editor.chain().focus().extendMarkRange('link').unsetLink().run();
  emit('done');
}

function cancel() {
  props.editor.commands.focus();
  emit('done');
}
</script>

<template>
  <!-- Not a form: the composer's own form is around this menu on phones. -->
  <div class="space-y-2 p-1">
    <input
      ref="input"
      v-model="href"
      type="text"
      inputmode="url"
      autocapitalize="off"
      autocomplete="off"
      spellcheck="false"
      placeholder="Paste or type a link"
      aria-label="Link address"
      class="h-10 w-full rounded-full border border-harbor-line bg-transparent px-3.5 text-harbor-ink outline-none placeholder:text-harbor-muted"
      @keydown.enter.prevent.stop="apply"
      @keydown.esc.prevent.stop="cancel"
    />
    <div class="flex justify-end gap-1.5">
      <Button v-if="editor.isActive('link')" type="button" size="sm" variant="soft-danger" @click="remove">
        Remove
      </Button>
      <Button type="button" size="sm" variant="ghost" class="harbor-ghost-action rounded-full" @click="cancel">
        Cancel
      </Button>
      <Button type="button" size="sm" variant="soft-primary" :disabled="!target" @click="apply">Add link</Button>
    </div>
  </div>
</template>
