import { defineFlags } from "@rishav-bhardwaz/pulse-flags";

export const FLAGS = defineFlags({
  checkout: {
    variants: ["classic", "one-page"],
    default: "classic",
    rollout: { classic: 50, "one-page": 50 },
  },
});
