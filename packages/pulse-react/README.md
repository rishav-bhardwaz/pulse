# @rishav-bhardwaz/pulse-react

React bindings for pulse: provider, error boundary, React 19 root error handlers, flag and route hooks.

```tsx
// flags.ts - shared by server and client
export const FLAGS = defineFlags({
  checkout: {
    variants: ["classic", "one-page"],
    default: "classic",
    rollout: { classic: 50, "one-page": 50 },
  },
});
export const { useFlag } = createFlagHooks(FLAGS);

// Checkout.tsx
const variant = useFlag("checkout"); // "classic" | "one-page"
```

See the [pulse README](../../README.md) and [architecture](../../docs/ARCHITECTURE.md).
