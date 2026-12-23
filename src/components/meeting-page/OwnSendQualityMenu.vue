<script setup lang="ts">
import { GaugeAnimated } from '@respeak/lucide-motion-vue';
import { computed, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';

import { ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger } from '@/components/ui/context-menu';
import { DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from '@/components/ui/dropdown-menu';
import LiquidMenuIcon from '@/components/ui/liquid-menu/LiquidMenuIcon.vue';
import { useMeetingMediaSettings } from '@/composables/useMeetingMediaSettings';
import { useScreenShare } from '@/composables/useScreenShare';
import { qualityMenuLabel } from '@/lib/video-quality';
import type { VideoQuality } from '@/services/video-quality';

import MeetingQualityOptions from './MeetingQualityOptions.vue';

// Your own tile's send quality: the camera's for your camera tile, the screen share's for your share. It is the same
// setting as in the camera button's and the screen share button's menus, so a choice in one shows in the other.
const props = defineProps<{
  /** Opened from a right-click or long-press on the tile, rather than from the name tag. */
  context?: boolean;
  screen?: boolean;
}>();
const { t } = useI18n();
const camera = useMeetingMediaSettings('video');
const screenShare = useScreenShare();

const Sub = computed(() => (props.context ? ContextMenuSub : DropdownMenuSub));
const SubTrigger = computed(() => (props.context ? ContextMenuSubTrigger : DropdownMenuSubTrigger));
const SubContent = computed(() => (props.context ? ContextMenuSubContent : DropdownMenuSubContent));
const quality = computed(() => (props.screen ? screenShare.quality.value : camera.quality.value));
const sentHeight = computed(() => (props.screen ? screenShare.sentHeight.value : camera.sentHeight.value));
const label = computed(() => qualityMenuLabel(quality.value, sentHeight.value));

function select(value: VideoQuality) {
  if (props.screen) void screenShare.setQuality(value);
  else void camera.changeQuality(value);
}

// The menu mounts as it opens, so this reads the height auto quality sends right now.
onMounted(() => {
  if (!props.screen) void camera.refresh();
});
</script>

<template>
  <component :is="Sub">
    <component :is="SubTrigger" data-tile-send-quality>
      <LiquidMenuIcon :animated="GaugeAnimated" />{{ t('meeting.controls.quality') }}
      <span class="ml-auto truncate pl-2 text-xs font-normal text-harbor-muted">{{ label }}</span>
    </component>
    <component :is="SubContent" class="meeting-menu marketing-font w-64">
      <MeetingQualityOptions
        :quality="quality"
        :disabled="!screen && camera.busy.value"
        :sent-height="sentHeight"
        :screen="screen"
        @select="select"
      />
    </component>
  </component>
</template>
