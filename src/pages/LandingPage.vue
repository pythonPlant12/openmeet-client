<script setup lang="ts">
import { ArrowRight, Check, Code2, HeartHandshake, Lightbulb, LockKeyhole, Sparkles } from 'lucide-vue-next';
import { motion } from 'motion-v';
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';

import CallPreviewSvg from '@/components/landing-page/CallPreviewSvg.vue';
import TheFooter from '@/components/layout/TheFooter.vue';
import SplitText from '@/components/marketing/SplitText.vue';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useMeetingNavigation } from '@/composables/useMeetingNavigation';

const { t } = useI18n();
const { createMeeting, joinMeeting: navigateToMeeting } = useMeetingNavigation();
const meetingCode = ref('');
const meetingCodeError = ref('');
const meetingCodeInput = ref<{ focus: () => void } | null>(null);
const titleWordIndex = ref(0);
const titleWordKeys = ['landing.titleWords.freely', 'landing.titleWords.privately', 'landing.titleWords.openly'];
const titleWord = computed(() => t(titleWordKeys[titleWordIndex.value]!));
const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const entranceInitial = prefersReducedMotion ? false : { opacity: 0 };
let titleWordTimer: ReturnType<typeof setInterval> | undefined;

const marketingPages = [
  {
    path: '/technologies',
    titleKey: 'nav.technologies.title',
    descriptionKey: 'nav.technologies.description',
    icon: Code2,
    accent: 'bg-harbor-accent-soft text-harbor-accent',
  },
  {
    path: '/idea',
    titleKey: 'nav.idea.title',
    descriptionKey: 'nav.idea.description',
    icon: Lightbulb,
    accent: 'bg-harbor-danger-soft text-harbor-danger',
  },
  {
    path: '/freedom',
    titleKey: 'nav.freedom.title',
    descriptionKey: 'nav.freedom.description',
    icon: HeartHandshake,
    accent: 'bg-harbor-hover text-harbor-ink-soft',
  },
];

function joinMeeting() {
  meetingCodeError.value = navigateToMeeting(meetingCode.value) ? '' : t('landing.invalidRoom');
}

function focusMeetingCodeOnDesktop() {
  if (!window.matchMedia('(min-width: 1024px)').matches) return;
  requestAnimationFrame(() => meetingCodeInput.value?.focus());
}

onMounted(() => {
  focusMeetingCodeOnDesktop();
  if (prefersReducedMotion) return;
  titleWordTimer = setInterval(() => {
    titleWordIndex.value = (titleWordIndex.value + 1) % titleWordKeys.length;
  }, 2400);
});

onUnmounted(() => {
  if (titleWordTimer) clearInterval(titleWordTimer);
});
</script>

<template>
  <div class="marketing-font overflow-hidden sm:-mt-[84px] bg-harbor-app text-harbor-ink">
    <main>
      <section class="relative bg-harbor-app px-5 pb-20 pt-24 sm:px-8 sm:pb-28 sm:pt-28 lg:px-12 lg:pb-32">
        <div
          class="pointer-events-none absolute left-[-12rem] top-20 h-96 w-96 rounded-full bg-harbor-accent-soft/70 blur-3xl"
        />
        <div
          class="pointer-events-none absolute right-[-8rem] top-[-5rem] h-80 w-80 rounded-full bg-harbor-danger-soft/60 blur-3xl"
        />

        <div class="relative mx-auto grid max-w-7xl items-center gap-14 lg:grid-cols-[0.88fr_1.12fr] lg:gap-12">
          <div class="max-w-2xl lg:pb-8">
            <motion.div
              :initial="entranceInitial"
              :animate="{ opacity: 1 }"
              :transition="{ duration: 0.5, delay: 0.05 }"
              class="inline-flex items-center gap-2 rounded-full bg-harbor-surface px-3 py-2 text-sm font-semibold text-harbor-accent shadow-harbor-soft"
            >
              <Sparkles class="size-4" />
              {{ t('landing.eyebrow') }}
            </motion.div>

            <motion.h1
              :initial="entranceInitial"
              :animate="{ opacity: 1 }"
              :transition="{ duration: 0.55, delay: 0.14 }"
              class="mt-7 max-w-xl text-balance text-5xl font-semibold leading-[0.98] tracking-[-0.055em] sm:text-6xl lg:text-7xl"
            >
              <span class="sr-only">{{ t('landing.title') }}</span>
              <span aria-hidden="true">
                {{ t('landing.titleLead') }}
                <span class="inline-flex min-w-[3.7em] text-harbor-accent">
                  <Transition name="word-swap" mode="out-in">
                    <span :key="titleWord">{{ titleWord }}.</span>
                  </Transition>
                </span>
                <br />
                {{ t('landing.titleTail') }}
              </span>
            </motion.h1>
            <SplitText
              as="p"
              :text="t('landing.description')"
              :delay="230"
              class="mt-6 max-w-lg text-pretty text-lg leading-8 text-harbor-muted sm:text-xl"
            />

            <motion.div
              :initial="entranceInitial"
              :animate="{ opacity: 1 }"
              :transition="{ duration: 0.5, delay: 0.32 }"
              class="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center"
            >
              <Button size="lg" variant="soft-primary" class="h-12 px-6 text-base" @click="createMeeting">
                {{ t('common.startMeeting') }}
                <ArrowRight class="size-4" />
              </Button>
              <RouterLink
                :to="{ hash: '#join' }"
                class="inline-flex h-12 items-center justify-center rounded-full px-5 text-sm font-semibold text-harbor-ink-soft transition-colors hover:bg-harbor-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-accent"
              >
                {{ t('landing.joinWithCode') }}
              </RouterLink>
            </motion.div>

            <motion.div
              :initial="entranceInitial"
              :animate="{ opacity: 1 }"
              :transition="{ duration: 0.5, delay: 0.41 }"
              class="mt-7 flex flex-wrap gap-x-5 gap-y-2 text-sm text-harbor-muted"
            >
              <span class="inline-flex items-center gap-1.5">
                <Check class="size-4 text-harbor-accent" />
                {{ t('landing.freeToUse') }}
              </span>
              <span class="inline-flex items-center gap-1.5">
                <Check class="size-4 text-harbor-accent" />
                {{ t('landing.openSource') }}
              </span>
              <span class="inline-flex items-center gap-1.5">
                <Check class="size-4 text-harbor-accent" />
                {{ t('landing.worksInBrowser') }}
              </span>
            </motion.div>
          </div>

          <motion.div
            :initial="entranceInitial"
            :animate="{ opacity: 1 }"
            :transition="{ duration: 0.65, delay: 0.2 }"
            class="relative mx-auto w-full max-w-2xl"
          >
            <div
              class="call-window relative overflow-hidden rounded-[2rem] bg-harbor-shade p-3 shadow-harbor-float sm:p-4"
            >
              <CallPreviewSvg :label="t('landing.participantAlt', { name: t('meeting.fallbackUser') })" />
            </div>

            <div
              class="float-note absolute -bottom-7 -left-3 hidden items-center gap-3 rounded-2xl bg-harbor-surface p-3 pr-5 shadow-harbor-float sm:flex"
            >
              <span
                class="flex size-10 items-center justify-center rounded-xl bg-harbor-accent-soft text-harbor-accent"
              >
                <LockKeyhole class="size-5" />
              </span>
              <span>
                <strong class="block text-sm">{{ t('landing.roomReady') }}</strong>
                <span class="text-xs text-harbor-muted">{{ t('landing.shareSecureLink') }}</span>
              </span>
            </div>
          </motion.div>
        </div>
      </section>

      <motion.section
        id="join"
        :initial="entranceInitial"
        :whileInView="{ opacity: 1 }"
        :inViewOptions="{ once: true, amount: 0.25 }"
        :transition="{ duration: 0.55 }"
        class="scroll-mt-24 px-5 py-14 sm:px-8 sm:py-16 lg:px-12"
      >
        <!-- A dark band in both appearances: the `dark` class gives everything inside it the dark Harbor tokens. -->
        <div
          class="dark mx-auto flex max-w-5xl flex-col items-center justify-between gap-6 rounded-[2rem] bg-harbor-surface px-6 py-7 text-harbor-ink sm:px-9 md:flex-row"
        >
          <div>
            <SplitText as="p" :text="t('landing.joinEyebrow')" class="text-sm font-semibold text-harbor-accent-hover" />
            <SplitText
              as="h2"
              :text="t('landing.joinTitle')"
              :delay="80"
              class="mt-1 text-2xl font-semibold tracking-[-0.03em]"
            />
          </div>
          <form class="relative flex w-full max-w-xl flex-col gap-2 sm:flex-row" @submit.prevent="joinMeeting">
            <Input
              ref="meetingCodeInput"
              v-model="meetingCode"
              :aria-label="t('landing.roomInputLabel')"
              :aria-invalid="!!meetingCodeError"
              :aria-describedby="meetingCodeError ? 'meeting-code-error' : undefined"
              :placeholder="t('landing.roomPlaceholder')"
              class="h-12 rounded-full border-harbor-line bg-harbor-app px-5 text-harbor-ink shadow-none placeholder:text-harbor-subtle focus-visible:ring-harbor-accent"
              @input="meetingCodeError = ''"
            />
            <Button
              type="submit"
              size="lg"
              :disabled="!meetingCode.trim()"
              class="h-12 shrink-0 rounded-full bg-harbor-accent px-6 text-white hover:bg-harbor-accent-deep"
            >
              {{ t('landing.joinRoom') }}
            </Button>
            <p
              v-if="meetingCodeError"
              id="meeting-code-error"
              role="alert"
              class="px-3 text-sm text-harbor-danger-strong sm:absolute sm:mt-14"
            >
              {{ meetingCodeError }}
            </p>
          </form>
        </div>
      </motion.section>

      <motion.section
        :initial="entranceInitial"
        :whileInView="{ opacity: 1 }"
        :inViewOptions="{ once: true, amount: 0.12 }"
        :transition="{ duration: 0.6 }"
        class="px-5 py-20 sm:px-8 sm:py-28 lg:px-12"
      >
        <div class="mx-auto max-w-7xl">
          <div class="max-w-3xl">
            <SplitText
              as="p"
              :text="t('landing.exploreEyebrow')"
              class="text-sm font-semibold uppercase tracking-[0.16em] text-harbor-accent"
            />
            <SplitText
              as="h2"
              :text="t('landing.exploreTitle')"
              :delay="80"
              class="mt-4 text-4xl font-semibold tracking-[-0.045em] sm:text-5xl"
            />
            <SplitText
              as="p"
              :text="t('landing.exploreDescription')"
              :delay="140"
              class="mt-5 text-lg leading-8 text-harbor-muted"
            />
          </div>

          <div class="mt-10 grid gap-4 md:grid-cols-3">
            <motion.div
              v-for="(page, index) in marketingPages"
              :key="page.path"
              :initial="entranceInitial"
              :whileInView="{ opacity: 1 }"
              :inViewOptions="{ once: true, amount: 0.25 }"
              :transition="{ duration: 0.45, delay: index * 0.1 }"
              :whileHover="prefersReducedMotion ? undefined : { scale: 1.015 }"
            >
              <RouterLink
                :to="page.path"
                class="group flex min-h-64 flex-col justify-between rounded-[2rem] border border-harbor-line bg-harbor-surface p-6 transition-[border-color,box-shadow] hover:border-harbor-accent/40 hover:shadow-harbor-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-accent"
              >
                <span :class="['flex size-12 items-center justify-center rounded-2xl', page.accent]">
                  <component :is="page.icon" class="size-6" />
                </span>
                <span class="mt-12">
                  <SplitText as="strong" :text="t(page.titleKey)" class="text-2xl font-semibold tracking-[-0.035em]" />
                  <SplitText
                    as="span"
                    :text="t(page.descriptionKey)"
                    :delay="80"
                    class="mt-3 block leading-7 text-harbor-muted"
                  />
                  <span class="mt-5 flex items-center gap-2 font-semibold text-harbor-accent">
                    {{ t(page.titleKey) }}
                    <ArrowRight class="size-4 transition-transform group-hover:translate-x-1" />
                  </span>
                </span>
              </RouterLink>
            </motion.div>
          </div>
        </div>
      </motion.section>

      <motion.section
        :initial="entranceInitial"
        :whileInView="{ opacity: 1 }"
        :inViewOptions="{ once: true, amount: 0.3 }"
        :transition="{ duration: 0.6 }"
        class="px-5 py-20 text-center sm:px-8 sm:py-28"
      >
        <div class="mx-auto max-w-3xl">
          <SplitText
            as="p"
            :text="t('landing.readyEyebrow')"
            class="text-sm font-semibold uppercase tracking-[0.16em] text-harbor-accent"
          />
          <SplitText
            as="h2"
            :text="t('landing.readyTitle')"
            :delay="80"
            class="mt-4 text-balance text-4xl font-semibold leading-tight tracking-[-0.045em] sm:text-6xl"
          />
          <Button size="lg" variant="soft-primary" class="mt-8 h-12 px-7 text-base" @click="createMeeting">
            {{ t('landing.startWithoutAccount') }}
            <ArrowRight class="size-4" />
          </Button>
        </div>
      </motion.section>
    </main>

    <TheFooter />
  </div>
</template>
