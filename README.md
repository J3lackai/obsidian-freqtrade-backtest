# Freqtrade Backtest Tables

An Obsidian plugin that turns raw [Freqtrade](https://www.freqtrade.io/) backtest output into clean, readable tables.

## Features

- Paste raw backtest output from a terminal, and it is automatically wrapped in a `backtest` code block.
- Renders every Freqtrade table: `BACKTESTING REPORT`, `LEFT OPEN TRADES REPORT`, `ENTER TAG STATS`, `EXIT REASON STATS`, `MIXED TAG STATS`, `SUMMARY METRICS`, and `STRATEGY SUMMARY`.
- Keeps all numbers from the original output.
- Splits the combined `Win Draw Loss Win%` column into four separate compact columns.
- Moves pairs with 0 trades to the end of the pair list (before `TOTAL`).
- Shows only the percentage in the `Drawdown` column of `STRATEGY SUMMARY`; the dollar amount stays available in the raw block.
- Renders section headings inside `SUMMARY METRICS` (such as `Wallet based Metrics`) as bold, full-width rows.
- Handles Obsidian's quirk where a fenced code block on the very first line of a note is not parsed.

## Usage

1. Run a backtest in Freqtrade.
2. Select and copy the output from the terminal.
3. Paste it into an Obsidian note. The plugin wraps it automatically:

````markdown
```backtest
Result for strategy ExampleStrategy
                                                BACKTESTING REPORT
┏━━━━━━━━━━━━━━━━┳━━━━━━━━┳━━━━━━━━━━━━━━┳━━━━━━━━━━━━━━━━━┳━━━━━━━━━━━━━━┳━━━━━━━━━━━━━━┳━━━━━━━━━━━━━━━━━━━━━━━━┓
┃           Pair ┃ Trades ┃ Avg Profit % ┃ Tot Profit USDT ┃ Tot Profit % ┃ Avg Duration ┃  Win  Draw  Loss  Win% ┃
┡━━━━━━━━━━━━━━━━╇━━━━━━━━╇━━━━━━━━━━━━━━╇━━━━━━━━━━━━━━━━━╇━━━━━━━━━━━━━━╇━━━━━━━━━━━━━━╇━━━━━━━━━━━━━━━━━━━━━━━━┩
│  ICP/USDT:USDT │     62 │        12.83 │         262.619 │       656.55 │      0:20:00 │   43     0    19  69.4 │
│   OP/USDT:USDT │      9 │        63.72 │          58.699 │       146.75 │      1:01:00 │    9     0     0   100 │
│  UNI/USDT:USDT │     18 │        30.86 │          51.058 │       127.65 │      0:54:00 │   14     0     4  77.8 │
│  ARB/USDT:USDT │     11 │        48.26 │          40.506 │       101.27 │      1:17:00 │    7     0     4  63.6 │
│          TOTAL │    231 │        15.38 │         286.668 │       716.67 │      0:45:00 │  144     0    87  62.3 │
└────────────────┴────────┴──────────────┴─────────────────┴──────────────┴──────────────┴────────────────────────┘
```
````

The rendered note shows styled tables in Reading view and in Live Preview (when the cursor is outside the code block).

### Commands

- **Wrap backtest from clipboard** — wraps the clipboard content into a `backtest` code block at the cursor.
- **Add blank line before backtest block at top of note** — fixes notes where the block starts on line 1.

## Settings

- **Auto-wrap on paste** — enabled by default.

## Installation

### Community plugins

Search for "Freqtrade Backtest Tables" in Settings → Community plugins → Browse (once published).

### Manual installation

Copy `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/J3lackai/obsidian-freqtrade-backtest/releases/latest) into `<vault>/.obsidian/plugins/freqtrade-backtest/`, then enable the plugin in Settings → Community plugins.

## Notes and limitations

- Freqtrade itself truncates long cell contents with `…`; the plugin cannot recover truncated values.
- The original raw output remains inside the code block. In Live Preview, placing the cursor inside the block shows the source.
- Wide tables scroll horizontally.

## License

MIT

This project is not affiliated with the [Freqtrade](https://www.freqtrade.io/) project.
