# Gather

Gather is a small, open-source Discord alternative MVP for text conversations. Create a community, join servers, chat in channels, or message someone directly. The original Rust learning guide remains available in [`rust.html`](rust.html).

## Run it

Requires Node.js 20 or newer. No packages or build step are needed.

```sh
npm start
```

Open [http://localhost:3000](http://localhost:3000). Set `PORT` to choose another listening port. By default, accounts, sessions, servers, channels, and messages are stored in `data/chat.json`; set `CHAT_DATA_FILE` to use a different location. Back up this file regularly.

For internet-facing deployments, put the app behind a TLS-terminating reverse proxy and restrict write access to the data directory. Session cookies are HTTP-only and same-site; use HTTPS in production.

## Included

- Username/password registration, login, and logout
- Discoverable servers with membership, channels, and member lists
- Persisted channel messages and user-to-user direct messages
- Responsive web interface, with no external runtime dependencies

This MVP intentionally supports text only; it has no voice or video features.

## Test

```sh
npm test
```
