<script setup lang="ts">
import {
  MaximizeAnimated,
  MicAnimated,
  MicOffAnimated,
  MinimizeAnimated,
  PinAnimated,
  PinOffAnimated,
  Volume2Animated,
  VolumeOffAnimated,
} from '@respeak/lucide-motion-vue';
import { Eye, EyeOff } from 'lucide-vue-next';
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';

import { ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import LiquidMenuIcon from '@/components/ui/liquid-menu/LiquidMenuIcon.vue';
import { useParticipantAudio } from '@/composables/useParticipantAudio';
import type { Participant } from '@/xstate/machines/webrtc/types';

import MeetingInputVolume from './MeetingInputVolume.vue';
import OwnMicrophoneVolume from './OwnMicrophoneVolume.vue';
import OwnSendQualityMenu from './OwnSendQualityMenu.vue';
import ReceiveQualityMenuItems from './ReceiveQualityMenuItems.vue';

// A tile's menu, from its name tag (a dropdown) or from a right-click or long-press on the tile (`context`): pin,
// full screen, the name, and sound. Your own tile sets your microphone; another person's tile sets how you hear
// them, mutes their microphone for everyone, and sets the video quality you receive of them. Your own camera and
// screen share tiles also set what you send. Items that mute are red; those that unmute are not.
const props = defineProps<{
  participant: Participant;
  context?: boolean;
  isExpanded: boolean;
  isFullscreen: boolean;
  nameToggle: boolean;
  showNameTag: boolean;
}>();
const emit = defineEmits<{
  (e: 'togglePin'): void;
  (e: 'toggleFullscreen'): void;
  (e: 'toggleName'): void;
  (e: 'toggleMicrophone'): void;
  (e: 'muteForEveryone'): void;
}>();
const { t } = useI18n();
const { audioOf, canAdjustVolume, setVolume, toggleMuted } = useParticipantAudio();

const MenuItem = computed(() => (props.context ? ContextMenuItem : DropdownMenuItem));
const MenuSeparator = computed(() => (props.context ? ContextMenuSeparator : DropdownMenuSeparator));
const isScreen = computed(() => !!props.participant.screenShareOf);
const audio = computed(() => audioOf(props.participant.id));
const volumePercent = computed(() => Math.round(audio.value.volume * 100));
const showsMicrophone = computed(() => props.participant.isLocal && !isScreen.value);

// Sound toggles keep the menu open, so the new icon plays its animation on a phone too and the volume stays at hand.
const toggled = ref<'microphone' | 'listening' | null>(null);
function toggleInPlace(event: Event, item: 'microphone' | 'listening') {
  event.preventDefault();
  toggled.value = item;
  if (item === 'microphone') emit('toggleMicrophone');
  else toggleMuted(props.participant.id);
}
</script>

<template>
  <component :is="MenuItem" @select="emit('togglePin')">
    <LiquidMenuIcon v-if="isExpanded" :animated="PinOffAnimated" />
    <LiquidMenuIcon v-else :animated="PinAnimated" />
    <span class="min-w-0 flex-1 truncate">{{
      t(isExpanded ? 'meeting.participant.unpin' : 'meeting.participant.pin', { name: participant.name })
    }}</span>
  </component>
  <component :is="MenuItem" @select="emit('toggleFullscreen')">
    <LiquidMenuIcon v-if="isFullscreen" :animated="MinimizeAnimated" />
    <LiquidMenuIcon v-else :animated="MaximizeAnimated" />
    {{ t(isFullscreen ? 'meeting.actions.exitFullscreen' : 'meeting.actions.fullscreen') }}
  </component>
  <component :is="MenuItem" v-if="nameToggle" @select="emit('toggleName')">
    <LiquidMenuIcon :fallback="showNameTag ? EyeOff : Eye" />
    {{ t(showNameTag ? 'meeting.participant.hideName' : 'meeting.participant.showName') }}
  </component>

  <template v-if="showsMicrophone">
    <component :is="MenuSeparator" />
    <OwnMicrophoneVolume />
    <component
      :is="MenuItem"
      :variant="participant.audioEnabled ? 'danger' : 'default'"
      data-participant-microphone
      @select="toggleInPlace($event, 'microphone')"
    >
      <LiquidMenuIcon
        :key="String(participant.audioEnabled)"
        :animated="participant.audioEnabled ? MicOffAnimated : MicAnimated"
        :play="toggled === 'microphone'"
      />
      {{ t(participant.audioEnabled ? 'meeting.controls.mute' : 'meeting.controls.unmute') }}
    </component>
  </template>

  <template v-else-if="!participant.isLocal">
    <component :is="MenuSeparator" />
    <MeetingInputVolume
      v-if="canAdjustVolume()"
      :label="t('meeting.participant.volume')"
      :volume-percent="volumePercent"
      @change="setVolume(participant.id, $event / 100)"
    />
    <component
      :is="MenuItem"
      :variant="audio.muted ? 'default' : 'danger'"
      data-participant-listening
      @select="toggleInPlace($event, 'listening')"
    >
      <LiquidMenuIcon
        :key="String(audio.muted)"
        :animated="audio.muted ? Volume2Animated : VolumeOffAnimated"
        :play="toggled === 'listening'"
      />
      {{ t(audio.muted ? 'meeting.participant.unmuteForMe' : 'meeting.participant.muteForMe') }}
    </component>
    <component
      :is="MenuItem"
      v-if="!isScreen && participant.audioEnabled"
      variant="danger"
      data-participant-mute-everyone
      @select="emit('muteForEveryone')"
    >
      <LiquidMenuIcon :animated="MicOffAnimated" />
      {{ t('meeting.participant.muteForEveryone') }}
    </component>
  </template>

  <template v-if="participant.isLocal">
    <component :is="MenuSeparator" />
    <OwnSendQualityMenu :context="context" :screen="isScreen" />
  </template>
  <ReceiveQualityMenuItems v-else :participant="participant" :context="context" />
</template>
