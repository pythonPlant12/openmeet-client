import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { toast as sonnerToast } from 'vue-sonner';

import { Toaster, toast, type ToastVariant } from '@/components/ui/toast';

// Animated icons run motion-v's viewport observer, which jsdom lacks; the stub names the icon it stands for.
vi.mock('@respeak/lucide-motion-vue', async () => {
  const { defineComponent, h } = await import('vue');
  const iconStub = (name: string) =>
    defineComponent({
      setup() {
        return () => h('svg', { 'data-lucide': name });
      },
    });

  return {
    BadgeAlertAnimated: iconStub('badge-alert'),
    BellAnimated: iconStub('bell'),
    CircleCheckAnimated: iconStub('circle-check'),
    CircleXAnimated: iconStub('circle-x'),
  };
});

let wrapper: VueWrapper | undefined;

afterEach(async () => {
  sonnerToast.dismiss();
  wrapper?.unmount();
  wrapper = undefined;
  document.body.innerHTML = '';
});

async function showToast(variant: ToastVariant) {
  wrapper = mount(Toaster, { attachTo: document.body });
  await nextTick();
  toast({ title: `A ${variant} notification`, variant });
  await flushPromises();
  await nextTick();
  const icon = document.querySelector<HTMLElement>('[data-sonner-toast] [data-toast-icon]');
  if (!icon) throw new Error(`no toast icon rendered for ${variant}`);
  return icon;
}

describe('Toaster', () => {
  it.each([
    { variant: 'success', icon: 'circle-check', color: 'text-harbor-success', disc: 'bg-harbor-success-soft' },
    { variant: 'warning', icon: 'badge-alert', color: 'text-harbor-warning', disc: 'bg-harbor-warning-soft' },
    { variant: 'destructive', icon: 'circle-x', color: 'text-harbor-danger', disc: 'bg-harbor-danger-soft' },
    { variant: 'default', icon: 'bell', color: 'text-harbor-accent', disc: 'bg-harbor-accent-soft' },
  ] as const)('shows a $variant notification with its own icon and Harbor color', async ({ variant, icon, color, disc }) => {
    const toastIcon = await showToast(variant);

    expect(toastIcon.querySelector('svg')?.getAttribute('data-lucide')).toBe(icon);
    expect(toastIcon.classList).toContain(color);
    expect(toastIcon.classList).toContain(disc);
  });
});
