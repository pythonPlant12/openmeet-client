import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';

function sameNickname(first: string | null, second: string) {
  return first?.toLowerCase() === second.toLowerCase();
}

/**
 * Profile addresses: `/account/<nickname>` shows that person's profile in the workspace. The dashboard and the
 * profile routes render the same workspace, so changing between them keeps it mounted.
 */
export function useProfileAddress() {
  const route = useRoute();
  const router = useRouter();

  /** The nickname in the address, or null outside a profile address. */
  const nickname = computed(() =>
    route.name === 'profile' && typeof route.params.nickname === 'string' ? route.params.nickname : null,
  );

  function isAt(value: string) {
    return sameNickname(nickname.value, value);
  }

  /** Puts a profile opened from the workspace in the address bar, so Back closes it. */
  function show(value: string) {
    if (!value || isAt(value)) return;
    void router.push({ name: 'profile', params: { nickname: value } });
  }

  /**
   * Leaves the profile address for the route before it. A profile link opened in a new tab has no route before it,
   * so it returns to the dashboard. Resolves once the route has changed.
   */
  async function leave() {
    if (!nickname.value) return;
    if (!router.options.history.state.back) {
      await router.replace('/dashboard');
      return;
    }
    await new Promise<void>((resolve) => {
      const removeHook = router.afterEach(() => {
        removeHook();
        resolve();
      });
      router.back();
    });
  }

  return { nickname, isAt, show, leave };
}
