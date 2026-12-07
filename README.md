# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/hirosimasaki77-cpu/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/hirosimasaki77-cpu/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Radar takes a sealed DefiLlama snapshot and ranks every pre-token protocol in it by the implied value its launch would carry — then shows how to farm each one before any token exists. The board holds all 40 watchlist protocols plus 186 pre-token protocols below the watchlist floor (every rankable one the snapshot holds), each scored by a single transparent model — TVL, seven-day growth, age with no token, and chain breadth — with a six-step farm plan per protocol. The dashboard is a static page with no network at all: the ranked board, a detail view per protocol, and filters by category, chain, and token status.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input token-radar-01-kit/input/snapshot.json
```

Requires Node.js 22.18 or later. The program reads the sealed snapshot and writes `board.json`, `data.js`, `dashboard/`, `screenshots/`, and `dossier.json` into the output directory, deterministically — two runs write the same bytes.

---

Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards
