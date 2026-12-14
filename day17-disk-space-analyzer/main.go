// dua: a fast disk space analyzer that shows your biggest folders as bars.
package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"strings"
	"time"

	"github.com/Frtsnts10/30-days-code-challenge/day17-disk-space-analyzer/internal/report"
	"github.com/Frtsnts10/30-days-code-challenge/day17-disk-space-analyzer/internal/scan"
)

type listFlag []string

func (l *listFlag) String() string     { return strings.Join(*l, ",") }
func (l *listFlag) Set(v string) error { *l = append(*l, v); return nil }

func main() { os.Exit(run(os.Args[1:])) }

func run(args []string) int {
	fs := flag.NewFlagSet("dua", flag.ContinueOnError)
	fs.Usage = func() {
		fmt.Fprintln(os.Stderr, "Usage: dua [flags] [directory]   (default: current directory)")
		fs.PrintDefaults()
	}
	var exclude listFlag
	top := fs.Int("n", 10, "folders shown per level")
	depth := fs.Int("depth", 2, "folder levels to show")
	files := fs.Int("files", 10, "largest files to list (0 = hide)")
	exts := fs.Int("types", 5, "file types to list (0 = hide)")
	width := fs.Int("width", 30, "bar width in characters")
	asJSON := fs.Bool("json", false, "print JSON instead of a report")
	noColor := fs.Bool("no-color", false, "disable colours")
	fs.Var(&exclude, "exclude", "glob of names to skip, e.g. node_modules (repeatable)")
	if err := fs.Parse(args); err != nil {
		if err == flag.ErrHelp {
			return 0
		}
		return 2
	}
	if fs.NArg() > 1 {
		fmt.Fprintln(os.Stderr, "error: expected at most one directory")
		return 2
	}
	if *top < 1 || *depth < 1 || *width < 5 || *files < 0 || *exts < 0 {
		fmt.Fprintln(os.Stderr, "error: -n and -depth must be >= 1, -width >= 5, -files and -types >= 0")
		return 2
	}
	root := "."
	if fs.NArg() == 1 {
		root = fs.Arg(0)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	start := time.Now()
	res, err := scan.Scan(ctx, root, scan.Options{Exclude: exclude, TopFiles: *files})
	if err != nil {
		if ctx.Err() != nil {
			fmt.Fprintln(os.Stderr, "interrupted")
			return 130
		}
		fmt.Fprintf(os.Stderr, "error: cannot scan %q: %v\n", root, err)
		return 1
	}
	o := report.Options{Depth: *depth, Top: *top, Files: *files, Exts: *exts, BarWidth: *width}
	if *asJSON {
		if err := report.JSON(os.Stdout, res, o); err != nil {
			fmt.Fprintln(os.Stderr, "error:", err)
			return 1
		}
		return 0
	}
	st, _ := os.Stdout.Stat()
	tty := st != nil && st.Mode()&os.ModeCharDevice != 0
	o.Color = tty && !*noColor && os.Getenv("NO_COLOR") == ""
	report.Text(os.Stdout, res, o)
	fmt.Fprintf(os.Stderr, "\nscanned in %s\n", time.Since(start).Round(time.Millisecond))
	return 0
}
