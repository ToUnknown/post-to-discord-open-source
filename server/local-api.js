import { createGenerationHandler } from "./generation.js";
import { createPostHandler } from "./local-discord.js";
import { createSettingsHandler } from "./settings.js";
import { handleLinkPreviews } from "./link-preview.js";

export function localApiPlugin() {
  const settings = createSettingsHandler();
  const generate = createGenerationHandler();
  const post = createPostHandler();
  const middleware = async (request, response, next) => {
    const pathname = new URL(request.url, "http://localhost").pathname;
    if (pathname === "/api/settings") return settings(request, response);
    if (pathname === "/api/generate") return generate(request, response);
    if (pathname === "/api/post") return post(request, response);
    if (pathname === "/api/link-previews") return handleLinkPreviews(request, response);
    return next();
  };
  return { name: "post-to-discord-local-api", configureServer(server) { server.middlewares.use(middleware); }, configurePreviewServer(server) { server.middlewares.use(middleware); } };
}
