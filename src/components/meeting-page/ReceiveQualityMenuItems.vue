<script setup lang="ts">
import { Check, SignalHigh, SignalLow, SignalMedium, Sparkles, VideoOff } from 'lucide-vue-next';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

import { ContextMenuItem, ContextMenuLabel, ContextMenuSeparator } from '@/components/ui/context-menu';
import { DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import LiquidMenuIcon from '@/components/ui/liquid-menu/LiquidMenuIcon.vue';
import { useReceiveQuality } from '@/composables/useReceiveQuality';
import { receiveQualityOptions } from '@/lib/receive-quality';
import type { Participant } from '@/xstate/machines/webrtc/types';

// The video you receive of another person's camera or screen share: Auto (the default, which follows the tile's size
// and your connection), one of the layers its sender publishes, each with its real height, or none. Only what you
// receive changes.
const props = defineProps<{ participant: Participant; context?: boolean }>();
const { t } = useI18n();
const { canChoose, qualityOf, autoLayerOf, setQuality, topHeightOf } = useReceiveQuality();

const MenuItem = computed(() => (props.context ? ContextMenuItem : DropdownMenuItem));
const MenuLabel = computed(() => (props.context ? ContextMenuLabel : DropdownMenuLabel));
const MenuSeparator = computed(() => (props.context ? ContextMenuSeparator : DropdownMenuSeparator));
const ICONS = { auto: Sparkles, high: SignalHigh, medium: SignalMedium, low: SignalLow, off: VideoOff };
const quality = computed(() => qualityOf(props.participant.id));
const options = computed(() =>
  receiveQualityOptions(
    props.participant.screenShareOf ? 'screen' : 'camera',
    topHeightOf(props.participant.id),
    autoLayerOf(props.participant.id),
  ),
);
</script>

<template>
  <template v-if="canChoose">
    <component :is="MenuSeparator" />
    <component :is="MenuLabel">{{ t('meeting.receiveQuality.title') }}</component>
    <component
      :is="MenuItem"
      v-for="option in options"
      :key="option.value"
      role="menuitemradio"
      :aria-checked="quality === option.value"
      :data-receive-quality="option.value"
      @select="setQuality(participant.id, option.value)"
    >
      <LiquidMenuIcon :fallback="ICONS[option.value]" />
      <span class="min-w-0 flex-1 truncate"
        >{{ t(`meeting.receiveQuality.${option.value}`)
        }}<span v-if="option.height" class="font-normal text-harbor-muted"> · {{ option.height }}p</span></span
      >
      <Check v-if="quality === option.value" class="size-4 text-harbor-ink" aria-hidden="true" />
    </component>
  </template>
</template>
