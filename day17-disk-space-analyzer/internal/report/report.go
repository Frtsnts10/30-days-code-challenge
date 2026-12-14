// Package report renders scan results for the terminal or as JSON.
package report

import (
	"encoding/json"
	"fmt"
	"io"
	"strings"
	"unicode/utf8"

	"github.com/Frtsnts10/30-days-code-challenge/day17-disk-space-analyzer/internal/scan"
)

// Options controls rendering.
type Options struct {
	Depth    int  // how many directory levels to show
	Top      int  // entries per level
	Files    int  // largest files to list (0 = none)
	Exts     int  // extension rows (0 = none)
	Color    bool // ANSI colours
	BarWidth int
}

// HumanSize formats bytes using binary units.
func HumanSize(n int64) string {
	const unit = 1024
	if n < unit {
		return fmt.Sprintf("%d B", n)
	}
	div, exp := int64(unit), 0
	for m := n / unit; m >= unit && exp < 5; m /= unit {
		div *= unit
		exp++
	}
	return fmt.Sprintf("%.1f %ciB", float64(n)/float64(div), "KMGTPE"[exp])
}

// Bar draws a horizontal bar of width cells filled to frac (0..1).
func Bar(frac float64, width int) string {
	if frac < 0 {
		frac = 0
	}
	if frac > 1 {
		frac = 1
	}
	eighths := int(frac*float64(width)*8 + 0.5)
	if eighths == 0 && frac > 0 {
		eighths = 1 // never hide non-empty entries
	}
	full, part := eighths/8, eighths%8
	partial := []rune(" ▏▎▍▌▋▊▉")
	var b strings.Builder
	b.WriteString(strings.Repeat("█", full))
	used := full
	if part > 0 {
		b.WriteRune(partial[part])
		used++
	}
	b.WriteString(strings.Repeat("░", width-used))
	return b.String()
}

type painter bool

func (p painter) c(code, s string) string {
	if !p {
		return s
	}
	return "\x1b[" + code + "m" + s + "\x1b[0m"
}

// heat picks a colour by share of the total: red = hog, green = small.
func heat(frac float64) string {
	switch {
	case frac >= 0.5:
		return "31"
	case frac >= 0.25:
		return "33"
	case frac >= 0.1:
		return "36"
	}
	return "32"
}

func pad(s string, w int) string {
	if n := utf8.RuneCountInString(s); n < w {
		return s + strings.Repeat(" ", w-n)
	}
	return s
}

func trunc(s string, w int) string {
	r := []rune(s)
	if len(r) <= w {
		return s
	}
	return string(r[:w-1]) + "…"
}

// Text writes the human-readable report.
func Text(w io.Writer, res *scan.Result, o Options) {
	p := painter(o.Color)
	root := res.Root
	fmt.Fprintf(w, "%s  %s  (%d files)\n\n", p.c("1;36", root.Path), p.c("1", HumanSize(root.Size)), root.Files)
	if root.Size == 0 {
		fmt.Fprintln(w, p.c("33", "  Nothing to show: the folder is empty."))
	} else {
		fmt.Fprintln(w, p.c("1", "Largest folders"))
		tree(w, root, root.Size, "", 1, o, p)
	}
	if o.Files > 0 && len(res.TopFiles) > 0 {
		fmt.Fprintf(w, "\n%s\n", p.c("1", "Largest files"))
		for i, f := range res.TopFiles {
			if i >= o.Files {
				break
			}
			rel := strings.TrimPrefix(strings.TrimPrefix(f.Path, root.Path), "/")
			fmt.Fprintf(w, "  %s  %s\n", p.c("33", fmt.Sprintf("%10s", HumanSize(f.Size))), rel)
		}
	}
	if o.Exts > 0 && len(res.Exts) > 0 {
		fmt.Fprintf(w, "\n%s\n", p.c("1", "By file type"))
		for i, e := range res.Exts {
			if i >= o.Exts {
				break
			}
			frac := float64(e.Size) / float64(root.Size)
			fmt.Fprintf(w, "  %s %s %5.1f%%  %s\n", pad(e.Ext, 10), p.c(heat(frac), Bar(frac, 20)), frac*100,
				fmt.Sprintf("%s (%d files)", HumanSize(e.Size), e.Count))
		}
	}
	if n := len(res.Errors); n > 0 {
		fmt.Fprintf(w, "\n%s\n", p.c("33", fmt.Sprintf("⚠ %d path(s) could not be read (sizes may be understated):", n)))
		for i, e := range res.Errors {
			if i == 5 {
				fmt.Fprintf(w, "  … and %d more\n", n-5)
				break
			}
			fmt.Fprintf(w, "  %s\n", e)
		}
	}
}

func tree(w io.Writer, n *scan.Node, total int64, indent string, level int, o Options, p painter) {
	var dirs []*scan.Node
	for _, c := range n.Children {
		if c.IsDir {
			dirs = append(dirs, c)
		}
	}
	shown := dirs
	if len(shown) > o.Top {
		shown = shown[:o.Top]
	}
	for _, c := range shown {
		frac := float64(c.Size) / float64(total)
		name := trunc(c.Name+"/", 28-len(indent))
		fmt.Fprintf(w, "%s%s %s %5.1f%% %10s\n", indent, pad(name, 28-len(indent)),
			p.c(heat(frac), Bar(frac, o.BarWidth)), frac*100, HumanSize(c.Size))
		if level < o.Depth {
			tree(w, c, total, indent+"  ", level+1, o, p)
		}
	}
	if hidden := len(dirs) - len(shown); hidden > 0 {
		fmt.Fprintf(w, "%s%s\n", indent, p.c("2", fmt.Sprintf("… %d more folder(s)", hidden)))
	}
}

// jsonNode mirrors scan.Node but prunes by depth/top.
type jsonNode struct {
	Name     string      `json:"name"`
	Path     string      `json:"path"`
	Size     int64       `json:"size"`
	Human    string      `json:"size_human"`
	Files    int64       `json:"files"`
	Children []*jsonNode `json:"children,omitempty"`
}

func toJSON(n *scan.Node, level int, o Options) *jsonNode {
	j := &jsonNode{Name: n.Name, Path: n.Path, Size: n.Size, Human: HumanSize(n.Size), Files: n.Files}
	if level > o.Depth {
		return j
	}
	count := 0
	for _, c := range n.Children {
		if !c.IsDir {
			continue
		}
		if count++; count > o.Top {
			break
		}
		j.Children = append(j.Children, toJSON(c, level+1, o))
	}
	return j
}

// JSON writes the report as indented JSON.
func JSON(w io.Writer, res *scan.Result, o Options) error {
	files := []map[string]any{}
	for i, f := range res.TopFiles {
		if i >= o.Files {
			break
		}
		files = append(files, map[string]any{"path": f.Path, "size": f.Size, "size_human": HumanSize(f.Size)})
	}
	exts := res.Exts
	if len(exts) > o.Exts {
		exts = exts[:o.Exts]
	}
	errs := res.Errors
	if errs == nil {
		errs = []string{}
	}
	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	return enc.Encode(map[string]any{
		"tree": toJSON(res.Root, 1, o), "largest_files": files, "by_extension": exts, "errors": errs,
	})
}
