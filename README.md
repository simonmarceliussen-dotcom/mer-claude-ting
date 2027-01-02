# mer-claude-ting

ting for claude

## My Claude token usage

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="cards/usage-dark-bc7a9ba98b.svg">
  <source media="(prefers-color-scheme: light)" srcset="cards/usage-light-bc7a9ba98b.svg">
  <img alt="Claude token usage card with total tokens, a split by model and tokens per week" src="cards/usage-light-bc7a9ba98b.svg" width="800">
</picture>

<!-- usage:start -->
| Model | Input | Output | Cache write | Cache read | Total | At API prices |
|---|---:|---:|---:|---:|---:|---:|
| Opus 5.6 | 149,675 | 8,089,638 | 92,559,423 | 968,917,598 | 1,069,716,334 | $838.95 |
| Opus 5.5 | 46,010 | 5,230,047 | 21,826,458 | 829,083,207 | 856,185,722 | $445.21 |
| Fable 5.2 | 340 | 796,331 | 3,230,888 | 66,938,456 | 70,966,015 | $96.94 |
| Haiku 5.5 | 10,221,963 | 826,059 | 467,358 | 597,240 | 12,112,620 | $3.23 |
| Sonnet 5.6 | 28 | 16,929 | 121,941 | 1,056,201 | 1,195,099 | $0.58 |
| **All models** | **10,418,016** | **14,959,004** | **118,206,068** | **1,866,592,702** | **2,010,175,790** | **$1,384.91** |

| Week starting | Tokens |
|---|---:|
| 28 Dec 2026 | 1,095,020,585 |
| 21 Dec 2026 | 4,768,115 |
| 14 Dec 2026 | 323,820,630 |
| 7 Dec 2026 | 3,537,304 |
| 30 Nov 2026 | 190,056,000 |
| 23 Nov 2026 | 144,608,409 |
| 16 Nov 2026 | 1,875,134 |
| 9 Nov 2026 | 69,593,585 |
| 2 Nov 2026 | 141,714,255 |
| 21 Sep 2026 | 35,181,773 |

Updated 2 Jan 2027 from 15 sessions.
<!-- usage:end -->

### What the numbers mean

- **Input** and **output** are the tokens sent to and written by Claude.
- **Cache write** and **cache read** are context stored in and re-read from the prompt cache. Every step of a long session re-reads its whole context, so cache reads make up most of the total.
- **At API prices** is what the same usage would cost at Anthropic's list prices for the API. It is not what a subscription costs.
- **Not split by model**, when it shows up, is usage from a turn that was still running at the last update. The next update moves it to the right model.
- Weeks start on Monday, Norwegian time.

### How it updates

Each Claude Code session on claude.ai keeps a running count of its tokens, and records them per model whenever a turn finishes. To refresh the card, open a Claude session with this repo and say "update my token usage". It copies those counts into `usage/snapshots.jsonl` and runs `node scripts/build.mjs`, which draws the cards and fills in the tables above. Only numbers are stored here, never conversation text. The steps are in [CLAUDE.md](CLAUDE.md).

### Counting Claude Code on your own computer

Sessions that run on your own computer keep their logs there, so the cloud update can't see them. `scripts/collect-local.mjs` reads the token counts from those logs, never the conversations, and adds them to the card. It needs Node.js and a copy of this repo on that computer:

```bash
git clone https://github.com/simonmarceliussen-dotcom/mer-claude-ting
cd mer-claude-ting
node scripts/collect-local.mjs --push
```

Run the last command again whenever you want to add new local usage, or let your computer run it on a schedule, for example every Saturday morning just before the cloud update. It uses no Claude usage, and running it twice never counts anything twice. The logs leave out a few small background calls Claude Code makes, so local numbers come out about 10% lower than what was really used.

### Use it somewhere else

Paste this into any README, for example your profile README, to show a small badge:

```markdown
![Claude tokens](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Fsimonmarceliussen-dotcom%2Fmer-claude-ting%2Fmain%2Fusage%2Fbadge.json)
```
