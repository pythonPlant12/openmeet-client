import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { defineComponent, h, provide, ref } from 'vue';

import { DropdownMenu } from '@/components/ui/dropdown-menu';
import { menuContainerKey } from '@/lib/menu-container';

const RootStub = defineComponent({
  props: { modal: { type: Boolean, default: undefined } },
  setup:
    (props, { slots }) =>
    () =>
      h('div', { 'data-root': '', 'data-modal': String(props.modal) }, slots.default?.()),
});

function mountMenu(inContainer: boolean) {
  const Host = defineComponent({
    setup() {
      if (inContainer) provide(menuContainerKey, { target: ref(null), boundary: ref(null) });
      return () => h(DropdownMenu);
    },
  });
  return mount(Host, { global: { stubs: { DropdownMenuRoot: RootStub } } });
}

describe('DropdownMenu', () => {
  it('stays modal by default', () => {
    expect(mountMenu(false).get('[data-root]').attributes('data-modal')).toBe('undefined');
  });

  it('is not modal inside a menu container, so a popout window keeps its pointer input', () => {
    expect(mountMenu(true).get('[data-root]').attributes('data-modal')).toBe('false');
  });
});
