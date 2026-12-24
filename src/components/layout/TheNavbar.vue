<script setup lang="ts">
import {
  ArrowRightAnimated,
  CodeAnimated,
  HeartHandshakeAnimated,
  LightbulbAnimated,
  LogInAnimated,
  LogOutAnimated,
  MessageSquareAnimated,
  PhoneAnimated,
  UsersRoundAnimated,
} from '@respeak/lucide-motion-vue';
import { useMediaQuery, useTimeoutFn } from '@vueuse/core';
import {
  Check,
  ChevronDown,
  ChevronRight,
  CircleUserRound,
  Container,
  Copy,
  Github,
  LogOut,
  Menu,
  Phone,
  ServerCog,
  Settings,
  ShieldCheck,
  SunMoon,
  X,
} from 'lucide-vue-next';
import { AnimatePresence, motion } from 'motion-v';
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink, useRoute, useRouter } from 'vue-router';

import logoUrl from '@/assets/logo.svg';
import AccountMenuContent from '@/components/layout/AccountMenuContent.vue';
import AppearanceIcon from '@/components/layout/AppearanceIcon.vue';
import AppearanceToggle from '@/components/layout/AppearanceToggle.vue';
import LiquidTabBar, { type LiquidTab } from '@/components/layout/LiquidTabBar.vue';
import { Button } from '@/components/ui/button';
import { Dialog, DialogTitle, HarborDialogContent } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import LiquidMenuIcon from '@/components/ui/liquid-menu/LiquidMenuIcon.vue';
import { LoadingRipple } from '@/components/ui/loading';
import { APP_APPEARANCES, type AppAppearance, useAppearance } from '@/composables/useAppearance';
import { useAuth } from '@/composables/useAuth';
import { useMeetingNavigation } from '@/composables/useMeetingNavigation';
import { useOwnProfile } from '@/composables/useOwnProfile';
import { useBranding } from '@/config/branding.config';
import { USER_STATUS_OPTIONS } from '@/config/user-status.config';
import { swallowNextClick } from '@/lib/swallow-next-click';
import type { DashboardPanelState } from '@/pages/dashboard-group-state';
import { playHaptic } from '@/services/haptics';
import type { UserStatus } from '@/services/social-api';
import { AuthEventType } from '@/xstate/machines/auth/types';

const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const branding = useBranding();
const { createMeeting } = useMeetingNavigation();
const {
  state,
  currentUser,
  isAuthenticating,
  isRegistering,
  isCheckingSession,
  isAuthenticated,
  hasRegisterError,
  send,
} = useAuth();
// Account menus lead with the person's name, above their @nickname.
const accountName = computed(() => currentUser.value?.name?.trim() || t('nav.accountInformation'));

const mobileMenuOpen = ref(false);
const mobileMenuExpanded = ref(false);
const mobileMenuIconOpen = ref(false);
const isClosingMobileMenu = ref(false);
const activeDesktopMenu = ref<DesktopMenu | null>(null);
// The drop stays on Account while its menu is open, like the marketing menus.
const isAccountMenuOpen = ref(false);
const isDesktop = useMediaQuery('(min-width: 1280px)');
const isMobile = useMediaQuery('(max-width: 639px)');
const supportsHover = useMediaQuery('(hover: hover) and (pointer: fine)');
const prefersReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
const navCapsuleRef = ref<HTMLElement | null>(null);
const navContentRef = ref<HTMLElement | null>(null);
const mobileMenuShellRef = ref<HTMLElement | null>(null);
const mobileMenuHeight = ref<number>();
const mobileScrollAreaRef = ref<HTMLElement | null>(null);
const mobileAccountActionsRef = ref<HTMLElement | null>(null);
const closingMobileMenuIsContentSized = ref(false);
const { avatarUrl, nickname, ownStatus, ownStatusOption, isNicknameCopied, setOwnStatus, copyNickname } =
  useOwnProfile();
const isMobileStatusOpen = ref(false);
// The phone account sheet's Appearance row expands its three choices like the status row.
const { appAppearance, setAppAppearance } = useAppearance();
const isSheetAppearanceOpen = ref(false);
const mobileStatusRef = ref<HTMLElement | null>(null);
// The phone account sheet has its own status row, which shares the open state.
const sheetStatusRef = ref<HTMLElement | null>(null);
// The expanded status picker collapses (with its usual animation) on any press outside it.
const closeMobileStatusOnOutsidePress = (event: PointerEvent) => {
  const target = event.target as Node;
  if (!isMobileStatusOpen.value || mobileStatusRef.value?.contains(target) || sheetStatusRef.value?.contains(target))
    return;
  isMobileStatusOpen.value = false;
};
const isMeetingChatOpen = ref(false);
// A meeting in full screen shows only its media, so the navbar steps aside until it ends.
const isMeetingFullscreen = ref(false);
// The call screen draws its own top and bottom bars, so the navbar steps aside for it too.
const isMeetingCallChrome = ref(false);
const isHiddenForMeeting = computed(
  () => isMeetingFullscreen.value || (isMeetingPage.value && isMeetingCallChrome.value),
);
const isDashboardChatOpen = ref(false);
const dashboardPanel = ref<DashboardPanelState>(null);
const isLandingPage = computed(() => route.meta.showMarketingNav === true);
const isMeetingPage = computed(() => route.name === 'meeting');
const isDashboardPage = computed(() => route.meta.workspace === true);
// In a meeting the account button sits 12px above the centered control bar; elsewhere the account sheet opens
// 12px above the workspace tabs. Both bars scale with the screen, so the offsets read their size variables.
const mobileNavBottomClass = computed(() =>
  isMeetingPage.value
    ? 'bottom-[calc(var(--meeting-control-size)+2.5rem)]'
    : showWorkspaceTabs.value
      ? 'bottom-[calc(var(--liquid-bar-bottom)+var(--liquid-bar-height)+12px)]'
      : isDashboardPage.value
        ? 'bottom-4'
        : 'bottom-6',
);
const hasContentSizedMobileMenu = computed(() => isAuthenticated.value);
const activeMobileMenuIsContentSized = computed(() =>
  isClosingMobileMenu.value ? closingMobileMenuIsContentSized.value : hasContentSizedMobileMenu.value,
);
const homePath = computed(() => (isAuthenticated.value ? '/dashboard' : '/'));
// Signed-in people get workspace tabs everywhere except inside a meeting, where leaving needs Quit meeting.
// Phones show them as a bottom bar; wider screens show them as the whole top navigation.
const showWorkspaceTabs = computed(() => isAuthenticated.value && !isCheckingSession.value && !isMeetingPage.value);
const hasCompactWorkspaceTabs = useMediaQuery('(max-width: 767px)');
const workspaceTabs = computed<LiquidTab[]>(() => [
  {
    key: 'messages',
    label: t('nav.chats'),
    icon: MessageSquareAnimated,
    to: { path: '/dashboard', query: { panel: 'messages' } },
  },
  {
    // The Friends pane lists people and groups, so its tab shares the Chats groups icon.
    key: 'friends',
    label: t('nav.contacts'),
    icon: UsersRoundAnimated,
    to: { path: '/dashboard', query: { panel: 'friends' } },
  },
  {
    key: 'calls',
    label: t('nav.calls'),
    icon: PhoneAnimated,
    to: { path: '/dashboard', query: { panel: 'calls' } },
    holdsPressedIcon: true,
  },
  // The avatar opens the account sheet on phones and the account menu elsewhere.
  { key: 'account', label: t('nav.account'), custom: true },
  ...(isMobile.value
    ? []
    : [
        { key: 'appearance', label: t('appearance.title'), custom: true },
        {
          key: 'start',
          label: t('common.startMeeting'),
          icon: PhoneAnimated,
          variant: 'primary' as const,
          disabled: isAuthBusy.value,
        },
      ]),
]);
const activeWorkspaceTab = computed(() => {
  if (isMobile.value && mobileMenuOpen.value) return 'account';
  if (route.name === 'account') return 'account';
  return isDashboardPage.value ? dashboardPanel.value : null;
});
// Guests and meetings on wide screens: the brand, marketing menus, account, and the page's meeting action.
const showDesktopLiquidBar = computed(() => (showWorkspaceTabs.value ? !isMobile.value : isDesktop.value));
const publicTabs = computed<LiquidTab[]>(() => {
  const signedIn = isAuthenticated.value && !isCheckingSession.value;
  return [
    { key: 'home', label: branding.appName, custom: true },
    ...(showMarketingNavigation.value
      ? [
          { key: 'why', label: t('nav.why', { appName: branding.appName }), custom: true },
          { key: 'deploy', label: t('nav.howToDeploy'), custom: true },
        ]
      : []),
    ...(signedIn ? [{ key: 'account', label: t('nav.account'), custom: true }] : []),
    ...(isAuthenticated.value
      ? []
      : [
          { key: 'login', label: t('common.logIn'), icon: LogInAnimated, disabled: isAuthBusy.value },
          { key: 'github', label: t('nav.openSource'), custom: true },
        ]),
    { key: 'appearance', label: t('appearance.title'), custom: true },
    isMeetingPage.value
      ? {
          key: 'quit',
          label: t('common.quitMeeting'),
          icon: LogOutAnimated,
          disabled: isAuthBusy.value,
        }
      : {
          key: 'start',
          label: t('common.startMeeting'),
          icon: PhoneAnimated,
          variant: 'primary' as const,
          disabled: isAuthBusy.value,
        },
  ];
});
const activePublicTab = computed(() => {
  if (route.name === 'landing') return 'home';
  if (whyOpenMeetItems.value.some((item) => item.path === route.path)) return 'why';
  if (route.name === 'login' || route.name === 'register') return 'login';
  return null;
});
const showMarketingNavigation = computed(() => !isAuthenticated.value && (isLandingPage.value || isMeetingPage.value));
const isAuthBusy = computed(
  () => isAuthenticating.value || isRegistering.value || isCheckingSession.value || state.value.value === 'loggingOut',
);
const isLoggingOut = computed(() => state.value.value === 'loggingOut');
const MOBILE_MENU_FIRST_ITEM_DELAY = 0.08;
const MOBILE_MENU_LAST_ITEM_DELAY = 0.74;
const ACCOUNT_MENU_LAST_ITEM_DELAY = 0.32;
const MEETING_ACCOUNT_MENU_LAST_ITEM_DELAY = 0.26;
const MOBILE_MENU_ITEM_ENTER_DURATION = 0.28;
const MOBILE_MENU_ITEM_EXIT_DURATION = 0.22;
const ACCOUNT_MENU_COLLAPSE_DELAY = 400;
// The account sheet shrinks back into its button as soon as it starts closing, and the button
// returns when the sheet's exit animation ends (see `.harbor-mobile-account-sheet` in index.css).
const MOBILE_ACCOUNT_SHEET_CONTENT_EXIT_DURATION = 0;
const MOBILE_ACCOUNT_SHEET_EXIT_DURATION = 260;
const accountMenuLastItemDelay = computed(() =>
  isMeetingPage.value ? MEETING_ACCOUNT_MENU_LAST_ITEM_DELAY : ACCOUNT_MENU_LAST_ITEM_DELAY,
);
// The account drawer has few items, so its height collapse starts early and overlaps the final item fade.
const mobileMenuItemsExitDuration = () =>
  hasContentSizedMobileMenu.value
    ? isMobile.value
      ? MOBILE_ACCOUNT_SHEET_CONTENT_EXIT_DURATION
      : ACCOUNT_MENU_COLLAPSE_DELAY
    : Math.round((MOBILE_MENU_LAST_ITEM_DELAY - MOBILE_MENU_FIRST_ITEM_DELAY + MOBILE_MENU_ITEM_EXIT_DURATION) * 1000);
const MOBILE_MENU_HEIGHT_DURATION = 360;
const MOBILE_MENU_ICON_START_OFFSET = 300;

const mobileMenuItemMotion = (delay: number, lastItemDelay = MOBILE_MENU_LAST_ITEM_DELAY) => ({
  initial: prefersReducedMotion.value ? false : { opacity: 0, y: -8 },
  animate: isClosingMobileMenu.value ? { opacity: 0, y: 8 } : { opacity: 1, y: 0 },
  transition: prefersReducedMotion.value
    ? { duration: 0 }
    : {
        duration: isClosingMobileMenu.value ? MOBILE_MENU_ITEM_EXIT_DURATION : MOBILE_MENU_ITEM_ENTER_DURATION,
        delay: isClosingMobileMenu.value ? Math.round((lastItemDelay - delay) * 100) / 100 : delay,
        ease: 'easeOut' as const,
      },
});

const whyOpenMeetItems = computed(() => [
  {
    title: t('nav.technologies.title'),
    description: t('nav.technologies.description'),
    path: '/technologies',
    icon: CodeAnimated,
  },
  {
    title: t('nav.idea.title'),
    description: t('nav.idea.description'),
    path: '/idea',
    icon: LightbulbAnimated,
  },
  {
    title: t('nav.freedom.title'),
    description: t('nav.freedom.description'),
    path: '/freedom',
    icon: HeartHandshakeAnimated,
  },
]);

const deploymentItems = computed(() => [
  {
    title: t('nav.deploy.composeTitle'),
    description: t('nav.deploy.composeDescription'),
    icon: Container,
  },
  {
    title: t('nav.deploy.vpsTitle'),
    description: t('nav.deploy.vpsDescription'),
    icon: ServerCog,
  },
  {
    title: t('nav.deploy.securityTitle'),
    description: t('nav.deploy.securityDescription'),
    icon: ShieldCheck,
  },
]);

type DesktopMenu = 'why' | 'deploy';

const whyMenuOpen = computed({
  get: () => activeDesktopMenu.value === 'why',
  set: (open) => {
    if (open) activeDesktopMenu.value = 'why';
    else if (activeDesktopMenu.value === 'why') activeDesktopMenu.value = null;
  },
});

const deployMenuOpen = computed({
  get: () => activeDesktopMenu.value === 'deploy',
  set: (open) => {
    if (open) activeDesktopMenu.value = 'deploy';
    else if (activeDesktopMenu.value === 'deploy') activeDesktopMenu.value = null;
  },
});

const { start: scheduleDesktopMenuClose, stop: cancelDesktopMenuClose } = useTimeoutFn(
  () => {
    activeDesktopMenu.value = null;
  },
  320,
  { immediate: false },
);

const { start: expandMobileMenu, stop: cancelMobileMenuExpansion } = useTimeoutFn(
  () => {
    mobileMenuExpanded.value = true;
  },
  180,
  { immediate: false },
);

const { start: hideMobileMenuContent, stop: cancelMobileMenuContentExit } = useTimeoutFn(
  () => {
    mobileMenuExpanded.value = false;
    scheduleMobileMenuCollapse();
  },
  mobileMenuItemsExitDuration,
  { immediate: false },
);

let mobileMenuCollapseTimer: number | undefined;
let mobileMenuIconCloseTimer: number | undefined;
let mobileMenuCollapseGeneration = 0;

const cancelMobileMenuCollapse = () => {
  mobileMenuCollapseGeneration += 1;
  window.clearTimeout(mobileMenuCollapseTimer);
  window.clearTimeout(mobileMenuIconCloseTimer);
  mobileMenuCollapseTimer = undefined;
  mobileMenuIconCloseTimer = undefined;
};

const parseCssTime = (value: string) =>
  value.endsWith('ms') ? Number.parseFloat(value) : Number.parseFloat(value) * 1000;

const getMobileMenuCollapseDuration = () => {
  if (isAuthenticated.value && isMobile.value) return MOBILE_ACCOUNT_SHEET_EXIT_DURATION;
  if (!navCapsuleRef.value) return MOBILE_MENU_HEIGHT_DURATION;
  const durations = window
    .getComputedStyle(navCapsuleRef.value)
    .transitionDuration.split(',')
    .map((value) => parseCssTime(value.trim()))
    .filter(Number.isFinite);
  return Math.max(...durations, MOBILE_MENU_HEIGHT_DURATION);
};

const scheduleMobileMenuCollapse = () => {
  const generation = mobileMenuCollapseGeneration;
  void nextTick(() => {
    if (generation !== mobileMenuCollapseGeneration || !isClosingMobileMenu.value) return;
    const collapseDuration = getMobileMenuCollapseDuration();
    const iconDelay = Math.max(0, collapseDuration - MOBILE_MENU_ICON_START_OFFSET);
    mobileMenuIconCloseTimer = window.setTimeout(() => {
      mobileMenuIconOpen.value = false;
    }, iconDelay);
    mobileMenuCollapseTimer = window.setTimeout(() => {
      mobileMenuOpen.value = false;
      isClosingMobileMenu.value = false;
    }, collapseDuration);
  });
};
let bodyOverflow = '';
let documentOverflow = '';
let documentScrollbarGutter = '';

const setMobileMenuPageScroll = (locked: boolean) => {
  if (locked) {
    bodyOverflow = document.body.style.overflow;
    documentOverflow = document.documentElement.style.overflow;
    documentScrollbarGutter = document.documentElement.style.scrollbarGutter;
    // WebKit excludes a classic scrollbar from media query widths. Removing it can cross the
    // desktop breakpoint, which resets this menu while it opens, so keep its space reserved.
    if (window.innerWidth > document.documentElement.clientWidth) {
      document.documentElement.style.scrollbarGutter = 'stable';
    }
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return;
  }

  document.body.style.overflow = bodyOverflow;
  document.documentElement.style.overflow = documentOverflow;
  document.documentElement.style.scrollbarGutter = documentScrollbarGutter;
};

const resetMobileMenu = () => {
  isMobileStatusOpen.value = false;
  isSheetAppearanceOpen.value = false;
  cancelMobileMenuExpansion();
  cancelMobileMenuContentExit();
  cancelMobileMenuCollapse();
  mobileMenuExpanded.value = false;
  mobileMenuOpen.value = false;
  mobileMenuIconOpen.value = false;
  isClosingMobileMenu.value = false;
  closingMobileMenuIsContentSized.value = false;
};

const closeMobileMenu = (afterClose?: () => void) => {
  if (isClosingMobileMenu.value) return;

  if (!mobileMenuOpen.value || !mobileMenuExpanded.value || prefersReducedMotion.value) {
    resetMobileMenu();
    afterClose?.();
    return;
  }

  cancelMobileMenuExpansion();
  cancelMobileMenuContentExit();
  cancelMobileMenuCollapse();
  closingMobileMenuIsContentSized.value = hasContentSizedMobileMenu.value;
  isClosingMobileMenu.value = true;
  if (closingMobileMenuIsContentSized.value) mobileMenuIconOpen.value = false;
  // Navigate now; page transitions run alongside the drawer's independent exit sequence.
  afterClose?.();
  hideMobileMenuContent();
};

const handleMobileAccountSheetOpen = (open: boolean) => {
  if (!open) closeMobileMenu();
};

const handleMenuEnter = (menu: DesktopMenu) => {
  if (!supportsHover.value) return;

  cancelDesktopMenuClose();
  activeDesktopMenu.value = menu;
};

const handleMenuLeave = () => {
  if (!supportsHover.value) return;
  scheduleDesktopMenuClose();
};

watch(isDesktop, (desktop) => {
  if (desktop) {
    resetMobileMenu();
  } else {
    cancelDesktopMenuClose();
    activeDesktopMenu.value = null;
  }
});

watch(
  () => route.fullPath,
  () => {
    // Preserve the active drawer while its exit animation finishes on the destination page.
    if (!isClosingMobileMenu.value) resetMobileMenu();
    activeDesktopMenu.value = null;
  },
);

watch(mobileMenuExpanded, setMobileMenuPageScroll);

const handleToggleMobileMenu = () => {
  if (prefersReducedMotion.value) {
    const open = !mobileMenuOpen.value;
    resetMobileMenu();
    mobileMenuOpen.value = open;
    mobileMenuExpanded.value = open;
    mobileMenuIconOpen.value = open;
    return;
  }

  if (isClosingMobileMenu.value) {
    return;
  }

  if (mobileMenuOpen.value) {
    closeMobileMenu();
    return;
  }

  cancelMobileMenuCollapse();
  cancelMobileMenuContentExit();
  isClosingMobileMenu.value = false;
  mobileMenuOpen.value = true;
  mobileMenuIconOpen.value = true;
  if (isAuthenticated.value && isMobile.value) {
    mobileMenuExpanded.value = true;
    return;
  }
  expandMobileMenu();
};

const handleGoToPage = (path: string) => {
  closeMobileMenu(() => router.push(path));
};

const handleBrandNavigation = (event: MouseEvent) => {
  if (isMeetingPage.value && isMobile.value && isMeetingChatOpen.value) {
    event.preventDefault();
    window.dispatchEvent(new Event('openmeet:close-meeting-chat'));
    closeMobileMenu(() => router.push('/dashboard'));
    return;
  }

  if (mobileMenuOpen.value) {
    event.preventDefault();
    closeMobileMenu(() => router.push(homePath.value));
  }
};

function handleMeetingChatState(event: Event) {
  isMeetingChatOpen.value = (event as CustomEvent<boolean>).detail;
  if (isMeetingChatOpen.value) closeMobileMenu();
}

function handleDashboardChatState(event: Event) {
  isDashboardChatOpen.value = (event as CustomEvent<boolean>).detail;
  if (isDashboardChatOpen.value) closeMobileMenu();
}

function handleMeetingFullscreen(event: Event) {
  isMeetingFullscreen.value = (event as CustomEvent<boolean>).detail;
  if (isMeetingFullscreen.value) closeMobileMenu();
}

function handleMeetingCallChrome(event: Event) {
  isMeetingCallChrome.value = (event as CustomEvent<boolean>).detail;
  if (isMeetingCallChrome.value) closeMobileMenu();
}

function handleDashboardPanelState(event: Event) {
  dashboardPanel.value = (event as CustomEvent<DashboardPanelState>).detail;
}

function handleTabSelect(key: string) {
  if (key === 'account' && isMobile.value) handleToggleMobileMenu();
  else if (key === 'start') handleStartMeeting();
  else if (key === 'quit') handleQuitMeeting();
  else if (key === 'login') handleGoToLogin();
}

// Phones: a swipe up on the workspace tabs opens the account sheet, and dragging the sheet down closes it, like
// the call controls panel. The sheet follows the finger; letting go past a third of the way, or with a flick,
// closes it, and otherwise it slides back.
const SHEET_SWIPE_MIN_PX = 40;
const SHEET_CLOSE_PX = 80;
const SHEET_FLICK_PX_PER_MS = 0.5;
const SHEET_TAP_SLOP_PX = 6;
let tabSwipeStart: { x: number; y: number } | null = null;
function handleTabsTouchStart(event: TouchEvent) {
  const touch = event.touches[0];
  tabSwipeStart = event.touches.length === 1 && touch ? { x: touch.clientX, y: touch.clientY } : null;
}
function handleTabsTouchMove(event: TouchEvent) {
  const touch = event.touches[0];
  if (!tabSwipeStart || !touch) return;
  const lift = tabSwipeStart.y - touch.clientY;
  if (lift < SHEET_SWIPE_MIN_PX || lift <= Math.abs(touch.clientX - tabSwipeStart.x) * 1.5) return;
  tabSwipeStart = null;
  if (mobileMenuOpen.value) return;
  swallowNextClick();
  playHaptic('selection');
  handleToggleMobileMenu();
}
function handleTabsTouchEnd() {
  tabSwipeStart = null;
}

const sheetDragOffset = ref(0);
const isSheetDragging = ref(false);
let sheetDrag: { startY: number; lastY: number; lastTime: number; velocity: number } | null = null;
const sheetDragStyle = computed(() => ({
  translate: `0 ${sheetDragOffset.value}px`,
  transition: isSheetDragging.value ? 'none' : 'translate 0.28s cubic-bezier(0.22, 1, 0.36, 1)',
}));
function handleSheetTouchStart(event: TouchEvent) {
  const touch = event.touches[0];
  if (event.touches.length !== 1 || !touch) return;
  sheetDrag = { startY: touch.clientY, lastY: touch.clientY, lastTime: event.timeStamp, velocity: 0 };
}
function handleSheetTouchMove(event: TouchEvent) {
  const touch = event.touches[0];
  if (!sheetDrag || !touch) return;
  const elapsed = event.timeStamp - sheetDrag.lastTime;
  if (elapsed > 0) sheetDrag.velocity = (touch.clientY - sheetDrag.lastY) / elapsed;
  sheetDrag.lastY = touch.clientY;
  sheetDrag.lastTime = event.timeStamp;
  const offset = Math.max(0, touch.clientY - sheetDrag.startY);
  if (!isSheetDragging.value && offset < SHEET_TAP_SLOP_PX) return;
  isSheetDragging.value = true;
  sheetDragOffset.value = offset;
}
function handleSheetTouchEnd() {
  const drag = sheetDrag;
  sheetDrag = null;
  if (!drag || !isSheetDragging.value) return;
  isSheetDragging.value = false;
  // The drag ends in a click on whatever is under the finger, which must not also press it.
  swallowNextClick();
  if (sheetDragOffset.value > SHEET_CLOSE_PX || drag.velocity > SHEET_FLICK_PX_PER_MS) {
    playHaptic('selection');
    closeMobileMenu();
  } else {
    sheetDragOffset.value = 0;
  }
}
// The sheet keeps its dragged position while it closes, and starts from rest the next time it opens.
watch(mobileMenuExpanded, (expanded) => {
  if (expanded) sheetDragOffset.value = 0;
});

// On a phone, holding the Calls tab starts a new empty call instead of opening the call history.
function handleTabLongPress(key: string) {
  if (key !== 'calls') return;
  playHaptic('medium');
  handleStartMeeting();
}

const handleGoToLogin = () => {
  if (isAuthBusy.value) return;
  if (hasRegisterError.value) {
    closeMobileMenu(() => send({ type: AuthEventType.GO_TO_LOGIN }));
  } else {
    closeMobileMenu(() => router.push('/login'));
  }
};

const handleStartMeeting = () => {
  if (isAuthBusy.value || isMeetingPage.value) return;
  closeMobileMenu(createMeeting);
};

const handleQuitMeeting = () => {
  if (!isMeetingPage.value) return;
  closeMobileMenu(() => router.push('/'));
};

const handleLogout = () => {
  closeMobileMenu(() => send({ type: AuthEventType.LOGOUT }));
};

const handleGoToFriends = () => {
  closeMobileMenu(() => router.push({ path: '/dashboard', query: { panel: 'friends' } }));
};

function selectMobileStatus(status: UserStatus) {
  isMobileStatusOpen.value = false;
  void setOwnStatus(status);
}

function selectSheetAppearance(appearance: AppAppearance) {
  isSheetAppearanceOpen.value = false;
  setAppAppearance(appearance);
}

let navResizeObserver: ResizeObserver | undefined;

const syncMobileMenuHeight = () => {
  if (!mobileMenuExpanded.value || !activeMobileMenuIsContentSized.value || !navCapsuleRef.value) {
    mobileMenuHeight.value = undefined;
    return;
  }

  void nextTick(() => {
    const capsule = navCapsuleRef.value;
    const scrollArea = mobileScrollAreaRef.value;
    const content = mobileAccountActionsRef.value;
    if (!capsule || !scrollArea || !content) return;
    // The scroll area is stretched to the drawer, so swap its box height for the content's natural
    // height: the drawer then fits its content exactly, both when it grows and when it shrinks.
    const scrollStyle = window.getComputedStyle(scrollArea);
    const scrollPadding = (parseFloat(scrollStyle.paddingTop) || 0) + (parseFloat(scrollStyle.paddingBottom) || 0);
    const naturalHeight = capsule.offsetHeight - scrollArea.clientHeight + content.offsetHeight + scrollPadding;
    // Same cap as the shell's max height: the viewport minus the navbar's top and bottom margins.
    if (naturalHeight > 0) mobileMenuHeight.value = Math.min(naturalHeight, window.innerHeight - 24);
  });
};

const updateNavLayout = () => syncMobileMenuHeight();

onMounted(() => {
  window.addEventListener('openmeet:meeting-chat-state', handleMeetingChatState);
  window.addEventListener('openmeet:dashboard-chat-state', handleDashboardChatState);
  window.addEventListener('openmeet:dashboard-panel-state', handleDashboardPanelState);
  window.addEventListener('openmeet:meeting-fullscreen', handleMeetingFullscreen);
  window.addEventListener('openmeet:meeting-call-chrome', handleMeetingCallChrome);
  document.addEventListener('pointerdown', closeMobileStatusOnOutsidePress, true);
  if ('ResizeObserver' in window) navResizeObserver = new ResizeObserver(updateNavLayout);
  updateNavLayout();
});

onUnmounted(() => {
  document.removeEventListener('pointerdown', closeMobileStatusOnOutsidePress, true);
  cancelMobileMenuExpansion();
  cancelMobileMenuContentExit();
  cancelMobileMenuCollapse();
  setMobileMenuPageScroll(false);
  navResizeObserver?.disconnect();
  window.removeEventListener('openmeet:meeting-chat-state', handleMeetingChatState);
  window.removeEventListener('openmeet:dashboard-chat-state', handleDashboardChatState);
  window.removeEventListener('openmeet:dashboard-panel-state', handleDashboardPanelState);
  window.removeEventListener('openmeet:meeting-fullscreen', handleMeetingFullscreen);
  window.removeEventListener('openmeet:meeting-call-chrome', handleMeetingCallChrome);
});

watch([mobileMenuExpanded, activeMobileMenuIsContentSized], () => requestAnimationFrame(updateNavLayout));
// The capsule mounts and unmounts with the route and screen width, so the observer follows it.
watch(
  navContentRef,
  (element, previous) => {
    if (previous) navResizeObserver?.unobserve(previous);
    if (element) navResizeObserver?.observe(element);
  },
  { flush: 'post' },
);
// The account content changes size when the status picker expands, so the drawer follows it.
watch(mobileAccountActionsRef, (element, previous) => {
  if (previous) navResizeObserver?.unobserve(previous);
  if (element) navResizeObserver?.observe(element);
});
</script>

<template>
  <!-- Every part of the navbar hides while a meeting is in full screen or shows the phone call chrome. -->
  <template
    v-if="
      isAuthenticated &&
      !isCheckingSession &&
      isMobile &&
      !isMeetingChatOpen &&
      !isDashboardChatOpen &&
      !isHiddenForMeeting
    "
  >
    <!-- z-40 keeps the tabs above the page but under dialogs (z-50). While the account sheet is open they rise
         above its backdrop, so the sheet sits on top of the bar instead of covering it. -->
    <div
      v-if="showWorkspaceTabs"
      class="marketing-font pointer-events-none fixed inset-x-0 bottom-[var(--liquid-bar-bottom)] flex justify-center px-4"
      :class="mobileMenuOpen ? 'z-[60]' : 'z-40'"
    >
      <LiquidTabBar
        class="pointer-events-auto touch-none"
        compact
        @touchstart.passive="handleTabsTouchStart"
        @touchmove.passive="handleTabsTouchMove"
        @touchend="handleTabsTouchEnd"
        @touchcancel="handleTabsTouchEnd"
        :items="workspaceTabs"
        :active-key="activeWorkspaceTab"
        :label="t('nav.workspaceNavigation')"
        :long-press-keys="['calls']"
        @select="handleTabSelect"
        @long-press="handleTabLongPress"
      >
        <template #item-account="{ attrs }">
          <button
            type="button"
            v-bind="attrs"
            :aria-label="t('nav.accountInformation')"
            :aria-expanded="mobileMenuOpen"
          >
            <span class="liquid-tab-icon">
              <span class="liquid-tab-avatar">
                <img v-if="avatarUrl" :src="avatarUrl" alt="" />
                <CircleUserRound v-else class="size-4" />
                <span
                  v-if="ownStatus"
                  class="absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border-2 border-harbor-surface"
                  :class="ownStatusOption.dotClass"
                />
              </span>
            </span>
            <span class="liquid-tab-label">{{ t('nav.account') }}</span>
          </button>
        </template>
      </LiquidTabBar>
    </div>
    <motion.nav
      class="marketing-font pointer-events-none fixed right-4 z-[1030] w-12 text-harbor-ink"
      :class="mobileNavBottomClass"
    >
      <!-- The sheet grows out of this button and shrinks back into it, so the button stays hidden for the whole open and close sequence.
           Outside meetings the workspace tabs replace the button and their Account tab opens the sheet. -->
      <div v-if="!mobileMenuOpen && !showWorkspaceTabs" class="pointer-events-auto flex">
        <button
          type="button"
          class="liquid-glass-surface relative flex size-[var(--meeting-control-size)] shrink-0 items-center justify-center rounded-full p-1.5 transition-transform active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-subtle"
          :aria-label="t('nav.accountInformation')"
          :aria-expanded="mobileMenuOpen"
          @click="handleToggleMobileMenu"
        >
          <span class="flex size-full items-center justify-center overflow-hidden rounded-full bg-harbor-hover">
            <img v-if="avatarUrl" :src="avatarUrl" alt="" class="size-full object-cover" />
            <CircleUserRound v-else class="size-5" />
          </span>
          <span
            v-if="ownStatus"
            role="img"
            :aria-label="ownStatusOption.label"
            class="absolute bottom-0 right-0 size-3.5 rounded-full border-[3px] border-harbor-surface"
            :class="ownStatusOption.dotClass"
          />
        </button>
      </div>
      <Dialog :open="mobileMenuExpanded" @update:open="handleMobileAccountSheetOpen">
        <HarborDialogContent
          hide-close
          overlay-class="harbor-mobile-account-overlay bg-harbor-shade/20 backdrop-blur-[2px]"
          :class="[
            'marketing-font harbor-mobile-account-sheet fixed touch-none right-4 left-auto top-auto flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-[1.75rem] border border-harbor-line bg-harbor-surface p-4 shadow-[0_-16px_42px_rgba(17,27,33,0.16)]',
            mobileNavBottomClass,
            { 'harbor-mobile-account-sheet-closing': isClosingMobileMenu },
          ]"
          aria-label="Account navigation"
          :style="sheetDragStyle"
          @touchstart.passive="handleSheetTouchStart"
          @touchmove.passive="handleSheetTouchMove"
          @touchend="handleSheetTouchEnd"
          @touchcancel="handleSheetTouchEnd"
        >
          <DialogTitle class="sr-only">Account navigation</DialogTitle>
          <!-- You at the top, then your status, Settings, and Start meeting, all on the navbar's own gray and aligned
               to the left. A drag down on the sheet closes it (see sheet drag). -->
          <div
            data-mobile-account-sheet-handle
            class="mx-auto mb-3 h-1.5 w-10 shrink-0 rounded-full bg-harbor-line"
            aria-hidden="true"
          />
          <div data-mobile-account-sheet-header class="flex items-center gap-3 px-1 pb-3">
            <span
              class="relative flex size-12 shrink-0 items-center justify-center rounded-full bg-harbor-avatar text-harbor-icon"
            >
              <img v-if="avatarUrl" :src="avatarUrl" alt="" class="size-full rounded-full object-cover" />
              <CircleUserRound v-else class="size-6" />
              <span
                v-if="ownStatus"
                class="absolute -bottom-0.5 -right-0.5 size-3.5 rounded-full border-[3px] border-harbor-surface"
                :class="ownStatusOption.dotClass"
              />
            </span>
            <span class="min-w-0 flex-1 text-left">
              <span class="block truncate font-semibold text-harbor-ink">{{ accountName }}</span>
              <button
                v-if="nickname"
                type="button"
                data-sheet-copy-nickname
                class="mt-0.5 inline-flex max-w-full items-center gap-1 rounded-md text-sm text-harbor-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-subtle"
                :aria-label="
                  isNicknameCopied ? t('nav.nicknameCopied') : t('nav.copyNickname', { nickname: `@${nickname}` })
                "
                @click="copyNickname"
              >
                <span class="truncate">@{{ nickname }}</span>
                <Check v-if="isNicknameCopied" class="size-3.5 shrink-0" />
                <Copy v-else class="size-3.5 shrink-0" />
              </button>
            </span>
          </div>
          <div data-mobile-account-sheet-body class="space-y-2">
            <button
              v-if="!isMeetingPage"
              type="button"
              data-mobile-start-meeting
              class="harbor-soft-primary flex min-h-12 w-full items-center gap-3 rounded-2xl px-4 text-left font-semibold"
              :disabled="isAuthBusy"
              @click="handleStartMeeting()"
            >
              <Phone class="size-5 shrink-0" />{{ t('common.startMeeting') }}
            </button>
            <div v-if="ownStatus" ref="sheetStatusRef" data-sheet-status>
              <button
                type="button"
                data-sheet-status-toggle
                class="harbor-sheet-action flex min-h-12 w-full items-center gap-3 rounded-2xl px-4 text-left font-semibold"
                :aria-expanded="isMobileStatusOpen"
                aria-controls="sheet-status-options"
                @click="isMobileStatusOpen = !isMobileStatusOpen"
              >
                <span class="flex size-5 shrink-0 items-center justify-center"
                  ><span class="size-2.5 rounded-full" :class="ownStatusOption.dotClass"
                /></span>
                <span class="min-w-0 flex-1 truncate"
                  >{{ t('nav.status') }}
                  <span class="font-normal text-harbor-muted">· {{ ownStatusOption.label }}</span></span
                >
                <ChevronDown
                  class="size-4 shrink-0 text-harbor-icon transition-transform duration-200"
                  :class="{ 'rotate-180': isMobileStatusOpen }"
                />
              </button>
              <div
                id="sheet-status-options"
                class="grid transition-[grid-template-rows] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
                :class="isMobileStatusOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'"
              >
                <div class="min-h-0 overflow-hidden" :inert="!isMobileStatusOpen">
                  <div
                    role="radiogroup"
                    :aria-label="t('nav.status')"
                    class="mt-1 space-y-0.5 rounded-2xl bg-harbor-hover p-1"
                  >
                    <button
                      v-for="option in USER_STATUS_OPTIONS"
                      :key="option.value"
                      type="button"
                      role="radio"
                      :aria-checked="option.value === ownStatus"
                      :data-sheet-status-option="option.value"
                      class="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left active:bg-harbor-line"
                      @click="selectMobileStatus(option.value)"
                    >
                      <span class="flex size-5 shrink-0 items-center justify-center"
                        ><span class="size-2.5 rounded-full" :class="option.dotClass"
                      /></span>
                      <span class="min-w-0 flex-1 text-sm font-semibold text-harbor-ink">{{ option.label }}</span>
                      <Check v-if="option.value === ownStatus" class="size-4 shrink-0 text-harbor-icon" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
            <div data-sheet-appearance>
              <button
                type="button"
                data-sheet-appearance-toggle
                class="harbor-sheet-action flex min-h-12 w-full items-center gap-3 rounded-2xl px-4 text-left font-semibold"
                :aria-expanded="isSheetAppearanceOpen"
                aria-controls="sheet-appearance-options"
                @click="isSheetAppearanceOpen = !isSheetAppearanceOpen"
              >
                <SunMoon class="size-5 shrink-0 text-harbor-icon" />
                <span class="min-w-0 flex-1 truncate"
                  >{{ t('appearance.title') }}
                  <span class="font-normal text-harbor-muted">· {{ t(`appearance.${appAppearance}`) }}</span></span
                >
                <ChevronDown
                  class="size-4 shrink-0 text-harbor-icon transition-transform duration-200"
                  :class="{ 'rotate-180': isSheetAppearanceOpen }"
                />
              </button>
              <div
                id="sheet-appearance-options"
                class="grid transition-[grid-template-rows] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
                :class="isSheetAppearanceOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'"
              >
                <div class="min-h-0 overflow-hidden" :inert="!isSheetAppearanceOpen">
                  <div
                    role="radiogroup"
                    :aria-label="t('appearance.title')"
                    class="mt-1 space-y-0.5 rounded-2xl bg-harbor-hover p-1"
                  >
                    <button
                      v-for="appearance in APP_APPEARANCES"
                      :key="appearance"
                      type="button"
                      role="radio"
                      :aria-checked="appearance === appAppearance"
                      :data-sheet-appearance-option="appearance"
                      class="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left active:bg-harbor-line"
                      @click="selectSheetAppearance(appearance)"
                    >
                      <AppearanceIcon :appearance="appearance" class="size-5 shrink-0 text-harbor-icon" />
                      <span class="min-w-0 flex-1 text-sm font-semibold text-harbor-ink">{{
                        t(`appearance.${appearance}`)
                      }}</span>
                      <Check v-if="appearance === appAppearance" class="size-4 shrink-0 text-harbor-icon" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
            <button
              type="button"
              data-mobile-settings
              class="harbor-sheet-action flex min-h-12 w-full items-center gap-3 rounded-2xl px-4 text-left font-semibold"
              @click="handleGoToPage('/account/me')"
            >
              <Settings class="size-5 shrink-0 text-harbor-icon" />{{ t('nav.settings') }}
            </button>
            <button
              v-if="isMeetingPage"
              type="button"
              data-mobile-quit-meeting
              class="harbor-sheet-action flex min-h-12 w-full items-center gap-3 rounded-2xl px-4 text-left font-semibold text-harbor-danger-strong"
              :disabled="isAuthBusy"
              @click="handleQuitMeeting()"
            >
              <LogOut class="size-5 shrink-0" />{{ t('common.quitMeeting') }}
            </button>
          </div>
        </HarborDialogContent>
      </Dialog>
    </motion.nav>
  </template>
  <button
    v-if="mobileMenuExpanded && !isClosingMobileMenu && (!isAuthenticated || !isMobile) && !isHiddenForMeeting"
    type="button"
    class="fixed inset-0 z-[1020] cursor-default bg-transparent"
    aria-label="Close navigation"
    @pointerdown.stop
    @click.stop="closeMobileMenu()"
  />
  <!-- Wider screens use one liquid bar: workspace tabs when signed in, and the brand, marketing menus, and
       meeting action for guests and meetings. Below 1280px guests and meetings keep the glass capsule. -->
  <div
    v-if="showDesktopLiquidBar && !isHiddenForMeeting"
    class="marketing-font pointer-events-none fixed inset-x-0 top-3 z-[1030] flex justify-center px-4 text-harbor-ink"
  >
    <!-- The signed-in bar has no brand tab, so the logo sits in the top left corner, level with the bar. Its left
         edge lines up with the dashboard's chat list avatars: the workspace card starts 1.25rem in (centred once it
         reaches its 1600px width), and an avatar sits 21px inside it (border, list, and row padding). Phones show
         the workspace tabs at the bottom and leave this out. -->
    <RouterLink
      v-if="showWorkspaceTabs"
      :to="homePath"
      data-workspace-logo
      :aria-label="branding.appName"
      :title="branding.appName"
      class="pointer-events-auto absolute left-[calc(max(1.25rem,(100vw_-_1600px)_/_2)_+_21px)] top-1/2 -translate-y-1/2 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-subtle"
    >
      <img :src="logoUrl" alt="" class="size-9" />
    </RouterLink>
    <LiquidTabBar
      class="pointer-events-auto"
      size="sm"
      :compact="showWorkspaceTabs && hasCompactWorkspaceTabs"
      :items="showWorkspaceTabs ? workspaceTabs : publicTabs"
      :active-key="showWorkspaceTabs ? activeWorkspaceTab : activePublicTab"
      :label="showWorkspaceTabs ? t('nav.workspaceNavigation') : t('nav.navigationTitle')"
      :highlight-key="activeDesktopMenu ?? (isAccountMenuOpen ? 'account' : null)"
      follow-hover
      @select="handleTabSelect"
    >
      <template #item-home="{ attrs }">
        <RouterLink :to="homePath" v-bind="attrs" @click="handleBrandNavigation">
          <img :src="logoUrl" alt="" class="size-7 shrink-0" aria-hidden="true" />
          <span class="text-base font-semibold tracking-[-0.03em] text-harbor-ink">{{ branding.appName }}</span>
        </RouterLink>
      </template>
      <template #item-why="{ attrs }">
        <DropdownMenu v-model:open="whyMenuOpen" :modal="false">
          <DropdownMenuTrigger as-child>
            <button
              type="button"
              v-bind="attrs"
              class="group"
              @mouseenter="handleMenuEnter('why')"
              @mouseleave="handleMenuLeave"
            >
              <span>{{ t('nav.why', { appName: branding.appName }) }}</span>
              <ChevronDown class="size-3.5 transition-transform duration-300 group-data-[state=open]:rotate-180" />
              <!-- Bridges the gap to the menu so moving the pointer down keeps it open. -->
              <span class="absolute inset-x-0 top-full h-4" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            :side-offset="12"
            class="harbor-floating-menu w-max min-w-80 max-w-[min(25rem,calc(100vw-2rem))]"
          >
            <div @mouseenter="handleMenuEnter('why')" @mouseleave="handleMenuLeave">
              <DropdownMenuItem
                v-for="item in whyOpenMeetItems"
                :key="item.title"
                class="harbor-floating-menu-item cursor-pointer gap-4 rounded-2xl p-3 focus:bg-harbor-hover focus:text-harbor-ink"
                @select="handleGoToPage(item.path)"
              >
                <span
                  class="flex size-11 shrink-0 items-center justify-center rounded-xl bg-harbor-hover text-harbor-icon"
                >
                  <LiquidMenuIcon :animated="item.icon" :size="20" />
                </span>
                <span class="min-w-0 flex-1">
                  <strong class="block text-sm">{{ item.title }}</strong>
                  <span class="mt-0.5 block text-xs leading-5 text-harbor-muted">{{ item.description }}</span>
                </span>
                <LiquidMenuIcon :animated="ArrowRightAnimated" class="text-harbor-faint" />
              </DropdownMenuItem>
            </div>
          </DropdownMenuContent>
        </DropdownMenu>
      </template>
      <template #item-deploy="{ attrs }">
        <DropdownMenu v-model:open="deployMenuOpen" :modal="false">
          <DropdownMenuTrigger as-child>
            <button
              type="button"
              v-bind="attrs"
              class="group"
              @mouseenter="handleMenuEnter('deploy')"
              @mouseleave="handleMenuLeave"
            >
              <span>{{ t('nav.howToDeploy') }}</span>
              <ChevronDown class="size-3.5 transition-transform duration-300 group-data-[state=open]:rotate-180" />
              <span class="absolute inset-x-0 top-full h-4" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            :side-offset="12"
            class="harbor-floating-menu w-max min-w-80 max-w-[min(24rem,calc(100vw-2rem))]"
          >
            <div @mouseenter="handleMenuEnter('deploy')" @mouseleave="handleMenuLeave">
              <div class="px-3 pb-2 pt-2 text-xs font-semibold uppercase tracking-[0.13em] text-harbor-icon">
                {{ t('nav.guidesComingNext') }}
              </div>
              <DropdownMenuItem
                v-for="item in deploymentItems"
                :key="item.title"
                disabled
                class="harbor-floating-menu-item gap-4 rounded-2xl p-3 opacity-100 data-[disabled]:opacity-100"
              >
                <span
                  class="flex size-10 shrink-0 items-center justify-center rounded-xl bg-harbor-hover text-harbor-muted"
                >
                  <component :is="item.icon" class="size-5" />
                </span>
                <span class="min-w-0 flex-1">
                  <span class="flex items-center gap-2">
                    <strong class="text-sm">{{ item.title }}</strong>
                    <span
                      class="rounded-full bg-harbor-hover px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-harbor-ink"
                    >
                      {{ t('common.soon') }}
                    </span>
                  </span>
                  <span class="mt-0.5 block text-xs leading-5 text-harbor-muted">{{ item.description }}</span>
                </span>
              </DropdownMenuItem>
            </div>
          </DropdownMenuContent>
        </DropdownMenu>
      </template>
      <template #item-github="{ attrs }">
        <a
          v-bind="attrs"
          href="https://github.com/pythonPlant12/openmeet"
          target="_blank"
          rel="noreferrer"
          :aria-label="t('nav.openSource')"
          :title="t('nav.openSource')"
        >
          <span class="liquid-tab-icon"><Github class="size-[18px]" /></span>
        </a>
      </template>
      <template #item-appearance="{ attrs }">
        <!-- Its label names the current and the next choice, so the tab's plain one is left out. -->
        <AppearanceToggle
          v-bind="{ ...attrs, 'aria-label': undefined, title: undefined, onClick: undefined }"
          class="!px-3"
        />
      </template>
      <template #item-account="{ attrs }">
        <DropdownMenu v-model:open="isAccountMenuOpen">
          <DropdownMenuTrigger as-child>
            <button type="button" v-bind="attrs" :title="t('nav.accountInformation')">
              <span class="liquid-tab-icon">
                <span class="liquid-tab-avatar">
                  <img v-if="avatarUrl" :src="avatarUrl" alt="" />
                  <CircleUserRound v-else class="size-4" />
                  <span
                    v-if="ownStatus"
                    data-own-status-dot
                    role="img"
                    :aria-label="ownStatusOption.label"
                    class="absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border-2 border-harbor-surface"
                    :class="ownStatusOption.dotClass"
                  />
                </span>
              </span>
              <span class="liquid-tab-label">{{ t('nav.account') }}</span>
            </button>
          </DropdownMenuTrigger>
          <!-- Like the mobile account sheet: you, your status, and Settings. The bar has its own Start meeting tab. -->
          <AccountMenuContent
            :nickname="nickname"
            :avatar-url="avatarUrl"
            :own-status="ownStatus"
            :is-nickname-copied="isNicknameCopied"
            :workspace-links="false"
            :profile-link="false"
            @copy-nickname="copyNickname"
            @set-status="setOwnStatus"
          >
            <template #actions>
              <DropdownMenuItem data-account-settings @select="handleGoToPage('/account/me')">
                <Settings class="size-4 text-harbor-icon" />{{ t('nav.settings') }}
              </DropdownMenuItem>
            </template>
          </AccountMenuContent>
        </DropdownMenu>
      </template>
    </LiquidTabBar>
  </div>
  <!-- Guests and meetings below 1280px keep the branded glass capsule and its expanding menu. -->
  <motion.nav
    v-if="(!isAuthenticated || (!isMobile && !showWorkspaceTabs)) && !isDesktop && !isHiddenForMeeting"
    layout-root
    class="marketing-font pointer-events-none fixed inset-x-0 top-3 z-[1030] text-harbor-ink"
    :aria-label="t('nav.navigationTitle')"
  >
    <div
      ref="mobileMenuShellRef"
      :style="mobileMenuHeight ? { height: `${mobileMenuHeight}px` } : undefined"
      class="harbor-nav-layout pointer-events-auto mx-auto min-w-[min(340px,calc(100vw-1.5rem))] max-h-[calc(100dvh-1.5rem)] max-w-[calc(100vw-1.5rem)] transition-[height,width] ease-[cubic-bezier(0.22,1,0.36,1)]"
      :class="[
        mobileMenuExpanded
          ? activeMobileMenuIsContentSized
            ? `${mobileMenuHeight ? '' : 'h-[60px] '}w-[calc(100vw-1.5rem)] duration-[360ms]`
            : 'h-[calc(100svh-1.5rem)] w-[calc(100vw-1.5rem)] duration-500'
          : mobileMenuOpen
            ? `h-[60px] w-[calc(100vw-1.5rem)] ${isClosingMobileMenu ? 'duration-[360ms]' : 'duration-300'}`
            : 'h-[60px] w-[min(340px,calc(100vw-1.5rem))] duration-300',
      ]"
    >
      <div
        ref="navCapsuleRef"
        class="harbor-nav-capsule liquid-glass-surface flex size-full flex-col overflow-hidden rounded-[1.875rem] p-3"
        :data-expanded="mobileMenuExpanded || isClosingMobileMenu ? 'true' : undefined"
      >
        <div
          ref="navContentRef"
          class="flex w-full"
          :class="[
            mobileMenuExpanded || isClosingMobileMenu
              ? 'min-h-0 flex-1 flex-col items-stretch'
              : 'h-full flex-row items-center',
            { 'pointer-events-none': isClosingMobileMenu },
          ]"
        >
          <div class="flex w-full shrink-0 items-center justify-between">
            <RouterLink
              :to="homePath"
              class="flex items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-subtle"
              @click="handleBrandNavigation"
            >
              <img :src="logoUrl" alt="" class="size-9 shrink-0" aria-hidden="true" />
              <span class="text-lg font-semibold tracking-[-0.03em]">{{ branding.appName }}</span>
            </RouterLink>

            <div class="flex items-center gap-1">
              <AppearanceToggle
                class="inline-flex size-10 items-center justify-center rounded-full bg-transparent text-harbor-ink-soft transition-colors hover:bg-harbor-hover hover:text-harbor-ink active:bg-harbor-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-subtle"
              />
              <button
                type="button"
                class="inline-flex size-10 items-center justify-center rounded-full bg-transparent text-harbor-ink-soft transition-colors hover:bg-harbor-hover hover:text-harbor-ink active:bg-harbor-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-subtle"
                :aria-label="mobileMenuOpen ? t('common.close') : t('nav.openNavigation')"
                :aria-expanded="mobileMenuOpen"
                @click="handleToggleMobileMenu"
              >
                <motion.span
                  class="flex items-center justify-center"
                  :initial="false"
                  :animate="
                    prefersReducedMotion ? { rotate: 0, scale: 1 } : { rotate: mobileMenuIconOpen ? 180 : 0, scale: 1 }
                  "
                  :transition="prefersReducedMotion ? { duration: 0 } : { duration: 0.28, ease: [0.22, 1, 0.36, 1] }"
                >
                  <X v-if="mobileMenuIconOpen" class="size-5" />
                  <Menu v-else class="size-5" />
                </motion.span>
              </button>
            </div>
          </div>

          <AnimatePresence>
            <motion.div
              v-if="mobileMenuExpanded"
              key="mobile-navigation"
              :initial="prefersReducedMotion ? false : { opacity: 0, y: -14, scale: 0.985 }"
              :animate="{ opacity: 1, y: 0, scale: 1 }"
              :exit="prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: -14, scale: 0.985 }"
              :transition="prefersReducedMotion ? { duration: 0 } : { duration: 0.32, ease: [0.22, 1, 0.36, 1] }"
              class="flex min-h-0 flex-1 flex-col pt-7"
            >
              <div ref="mobileScrollAreaRef" class="min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-1 pb-5">
                <div
                  v-if="isAuthenticated && !isCheckingSession"
                  ref="mobileAccountActionsRef"
                  data-mobile-account-actions
                  class="space-y-2"
                >
                  <motion.div v-bind="mobileMenuItemMotion(0.08, accountMenuLastItemDelay)">
                    <div
                      data-mobile-account-card
                      class="harbor-ghost-action relative flex w-full items-center gap-3 rounded-2xl px-3 py-2 text-left"
                    >
                      <button
                        type="button"
                        class="absolute inset-0 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-subtle"
                        :aria-label="t('nav.accountInformation')"
                        @click="handleGoToPage('/account/me')"
                      />
                      <span
                        class="pointer-events-none relative flex size-11 shrink-0 items-center justify-center rounded-xl border-2 p-1"
                        :class="[ownStatusOption.chipClass, ownStatusOption.borderClass]"
                      >
                        <img
                          v-if="avatarUrl"
                          :src="avatarUrl"
                          alt=""
                          class="size-full rounded-[0.55rem] object-cover"
                        />
                        <CircleUserRound v-else class="size-5" />
                        <span
                          v-if="ownStatus"
                          class="absolute -bottom-0.5 -right-0.5 size-3.5 rounded-full border-[3px] border-harbor-surface"
                          :class="ownStatusOption.dotClass"
                        />
                      </span>
                      <span class="pointer-events-none min-w-0 flex-1">
                        <span class="block truncate font-semibold text-harbor-ink">{{ accountName }}</span>
                        <button
                          v-if="nickname"
                          type="button"
                          data-copy-nickname
                          class="pointer-events-auto relative mt-0.5 inline-flex max-w-full items-center gap-1 rounded-md text-xs font-medium text-harbor-ink-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-subtle"
                          :aria-label="
                            isNicknameCopied
                              ? t('nav.nicknameCopied')
                              : t('nav.copyNickname', { nickname: `@${nickname}` })
                          "
                          @click="copyNickname"
                        >
                          <span class="truncate">@{{ nickname }}</span>
                          <Check v-if="isNicknameCopied" class="size-3 shrink-0" />
                          <Copy v-else class="size-3 shrink-0" />
                        </button>
                      </span>
                      <ChevronRight class="pointer-events-none size-4 text-harbor-muted" />
                    </div>
                    <div v-if="ownStatus" ref="mobileStatusRef" data-mobile-status class="mt-2 px-1">
                      <button
                        type="button"
                        data-mobile-status-toggle
                        class="flex min-h-11 w-full items-center gap-2 rounded-xl border border-harbor-line bg-harbor-surface px-3 text-left text-sm font-semibold text-harbor-ink"
                        :aria-expanded="isMobileStatusOpen"
                        aria-controls="mobile-status-options"
                        @click="isMobileStatusOpen = !isMobileStatusOpen"
                      >
                        <span class="size-2.5 shrink-0 rounded-full" :class="ownStatusOption.dotClass" />
                        <span class="min-w-0 flex-1 truncate"
                          ><span class="sr-only">{{ t('nav.status') }}: </span
                          >{{ ownStatus ? ownStatusOption.label : t('nav.status') }}</span
                        >
                        <ChevronDown
                          class="size-4 shrink-0 text-harbor-muted transition-transform duration-200"
                          :class="{ 'rotate-180': isMobileStatusOpen }"
                        />
                      </button>
                      <div
                        id="mobile-status-options"
                        class="grid transition-[grid-template-rows] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
                        :class="isMobileStatusOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'"
                      >
                        <div class="min-h-0 overflow-hidden" :inert="!isMobileStatusOpen">
                          <div
                            data-mobile-status-options
                            role="radiogroup"
                            :aria-label="t('nav.status')"
                            class="mt-1 space-y-0.5 rounded-xl border border-harbor-line bg-harbor-surface p-1"
                          >
                            <button
                              v-for="option in USER_STATUS_OPTIONS"
                              :key="option.value"
                              type="button"
                              role="radio"
                              :aria-checked="option.value === ownStatus"
                              :data-status-option="option.value"
                              class="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left"
                              :class="option.value === ownStatus ? 'bg-harbor-hover' : ''"
                              @click="selectMobileStatus(option.value)"
                            >
                              <span class="size-2.5 shrink-0 rounded-full" :class="option.dotClass" />
                              <span class="min-w-0 flex-1 text-sm font-semibold text-harbor-ink">{{
                                option.label
                              }}</span>
                              <Check v-if="option.value === ownStatus" class="size-4 shrink-0 text-harbor-icon" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </motion.div>
                  <motion.div v-bind="mobileMenuItemMotion(0.14, accountMenuLastItemDelay)">
                    <button
                      type="button"
                      class="harbor-ghost-action flex min-h-11 w-full items-center rounded-xl px-3 text-left font-semibold text-harbor-ink-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-subtle"
                      @click="handleGoToPage('/dashboard')"
                    >
                      {{ t('common.dashboard') }}
                    </button>
                  </motion.div>
                  <motion.div v-bind="mobileMenuItemMotion(0.2, accountMenuLastItemDelay)">
                    <button
                      type="button"
                      class="harbor-ghost-action flex min-h-11 w-full items-center rounded-xl px-3 text-left font-semibold text-harbor-ink-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-subtle"
                      @click="handleGoToFriends"
                    >
                      {{ t('nav.friends') }}
                    </button>
                  </motion.div>
                </div>
                <template v-if="showMarketingNavigation || (isClosingMobileMenu && !isAuthenticated)">
                  <div data-mobile-public-navigation class="flex min-h-full flex-col justify-center gap-7 px-2 py-6">
                    <div>
                      <motion.div v-bind="mobileMenuItemMotion(0.08)">
                        <p class="text-xs font-semibold uppercase tracking-[0.16em] text-harbor-icon">
                          {{ t('nav.why', { appName: branding.appName }) }}
                        </p>
                      </motion.div>
                      <div class="mt-3 space-y-1">
                        <motion.div
                          v-for="(item, index) in whyOpenMeetItems"
                          :key="item.title"
                          v-bind="mobileMenuItemMotion(0.14 + index * 0.06)"
                        >
                          <button
                            type="button"
                            class="harbor-ghost-action flex min-h-11 w-full items-center justify-between rounded-xl px-3 text-left text-lg font-semibold text-harbor-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-subtle"
                            @click="handleGoToPage(item.path)"
                          >
                            {{ item.title }}
                          </button>
                        </motion.div>
                      </div>
                    </div>

                    <div>
                      <motion.div v-bind="mobileMenuItemMotion(0.38)">
                        <p class="text-xs font-semibold uppercase tracking-[0.16em] text-harbor-icon">
                          {{ t('nav.howToDeploy') }}
                        </p>
                      </motion.div>
                      <div class="mt-3 space-y-1">
                        <motion.div
                          v-for="(item, index) in deploymentItems"
                          :key="item.title"
                          v-bind="mobileMenuItemMotion(0.44 + index * 0.06)"
                        >
                          <button
                            type="button"
                            disabled
                            class="flex min-h-11 w-full items-center justify-between rounded-xl px-3 text-left text-lg font-semibold text-harbor-muted"
                          >
                            {{ item.title }}
                            <span class="text-xs font-medium uppercase tracking-[0.12em] text-harbor-faint">{{
                              t('common.soon')
                            }}</span>
                          </button>
                        </motion.div>
                      </div>
                    </div>
                  </div>
                </template>
              </div>

              <div class="shrink-0 space-y-3 border-t border-harbor-line pt-5">
                <motion.div
                  v-if="!isMeetingPage"
                  v-bind="
                    mobileMenuItemMotion(
                      isAuthenticated ? 0.26 : 0.62,
                      isAuthenticated ? accountMenuLastItemDelay : undefined,
                    )
                  "
                >
                  <Button
                    type="button"
                    variant="soft-primary"
                    class="min-h-11 w-full"
                    :disabled="isAuthBusy"
                    @click="handleStartMeeting"
                  >
                    <Phone class="size-4" />
                    {{ t('common.startMeeting') }}
                  </Button>
                </motion.div>
                <div v-if="isAuthenticated && !isCheckingSession" class="space-y-2">
                  <motion.div v-bind="mobileMenuItemMotion(0.26, accountMenuLastItemDelay)">
                    <button
                      type="button"
                      class="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-left font-semibold text-harbor-ink-soft transition-colors hover:bg-harbor-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-subtle"
                      :disabled="isAuthBusy"
                      @click="handleLogout"
                    >
                      <LoadingRipple v-if="isLoggingOut" size="sm" />
                      <LogOut v-else class="size-4" />
                      {{ t('common.logOut') }}
                    </button>
                  </motion.div>
                </div>
                <div class="flex items-center justify-end gap-3">
                  <motion.div v-if="!isAuthenticated" v-bind="mobileMenuItemMotion(0.68)" class="flex-1">
                    <Button
                      data-mobile-login
                      class="harbor-ghost-action min-h-11 w-full rounded-full border border-harbor-line bg-harbor-surface text-harbor-ink-soft"
                      :disabled="isAuthBusy"
                      @click="handleGoToLogin"
                    >
                      <LoadingRipple v-if="isAuthenticating" size="sm" />
                      <template v-else>
                        <LogInAnimated :size="16" animate-on-hover animate-on-tap trigger-target="parent" />
                        {{ t('common.logIn') }}
                      </template>
                    </Button>
                  </motion.div>
                  <motion.div v-if="!isAuthenticated" v-bind="mobileMenuItemMotion(0.74)">
                    <a
                      href="https://github.com/pythonPlant12/openmeet"
                      target="_blank"
                      rel="noreferrer"
                      class="inline-flex size-11 items-center justify-center rounded-full bg-harbor-hover text-harbor-icon transition-colors hover:bg-harbor-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-subtle"
                      :aria-label="t('nav.openSource')"
                    >
                      <Github class="size-5" />
                    </a>
                  </motion.div>
                </div>
                <motion.div
                  v-if="isMeetingPage"
                  v-bind="mobileMenuItemMotion(isAuthenticated ? 0.32 : 0.74, isAuthenticated ? 0.32 : 0.74)"
                >
                  <Button
                    type="button"
                    variant="danger"
                    class="min-h-11 w-full"
                    :disabled="isAuthBusy"
                    @click="handleQuitMeeting"
                  >
                    <LogOut class="size-4" />
                    {{ t('common.quitMeeting') }}
                  </Button>
                </motion.div>
              </div>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  </motion.nav>
</template>
