import adapter from "@sveltejs/adapter-bun";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";
import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vite";
export default defineConfig({
  plugins: [sveltekit({ preprocess: vitePreprocess(), adapter: adapter() })],
  ssr: { noExternal: ["@simplewebauthn/server", "@simplewebauthn/browser"] },
  server: { host: "127.0.0.1" },
});
