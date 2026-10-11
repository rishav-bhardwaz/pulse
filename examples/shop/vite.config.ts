import react from "@vitejs/plugin-react";
import { defaultClientConditions, defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  // Use the workspace packages' TypeScript sources directly, as Bun does.
  resolve: { conditions: ["bun", ...defaultClientConditions] },
  build: { sourcemap: true, emptyOutDir: true },
});
