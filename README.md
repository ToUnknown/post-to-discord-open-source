# Post to Discord

A localhost-only Markdown editor for drafting a concise Discord reaction, previewing it, adding images, and sending it to a named Discord destination.

## Install and run

```sh
npm install
npm run dev
```

Open the loopback address printed by Vite. The app does not need an environment file.

## Settings

Use the top-right `Settings` button to add named Discord webhooks and an OpenAI API key. An optional X bearer token enables direct X post context; without it, generation asks OpenAI web search to access X URLs. Settings are stored only in `.local-settings.json`, which is ignored by Git. Saved secret values and webhook URLs are never returned to the browser.

Images remain in the browser until a same-origin request to the local server. The app accepts at most ten signed image data URLs, each up to 10 MiB decoded, with a 40 MiB combined decoded limit.

## Checks

```sh
npm test
npm run build
```
