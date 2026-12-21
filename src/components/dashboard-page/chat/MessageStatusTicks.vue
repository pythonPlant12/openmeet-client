<script setup lang="ts">
import { Check, CheckCheck, CircleAlert, Clock3 } from 'lucide-vue-next';

import type { MessageStatus } from './message-status';

defineProps<{ status: MessageStatus }>();

const LABELS: Record<MessageStatus, string> = {
  sending: 'Sending',
  sent: 'Sent',
  delivered: 'Delivered',
  read: 'Read',
  failed: 'Not sent',
};
</script>

<template>
  <!-- The one place that draws a message status, on every message type: a clock, one tick, two grey ticks, two
       teal ticks, or a red "!". -->
  <span
    data-message-status
    :data-status="status"
    role="img"
    :aria-label="LABELS[status]"
    :title="LABELS[status]"
    class="inline-flex shrink-0 items-center"
    :class="status === 'read' ? 'text-harbor-accent' : status === 'failed' ? 'text-harbor-danger' : 'text-harbor-muted'"
  >
    <Clock3 v-if="status === 'sending'" class="size-3" :stroke-width="2.25" />
    <Check v-else-if="status === 'sent'" class="size-3.5" :stroke-width="2.25" />
    <CircleAlert v-else-if="status === 'failed'" class="size-3.5" :stroke-width="2.25" />
    <CheckCheck v-else class="size-3.5" :stroke-width="2.25" />
  </span>
</template>
