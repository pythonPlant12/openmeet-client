import { computed } from 'vue';

import { useWebrtc } from '@/composables/useWebrtc';
import { type PoorConnection, selectConnectionWarning } from '@/lib/connection-warning';

/**
 * The active call's connection banner, read by every place that shows the call: the call screen and its full screen
 * view, the popout, and the mini call. `poorConnection` is set only while the poor-quality warning is the banner.
 */
export function useConnectionWarning() {
  const { state, isReconnecting, connectionQuality, connectionQualityReason, packetLossRatio } = useWebrtc();
  const warning = computed(() =>
    selectConnectionWarning({
      state: state.value,
      isReconnecting: isReconnecting.value,
      connectionQuality: connectionQuality.value,
      connectionQualityReason: connectionQualityReason.value,
      packetLossRatio: packetLossRatio.value,
    }),
  );
  const connectionBanner = computed(() =>
    warning.value?.kind === 'joining' || warning.value?.kind === 'reconnecting' ? warning.value.kind : null,
  );
  const poorConnection = computed<PoorConnection | null>(() =>
    warning.value?.kind === 'poor'
      ? { reason: warning.value.reason, packetLossPercent: warning.value.packetLossPercent }
      : null,
  );
  return { connectionBanner, poorConnection };
}
