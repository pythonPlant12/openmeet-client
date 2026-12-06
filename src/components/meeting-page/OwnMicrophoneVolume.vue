<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue';

import { useMeetingMediaSettings } from '@/composables/useMeetingMediaSettings';

import MeetingInputVolume from './MeetingInputVolume.vue';

// Your microphone's input volume and live level in your own tile's menu; the meter runs while the menu is open.
const { inputVolume, inputLevel, refresh, changeInputVolume, startLevelMeter, stopLevelMeter } =
  useMeetingMediaSettings('audio');
const volumePercent = computed(() => Math.round(inputVolume.value * 100));
const levelPercent = computed(() => Math.round(inputLevel.value * 100));

onMounted(() => {
  void refresh();
  void startLevelMeter();
});
onBeforeUnmount(stopLevelMeter);
</script>

<template>
  <MeetingInputVolume
    :volume-percent="volumePercent"
    :level-percent="levelPercent"
    @change="changeInputVolume($event / 100)"
  />
</template>
