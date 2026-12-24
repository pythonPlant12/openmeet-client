<script setup lang="ts">
import { NodeViewContent, NodeViewWrapper, nodeViewProps } from '@tiptap/vue-3';
import { Check, ChevronDown } from 'lucide-vue-next';
import { computed } from 'vue';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { CODE_LANGUAGES, detectLanguage, findLanguage } from '@/lib/code-highlight';

const props = defineProps(nodeViewProps);

const chosen = computed(() => findLanguage(props.node.attrs.language));
// Without a choice, the label follows the detection, so the sender sees what readers will get.
const language = computed(() => chosen.value ?? findLanguage(detectLanguage(props.node.textContent) ?? 'plaintext')!);

function choose(id: string | null) {
  props.updateAttributes({ language: id });
  props.editor.commands.focus();
}
</script>

<template>
  <NodeViewWrapper class="harbor-code my-1 overflow-hidden rounded-xl" data-no-swipe>
    <div contenteditable="false" class="flex select-none px-1 pt-1">
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <button
            type="button"
            data-code-language
            class="harbor-ghost-action inline-flex min-h-7 items-center gap-1 rounded-full px-2 text-[0.6875rem] text-harbor-muted"
            :aria-label="`Code language: ${language.name}`"
          >
            {{ language.name }}<ChevronDown class="size-3" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" class="max-h-72">
          <DropdownMenuItem @select="choose(null)">
            <Check :class="{ invisible: chosen }" />Detect automatically
          </DropdownMenuItem>
          <DropdownMenuItem v-for="option in CODE_LANGUAGES" :key="option.id" @select="choose(option.id)">
            <Check :class="{ invisible: chosen?.id !== option.id }" />{{ option.name }}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
    <pre
      class="overflow-x-auto px-3 pb-2.5 pt-0.5"
      spellcheck="false"
      autocapitalize="off"
      autocorrect="off"
    ><NodeViewContent as="code" class="!whitespace-pre" /></pre>
  </NodeViewWrapper>
</template>
