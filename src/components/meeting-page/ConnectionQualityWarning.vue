<script setup lang="ts">
import { AlertTriangle, ChevronDown } from 'lucide-vue-next';
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';

import { Expand } from '@/components/ui/expand';

// The poor-connection warning, in the form that fits where the call shows: `full` on the call screen and in its
// full screen view (a press shows the reason), `compact` in the popout window, and `dot` on the mini call. Every
// form shows while the call's connection is poor, from the same connection quality (see selectConnectionWarning).
const props = defineProps<{
  form: 'full' | 'compact' | 'dot';
  reason: string | null;
  packetLossPercent: number;
}>();
const { t } = useI18n();

const showsDetails = ref(false);
const label = computed(() =>
  props.reason ? t('meeting.poorConnectionWithReason', { reason: props.reason }) : t('meeting.poorConnection'),
);
</script>

<template>
  <button
    v-if="form === 'full'"
    type="button"
    class="rounded-xl border border-harbor-danger/25 bg-harbor-danger-soft px-4 py-3 text-left text-sm text-harbor-danger-strong shadow-lg"
    data-testid="connection-quality-warning"
    data-connection-warning="full"
    :aria-expanded="showsDetails"
    @click="showsDetails = !showsDetails"
  >
    <div class="flex items-center gap-3">
      <span class="rounded-full bg-harbor-surface/75 p-1.5 text-harbor-danger">
        <AlertTriangle class="h-4 w-4" />
      </span>
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-2">
          <span class="font-semibold text-harbor-danger-strong">{{ t('meeting.poorConnection') }}</span>
          <span class="rounded-full bg-harbor-danger px-2 py-0.5 text-xs font-medium text-white">
            {{ t('meeting.warning') }}
          </span>
        </div>
        <Expand :open="showsDetails">
          <p class="mt-1 text-xs text-harbor-danger-strong" data-connection-warning-details>
            {{ reason || t('meeting.mediaWarning') }}
            <span v-if="packetLossPercent > 0">
              {{ t('meeting.packetLoss', { percent: packetLossPercent }) }}
            </span>
          </p>
        </Expand>
      </div>
      <ChevronDown
        class="h-4 w-4 shrink-0 text-harbor-danger-strong transition-transform"
        :class="{ 'rotate-180': showsDetails }"
      />
    </div>
  </button>
  <span
    v-else-if="form === 'compact'"
    role="status"
    class="inline-flex max-w-full items-center gap-1.5 rounded-full border border-harbor-danger/25 bg-harbor-danger-soft px-2.5 py-1 text-xs font-semibold text-harbor-danger-strong shadow-lg"
    :title="label"
    data-connection-warning="compact"
  >
    <AlertTriangle class="size-3.5 shrink-0 text-harbor-danger" />
    <span class="truncate">{{ t('meeting.poorConnection') }}</span>
  </span>
  <span
    v-else
    role="status"
    class="block size-2.5 rounded-full bg-harbor-danger ring-2 ring-white/80"
    :aria-label="t('meeting.poorConnection')"
    :title="label"
    data-connection-warning="dot"
  />
</template>
