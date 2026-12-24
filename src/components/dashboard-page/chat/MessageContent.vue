<script setup lang="ts">
import { computed } from 'vue';

import { linkSearchText, parseMessage } from '@/lib/message-format';
import { findMeetingReferences, firstPreviewableLink, splitMessageLinks } from '@/lib/message-links';

import LinkPreviewCard from './LinkPreviewCard.vue';
import MeetingLinkCard from './MeetingLinkCard.vue';
import { FormattedMessage } from './formatted-message';

const props = defineProps<{ content: string; formatted?: boolean }>();

const doc = computed(() => (props.formatted ? parseMessage(props.content) : null));
const linkText = computed(() => (doc.value ? linkSearchText(doc.value) : props.content));

const segments = computed(() => splitMessageLinks(props.content));
const meetings = computed(() => findMeetingReferences(linkText.value));
const previewUrl = computed(() => firstPreviewableLink(linkText.value));
</script>

<template>
  <FormattedMessage v-if="doc" :doc="doc" />
  <p v-else class="whitespace-pre-wrap break-words leading-snug">
    <template v-for="(segment, index) in segments" :key="index"
      ><a
        v-if="segment.kind === 'link'"
        :href="segment.href"
        target="_blank"
        rel="noopener noreferrer nofollow"
        class="break-all text-harbor-accent underline decoration-harbor-accent/40 underline-offset-2"
        >{{ segment.text }}</a
      ><template v-else>{{ segment.text }}</template></template
    >
  </p>
  <MeetingLinkCard v-for="meeting in meetings" :key="meeting.roomRef" :reference="meeting" />
  <LinkPreviewCard v-if="previewUrl" :url="previewUrl" />
</template>
