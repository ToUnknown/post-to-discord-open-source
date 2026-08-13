import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { localApiPlugin } from "./server/local-api.js";

export default defineConfig({
  plugins: [react(), localApiPlugin()],
  server: {
    host: "127.0.0.1",
    fs: {
      deny: [".env", ".env.*", "*.{crt,pem}", "*.key", "**/*.key", "**/.git/**", ".local-settings.json", ".local-settings.*.tmp"],
    },
  },
  preview: { host: "127.0.0.1" },
});
