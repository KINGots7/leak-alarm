# Leak Alarm app

Vite + React + TypeScript single-page app. It uses `HashRouter` with `base: "./"`, so the `dist/` folder works on any static host.

```sh
npm run dev     # from repo root
npm run build   # → app/dist
```

Config comes from `src/config.ts` (`VITE_CONTRACT_ID`, `VITE_RPC_URL`, `VITE_NETWORK_PASSPHRASE`, `VITE_TOKEN_ID`, `VITE_FRIENDBOT_URL`). The deployed testnet values are the defaults; see `.env.example`.

- argon2id (64 MB) runs in a Web Worker (`src/lib/kdf.worker.ts`), so the UI stays responsive.
- Board and alarm reads are simulations and need no wallet.
- Issuers sign with Freighter or a friendbot-funded demo issuer. Demo-issuer secrets are kept in localStorage so the same browser can refund later (testnet only).
- Claim payout options: Freighter, a pasted address (a throwaway relay account pays the fee; the signature binds the payout to the pasted address), or a fresh in-browser account whose secret is shown once.
- Before signing, the app checks the claim message it computes locally against the contract's `claim_message` simulation.
- Demo content lives in `src/demo/demoData.ts`. The leaked-paper image is `public/demo/leaked-paper-lagos.svg`.
