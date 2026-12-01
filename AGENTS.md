# AGENTS.md

Notes for AI coding agents working in this repository.

## Layout

- `packages/hypeframe` is the published npm package. Source in `src/`, tests in `test/`, bundle in `dist/` (built,
  not committed).
- `packages/protocol` holds the shapes shared with the gateway and the web. It is inlined into the bundle.
- `script/build.ts` and `script/release.ts` run with Bun.

## Commands

```bash
npm run typecheck   # tsc (TypeScript 7)
npm test            # node --test through tsx
npm run build       # Bun.build -> packages/hypeframe/dist/index.js
npm run dev -- <command>
```

Run typecheck and tests after every change.

## Rules

- The package must run on **plain Node.js 20.3+**, and the same code also runs inside the standalone binary on the
  **Bun runtime**. Use Node APIs only (no `Bun.*` in `packages/`) and check both: `npm test`, then
  `npx bun run script/build.ts --compile host` and run the binary from an empty folder.
- Nothing in `packages/` may assume `node_modules` next to it at runtime (the binary has none): optional modules are
  imported dynamically with a fallback, like `ffmpeg-static` in `render/ffmpeg.ts`.
- **Never change wire names or `EngineError` texts** in `packages/protocol`. The deployed gateway and web depend on
  them. Wire and on-disk field names are Indonesian on purpose (`halo`, `perintah`, `kabar`, `status.json` fields).
- **Never loosen security checks**: allowed command kinds, `127.0.0.1` binding, CORS origin, ticket HMAC, Chrome host
  resolver rules, ZIP path checks, the pairing link built locally from the web origin and a valid code.
- **Never print or log a secret.** Tokens go through `mask()` in `src/ui/log.ts`; do not add new places that print the
  account file, tickets or keys.
- Terminal text goes through `t()` with both `id` and `en` entries. Log with `log.info/ok/warn/error/detail`.
- Code that runs inside Chrome (`page.evaluate`) is kept as a plain JavaScript string, so no transpiler helper leaks
  into the page.
- Code, file names and comments in English. Keep functions small and comments about *why*.
