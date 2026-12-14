# 💽 Disk Space Analyzer (`dua`) — Day 17 / 30

A fast, dependency-free disk space analyzer written in Go. Point it at a folder and it shows the biggest sub-folders as coloured bar charts, the largest individual files and a breakdown by file type, so you can see where your disk went.

- Concurrent scan (bounded worker pool), never follows symlinks (no loops, no double counting)
- Colour-coded bars: red = hog, yellow/cyan/green = progressively smaller (colours auto-disable when piped or with `NO_COLOR`)
- Keeps going past unreadable paths and reports them at the end
- `-json` output for scripting, `-exclude` globs, Ctrl+C aware

## Prerequisites

- Go 1.22+ (standard library only, nothing to install)

## Clone & build

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day17-disk-space-analyzer
go build -o dua .
```

## Usage

```
dua [flags] [directory]      # default: current directory

  -n int         folders shown per level (default 10)
  -depth int     folder levels to show (default 2)
  -files int     largest files to list, 0 = hide (default 10)
  -types int     file types to list, 0 = hide (default 5)
  -width int     bar width in characters (default 30)
  -exclude glob  name pattern to skip, repeatable (e.g. -exclude node_modules -exclude '*.log')
  -json          print JSON instead of a report
  -no-color      disable colours
```

### Example

```
$ ./dua -n 3 -depth 2 -files 2 -types 3 ~/projects
/home/me/projects  7.2 MiB  (254 files)

Largest folders
api/                         ████████████▍░░░░░░░░░░░░░░░░░  41.1%    3.0 MiB
  internal/                  ▏░░░░░░░░░░░░░░░░░░░░░░░░░░░░░   0.2%   13.4 KiB
.git/                        ███████▉░░░░░░░░░░░░░░░░░░░░░░  26.1%    1.9 MiB
  objects/                   ███████▋░░░░░░░░░░░░░░░░░░░░░░  25.5%    1.8 MiB
web/                         ██████░░░░░░░░░░░░░░░░░░░░░░░░  20.0%    1.4 MiB
… 14 more folder(s)

Largest files
     3.0 MiB  api/server
     1.0 MiB  web/vendor.whl

By file type
  (none)     ████████████▏░░░░░░░  60.4%  4.4 MiB (67 files)
  .whl       ███▊░░░░░░░░░░░░░░░░  18.9%  1.4 MiB (3 files)
```

Sizes are the apparent file sizes (like `ls -l`), not blocks on disk; hard links are counted per path.

## Tests

```bash
go vet ./... && go test -race ./...
```

## Structure

```
day17-disk-space-analyzer/
├── main.go                    # CLI flags, signal handling, exit codes
├── internal/
│   ├── scan/                  # concurrent walker + aggregation (and tests)
│   └── report/                # terminal bars, human sizes, JSON (and tests)
├── go.mod
└── README.md
```

## License

MIT — see [../LICENSE](../LICENSE).
