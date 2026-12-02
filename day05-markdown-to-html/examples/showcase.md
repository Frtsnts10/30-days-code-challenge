---
title: md2html Showcase
description: Everything the built-in template can render, in one page.
author: Filbert
date: 2026-11-25
---
# md2html Showcase

Markdown with **bold**, *italic*, ~~strikethrough~~, `inline code`, a [link](https://go.dev) and a bare URL: https://github.com.

> [!TIP]
> Use `--toc` to get the sticky sidebar you see on wide screens.

## Lists

- Fast: a single static binary
- Safe: raw HTML is escaped by default
  - nested items work too
1. Write Markdown
2. Run `md2html`

- [x] Parse Markdown
- [ ] Take over the world

## Code

```go
package main

import "fmt"

func main() {
	fmt.Println("Hello from Day 5!") // greet
}
```

## Table

| Feature | Supported | Notes |
|:--|:-:|--:|
| Tables | ✅ | with alignment |
| Task lists | ✅ | GitHub style |
| Alerts | ✅ | NOTE, TIP, WARNING… |

## Quotes

> Simplicity is prerequisite for reliability.
> — Edsger W. Dijkstra

> [!WARNING]
> `--unsafe` keeps raw HTML. Only use it for files you trust.

---

That's all, folks!
