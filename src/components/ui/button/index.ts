import type { VariantProps } from 'class-variance-authority';
import { cva } from 'class-variance-authority';

export { default as Button } from './Button.vue';

export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-0 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground shadow hover:bg-primary/90',
        destructive: 'liquid-glass-danger',
        outline: 'border border-input bg-background shadow-sm hover:bg-accent hover:text-accent-foreground',
        secondary: 'bg-secondary text-secondary-foreground shadow-sm hover:bg-secondary/80',
        // The primary action is a white pill like the chat header's buttons; a destructive one is the same white pill
        // with red text. No variant paints a red fill.
        accent: 'liquid-glass-primary',
        danger: 'liquid-glass-danger',
        // Tinted actions: soft teal for the main one, such as Start meeting, and soft red for a destructive one.
        'soft-primary': 'harbor-soft-primary',
        'soft-danger': 'harbor-soft-danger',
        ghost: 'harbor-ghost-action',
        link: 'text-primary underline-offset-4 hover:underline',
        // Dialog and confirmation actions: one white pill with a soft shadow. Cancel stays ink with a gray icon;
        // `pill-accent` turns the primary action teal and `pill-danger` a destructive one red. Nothing else differs, so
        // a dialog's buttons never vary in weight, size, or shape.
        pill: 'harbor-pill-button',
        'pill-accent': 'harbor-pill-button harbor-pill-button-accent',
        'pill-danger': 'harbor-pill-button harbor-pill-button-danger',
      },
      size: {
        default: 'h-9 px-4 py-2',
        xs: 'h-7 rounded px-2',
        sm: 'h-8 rounded-md px-3 text-xs',
        lg: 'h-10 rounded-md px-8',
        // The 44px pill for dialog and confirmation actions; the radius comes from the variant.
        pill: 'h-11 px-5 font-semibold',
        icon: 'h-9 w-9',
        'icon-sm': 'size-8',
        'icon-lg': 'size-10',
      },
    },
    compoundVariants: [
      { variant: ['accent', 'danger', 'destructive', 'soft-primary', 'soft-danger'], class: 'rounded-full' },
    ],
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export type ButtonVariants = VariantProps<typeof buttonVariants>;
