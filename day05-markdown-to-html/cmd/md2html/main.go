// md2html converts Markdown files (or whole folders) into polished,
// self-contained HTML pages using a modern built-in template.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode"

	"github.com/Frtsnts10/30-days-code-challenge/day05-markdown-to-html/internal/markdown"
	"github.com/Frtsnts10/30-days-code-challenge/day05-markdown-to-html/internal/render"
)

const maxInputSize = 64 << 20 // 64 MB is far beyond any sane Markdown file

type options struct {
	out         string
	title       string
	theme       string
	cssFile     string
	jobs        int
	toc         bool
	fragment    bool
	unsafe      bool
	noHighlight bool
	keepMdLinks bool
	watch       bool
	quiet       bool
	noColor     bool
	showVersion bool
	showHelp    bool
	inputs      []string
}

type job struct {
	src string // input path, or "-" for stdin
	dst string // output path, or "-" for stdout
}

type result struct {
	job      job
	inBytes  int64
	outBytes int64
	elapsed  time.Duration
	html     string // only kept for stdout output
	err      error
}

// usageError marks problems with the command line (exit code 2).
type usageError struct{ msg string }

func (e usageError) Error() string { return e.msg }

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	os.Exit(run(ctx, os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
}

func run(ctx context.Context, args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	opts, err := parseArgs(args)
	errPal := newPalette(stderr, opts.noColor)
	if err != nil {
		fmt.Fprintf(stderr, "%s %s\n%s\n", errPal.red("✖ error:"), err, errPal.dim("Run 'md2html --help' for usage."))
		return 2
	}
	if opts.showHelp {
		printUsage(stdout, newPalette(stdout, opts.noColor))
		return 0
	}
	if opts.showVersion {
		fmt.Fprintf(stdout, "md2html %s (%s, %s/%s)\n", render.Version, runtime.Version(), runtime.GOOS, runtime.GOARCH)
		return 0
	}
	if len(opts.inputs) == 0 {
		if isPiped(stdin) {
			opts.inputs = []string{"-"}
		} else {
			printUsage(stderr, errPal)
			return 2
		}
	}

	jobs, planErrs, err := planJobs(opts)
	if err != nil {
		fmt.Fprintf(stderr, "%s %s\n", errPal.red("✖ error:"), err)
		return 2
	}

	// Status messages go to stdout unless the HTML itself is going there.
	logw := stdout
	for _, j := range jobs {
		if j.dst == "-" {
			logw = stderr
		}
	}
	pal := newPalette(logw, opts.noColor)

	extraCSS := ""
	if opts.cssFile != "" {
		b, err := os.ReadFile(opts.cssFile)
		if err != nil {
			fmt.Fprintf(stderr, "%s cannot read CSS file %s: %s\n", errPal.red("✖ error:"), opts.cssFile, friendlyErr(err))
			return 2
		}
		extraCSS = string(b)
	}

	if !opts.quiet {
		fmt.Fprintf(logw, "%s %s %s\n\n", pal.purple(pal.bold("md2html")), pal.dim("v"+render.Version), pal.dim("· Markdown → HTML"))
	}
	for _, e := range planErrs {
		fmt.Fprintf(logw, "  %s %s\n", pal.red("✖"), e)
	}
	if len(jobs) == 0 {
		if len(planErrs) == 0 {
			fmt.Fprintf(logw, "  %s no Markdown files (.md, .markdown) found\n", pal.yellow("!"))
		}
		return 1
	}

	cfg := render.Config{
		Title:     opts.title,
		Theme:     opts.theme,
		TOC:       opts.toc,
		Fragment:  opts.fragment,
		Highlight: !opts.noHighlight,
		ExtraCSS:  extraCSS,
		Markdown:  markdown.Options{Unsafe: opts.unsafe, RewriteMdLinks: !opts.keepMdLinks},
	}

	start := time.Now()
	results := convertAll(jobs, cfg, stdin, opts.jobs)
	total := time.Since(start)

	failed := len(planErrs)
	var inTotal int64
	for _, r := range results {
		if r.err != nil {
			failed++
		} else {
			inTotal += r.inBytes
		}
		if r.err == nil && r.job.dst == "-" {
			if _, err := io.WriteString(stdout, r.html); err != nil {
				fmt.Fprintf(stderr, "%s writing to stdout: %s\n", errPal.red("✖"), err)
				failed++
			}
		}
		if !opts.quiet || r.err != nil {
			printResult(logw, pal, r)
		}
	}
	ok := len(results) - (failed - len(planErrs))
	if !opts.quiet {
		printSummary(logw, pal, ok, failed, inTotal, total)
	}

	if opts.watch {
		return watch(ctx, opts, cfg, logw, pal)
	}
	if failed > 0 {
		return 1
	}
	return 0
}

// parseArgs accepts flags before or after file names (Go's flag package
// normally stops at the first non-flag argument).
func parseArgs(args []string) (options, error) {
	var o options
	fs := flag.NewFlagSet("md2html", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	fs.StringVar(&o.out, "o", "", "")
	fs.StringVar(&o.out, "out", "", "")
	fs.StringVar(&o.title, "t", "", "")
	fs.StringVar(&o.title, "title", "", "")
	fs.StringVar(&o.theme, "theme", "auto", "")
	fs.StringVar(&o.cssFile, "css", "", "")
	fs.IntVar(&o.jobs, "j", 0, "")
	fs.IntVar(&o.jobs, "jobs", 0, "")
	fs.BoolVar(&o.toc, "toc", false, "")
	fs.BoolVar(&o.fragment, "fragment", false, "")
	fs.BoolVar(&o.unsafe, "unsafe", false, "")
	fs.BoolVar(&o.noHighlight, "no-highlight", false, "")
	fs.BoolVar(&o.keepMdLinks, "keep-md-links", false, "")
	fs.BoolVar(&o.watch, "w", false, "")
	fs.BoolVar(&o.watch, "watch", false, "")
	fs.BoolVar(&o.quiet, "q", false, "")
	fs.BoolVar(&o.quiet, "quiet", false, "")
	fs.BoolVar(&o.noColor, "no-color", false, "")
	fs.BoolVar(&o.showVersion, "v", false, "")
	fs.BoolVar(&o.showVersion, "version", false, "")
	fs.BoolVar(&o.showHelp, "h", false, "")
	fs.BoolVar(&o.showHelp, "help", false, "")

	takesValue := map[string]bool{"o": true, "out": true, "t": true, "title": true, "theme": true, "css": true, "j": true, "jobs": true}
	var flagArgs []string
	for i := 0; i < len(args); i++ {
		a := args[i]
		if a == "--" {
			o.inputs = append(o.inputs, args[i+1:]...)
			break
		}
		if strings.HasPrefix(a, "-") && a != "-" {
			flagArgs = append(flagArgs, a)
			name := strings.TrimLeft(a, "-")
			if !strings.Contains(name, "=") && takesValue[name] {
				if i+1 >= len(args) {
					return o, usageError{fmt.Sprintf("flag %s needs a value", a)}
				}
				flagArgs = append(flagArgs, args[i+1])
				i++
			}
			continue
		}
		o.inputs = append(o.inputs, a)
	}
	if err := fs.Parse(flagArgs); err != nil {
		msg := err.Error()
		if strings.HasPrefix(msg, "flag provided but not defined: ") {
			msg = "unknown flag " + strings.TrimPrefix(msg, "flag provided but not defined: ")
		}
		return o, usageError{msg}
	}

	o.theme = strings.ToLower(strings.TrimSpace(o.theme))
	switch o.theme {
	case "auto", "light", "dark":
	default:
		return o, usageError{fmt.Sprintf("invalid --theme %q (use auto, light or dark)", o.theme)}
	}
	if o.jobs < 0 {
		return o, usageError{"--jobs must be 1 or more"}
	}
	if o.jobs == 0 {
		o.jobs = runtime.NumCPU()
	}
	return o, nil
}

func isMarkdownFile(name string) bool {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".md", ".markdown", ".mdown", ".mkd":
		return true
	}
	return false
}

func withHTMLExt(p string) string {
	return strings.TrimSuffix(p, filepath.Ext(p)) + ".html"
}

// planJobs turns the inputs into (source, destination) pairs. Problems with
// individual inputs are returned as planErrs; a non-nil error aborts the run.
func planJobs(o options) (jobs []job, planErrs []string, err error) {
	stdinCount := 0
	dirInputs := 0
	for _, in := range o.inputs {
		if in == "-" {
			stdinCount++
		} else if st, err := os.Stat(in); err == nil && st.IsDir() {
			dirInputs++
		}
	}
	if stdinCount > 1 {
		return nil, nil, usageError{"stdin ('-') can only be used once"}
	}
	if stdinCount == 1 && o.watch {
		return nil, nil, usageError{"--watch cannot be used with stdin"}
	}

	// -o is a directory when several outputs are produced or it looks like one.
	outIsDir := false
	if o.out != "" {
		if st, err := os.Stat(o.out); err == nil && st.IsDir() {
			outIsDir = true
		}
		if strings.HasSuffix(o.out, "/") || strings.HasSuffix(o.out, string(filepath.Separator)) {
			outIsDir = true
		}
		if len(o.inputs) > 1 || dirInputs > 0 {
			if st, err := os.Stat(o.out); err == nil && !st.IsDir() {
				return nil, nil, usageError{fmt.Sprintf("-o %s is a file, but several outputs need a folder", o.out)}
			}
			outIsDir = true
		}
	}

	for _, in := range o.inputs {
		if in == "-" {
			dst := "-"
			if o.out != "" {
				dst = o.out
				if outIsDir {
					dst = filepath.Join(o.out, "stdin.html")
				}
			}
			jobs = append(jobs, job{src: "-", dst: dst})
			continue
		}

		st, err := os.Stat(in)
		if err != nil {
			planErrs = append(planErrs, fmt.Sprintf("%s: %s", in, friendlyErr(err)))
			continue
		}
		if st.IsDir() {
			files, walkErrs := findMarkdown(in)
			planErrs = append(planErrs, walkErrs...)
			if len(files) == 0 && len(walkErrs) == 0 {
				planErrs = append(planErrs, fmt.Sprintf("%s: no Markdown files found in this folder", in))
			}
			base := in
			if o.out != "" {
				base = o.out
			}
			for _, f := range files {
				rel, err := filepath.Rel(in, f)
				if err != nil {
					rel = filepath.Base(f)
				}
				jobs = append(jobs, job{src: f, dst: filepath.Join(base, withHTMLExt(rel))})
			}
			continue
		}

		dst := withHTMLExt(in)
		switch {
		case o.out == "":
		case outIsDir:
			dst = filepath.Join(o.out, withHTMLExt(filepath.Base(in)))
		default:
			dst = o.out
		}
		jobs = append(jobs, job{src: in, dst: dst})
	}

	// Refuse to overwrite inputs or write two files to the same place.
	seen := map[string]string{}
	kept := jobs[:0]
	for _, j := range jobs {
		if j.dst == "-" {
			kept = append(kept, j)
			continue
		}
		absDst, _ := filepath.Abs(j.dst)
		absSrc, _ := filepath.Abs(j.src)
		if j.src != "-" && absDst == absSrc {
			planErrs = append(planErrs, fmt.Sprintf("%s: output would overwrite the input file (use -o)", j.src))
			continue
		}
		if prev, dup := seen[absDst]; dup {
			planErrs = append(planErrs, fmt.Sprintf("%s: skipped, %s already writes to %s", j.src, prev, j.dst))
			continue
		}
		seen[absDst] = j.src
		kept = append(kept, j)
	}
	return kept, planErrs, nil
}

// findMarkdown walks a folder for Markdown files, skipping hidden folders and
// dependency directories.
func findMarkdown(root string) ([]string, []string) {
	var files, errs []string
	_ = filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			errs = append(errs, fmt.Sprintf("%s: %s", path, friendlyErr(err)))
			if d != nil && d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		name := d.Name()
		if d.IsDir() {
			if path != root && (strings.HasPrefix(name, ".") || name == "node_modules" || name == "vendor") {
				return fs.SkipDir
			}
			return nil
		}
		if d.Type().IsRegular() && isMarkdownFile(name) {
			files = append(files, path)
		}
		return nil
	})
	sort.Strings(files)
	return files, errs
}

func convertAll(jobs []job, cfg render.Config, stdin io.Reader, workers int) []result {
	results := make([]result, len(jobs))
	if workers > len(jobs) {
		workers = len(jobs)
	}
	idx := make(chan int)
	var wg sync.WaitGroup
	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range idx {
				results[i] = convertOne(jobs[i], cfg, stdin)
			}
		}()
	}
	for i := range jobs {
		idx <- i
	}
	close(idx)
	wg.Wait()
	return results
}

func convertOne(j job, cfg render.Config, stdin io.Reader) result {
	r := result{job: j}
	start := time.Now()

	var data []byte
	var err error
	if j.src == "-" {
		data, err = io.ReadAll(io.LimitReader(stdin, maxInputSize+1))
		cfg.Fallback = "Document"
	} else {
		var st os.FileInfo
		if st, err = os.Stat(j.src); err == nil && st.Size() > maxInputSize {
			err = fmt.Errorf("file is larger than %s", humanBytes(maxInputSize))
		} else if err == nil {
			data, err = os.ReadFile(j.src)
		}
		cfg.Fallback = titleFromFilename(j.src)
	}
	if err != nil {
		r.err = fmt.Errorf("cannot read: %s", friendlyErr(err))
		return r
	}
	if len(data) > maxInputSize {
		r.err = fmt.Errorf("input is larger than %s", humanBytes(maxInputSize))
		return r
	}
	if looksBinary(data) {
		r.err = errors.New("this looks like a binary file, not Markdown text")
		return r
	}
	r.inBytes = int64(len(data))

	out, err := render.Document(string(data), cfg)
	if err != nil {
		r.err = err
		return r
	}
	r.outBytes = int64(len(out))

	if j.dst == "-" {
		r.html = out
	} else {
		if dir := filepath.Dir(j.dst); dir != "." {
			if err := os.MkdirAll(dir, 0o755); err != nil {
				r.err = fmt.Errorf("cannot create folder %s: %s", dir, friendlyErr(err))
				return r
			}
		}
		if err := writeFileAtomic(j.dst, []byte(out)); err != nil {
			r.err = fmt.Errorf("cannot write %s: %s", j.dst, friendlyErr(err))
			return r
		}
	}
	r.elapsed = time.Since(start)
	return r
}

// writeFileAtomic writes to a temp file and renames it, so a browser or a
// crash never sees a half-written page.
func writeFileAtomic(path string, data []byte) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), ".md2html-*.tmp")
	if err != nil {
		return err
	}
	name := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		os.Remove(name)
		return err
	}
	if err := tmp.Close(); err != nil {
		os.Remove(name)
		return err
	}
	if err := os.Chmod(name, 0o644); err != nil {
		os.Remove(name)
		return err
	}
	if err := os.Rename(name, path); err != nil {
		os.Remove(name)
		return err
	}
	return nil
}

func looksBinary(b []byte) bool {
	n := min(len(b), 8000)
	for _, c := range b[:n] {
		if c == 0 {
			return true
		}
	}
	return false
}

// titleFromFilename turns "getting-started.md" into "Getting Started".
func titleFromFilename(p string) string {
	name := strings.TrimSuffix(filepath.Base(p), filepath.Ext(p))
	if strings.EqualFold(name, "readme") || strings.EqualFold(name, "index") {
		if parent := filepath.Base(filepath.Dir(p)); parent != "." && parent != string(filepath.Separator) {
			name = parent
		}
	}
	words := strings.FieldsFunc(name, func(r rune) bool { return r == '-' || r == '_' || r == ' ' })
	for i, w := range words {
		r := []rune(w)
		r[0] = unicode.ToUpper(r[0])
		words[i] = string(r)
	}
	return strings.Join(words, " ")
}

func friendlyErr(err error) string {
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return "no such file or folder"
	case errors.Is(err, fs.ErrPermission):
		return "permission denied"
	}
	var pe *fs.PathError
	if errors.As(err, &pe) {
		return pe.Err.Error()
	}
	return err.Error()
}

func isPiped(r io.Reader) bool {
	f, ok := r.(*os.File)
	if !ok {
		return r != nil
	}
	st, err := f.Stat()
	if err != nil {
		return false
	}
	return st.Mode()&os.ModeCharDevice == 0
}

func printResult(w io.Writer, pal palette, r result) {
	src := r.job.src
	if src == "-" {
		src = "stdin"
	}
	if r.err != nil {
		fmt.Fprintf(w, "  %s %s %s\n", pal.red("✖"), src, pal.red(r.err.Error()))
		return
	}
	dst := r.job.dst
	if dst == "-" {
		dst = "stdout"
	}
	fmt.Fprintf(w, "  %s %s %s %s  %s\n",
		pal.green("✔"), src, pal.dim("→"), pal.cyan(dst),
		pal.dim(fmt.Sprintf("%s → %s · %s", humanBytes(r.inBytes), humanBytes(r.outBytes), fmtDuration(r.elapsed))))
}

func printSummary(w io.Writer, pal palette, ok, failed int, inBytes int64, d time.Duration) {
	fmt.Fprintln(w)
	status := pal.green(pal.bold(fmt.Sprintf("%d converted", ok)))
	if failed > 0 {
		status += ", " + pal.red(pal.bold(fmt.Sprintf("%d failed", failed)))
	}
	speed := ""
	if d > 0 && inBytes > 0 {
		speed = fmt.Sprintf(" · %s/s", humanBytes(int64(float64(inBytes)/d.Seconds())))
	}
	fmt.Fprintf(w, "%s %s %s\n", status, pal.dim("in"), pal.dim(fmtDuration(d)+speed))
}

func fmtDuration(d time.Duration) string {
	switch {
	case d < time.Millisecond:
		return fmt.Sprintf("%dµs", d.Microseconds())
	case d < time.Second:
		return fmt.Sprintf("%.1fms", float64(d.Microseconds())/1000)
	default:
		return fmt.Sprintf("%.2fs", d.Seconds())
	}
}

// watch polls the inputs and rebuilds pages whose source changed.
func watch(ctx context.Context, o options, cfg render.Config, w io.Writer, pal palette) int {
	fmt.Fprintf(w, "\n%s watching for changes %s\n", pal.purple("◉"), pal.dim("(Ctrl+C to stop)"))
	mtimes := map[string]time.Time{}
	snapshot := func(jobs []job) {
		for _, j := range jobs {
			if st, err := os.Stat(j.src); err == nil {
				mtimes[j.src] = st.ModTime()
			}
		}
	}
	jobs, _, _ := planJobs(o)
	snapshot(jobs)
	cssTime := time.Time{}
	if o.cssFile != "" {
		if st, err := os.Stat(o.cssFile); err == nil {
			cssTime = st.ModTime()
		}
	}

	ticker := time.NewTicker(400 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			fmt.Fprintf(w, "\n%s stopped watching\n", pal.dim("■"))
			return 0
		case <-ticker.C:
		}

		cssChanged := false
		if o.cssFile != "" {
			if st, err := os.Stat(o.cssFile); err == nil && !st.ModTime().Equal(cssTime) {
				cssTime = st.ModTime()
				if b, err := os.ReadFile(o.cssFile); err == nil {
					cfg.ExtraCSS = string(b)
					cssChanged = true
				}
			}
		}

		jobs, _, err := planJobs(o)
		if err != nil {
			continue
		}
		var changed []job
		for _, j := range jobs {
			st, err := os.Stat(j.src)
			if err != nil {
				continue
			}
			if prev, ok := mtimes[j.src]; cssChanged || !ok || !st.ModTime().Equal(prev) {
				mtimes[j.src] = st.ModTime()
				changed = append(changed, j)
			}
		}
		if len(changed) == 0 {
			continue
		}
		for _, r := range convertAll(changed, cfg, nil, o.jobs) {
			fmt.Fprintf(w, "%s ", pal.dim(time.Now().Format("15:04:05")))
			printResult(w, pal, r)
		}
	}
}

func printUsage(w io.Writer, p palette) {
	fmt.Fprintf(w, `%s %s — convert Markdown into beautiful, responsive HTML pages

%s
  md2html [options] <file.md | folder | -> ...

%s
  -o, --out PATH       output file (single input) or folder (several inputs / folders)
                       default: next to each source file, with a .html extension
  -t, --title TEXT     page title (default: front matter, first # heading, file name)
      --toc            add a table of contents (sticky sidebar on wide screens)
      --theme MODE     auto | light | dark   (default: auto, follows the OS)
      --css FILE       append your own CSS to the built-in stylesheet
      --fragment       output only the HTML body, without the page template
      --unsafe         keep raw HTML from the Markdown (escaped by default)
      --no-highlight   don't load highlight.js for code blocks
      --keep-md-links  don't rewrite links to .md files into .html
  -w, --watch          rebuild automatically when files change
  -j, --jobs N         parallel workers (default: number of CPU cores)
  -q, --quiet          only print errors
      --no-color       disable coloured output (NO_COLOR is honoured too)
  -v, --version        show version
  -h, --help           show this help

%s
  md2html README.md                     %s
  md2html notes.md -o site/notes.html --toc
  md2html docs/ -o public/ --toc        %s
  cat post.md | md2html - > post.html   %s
  md2html docs/ -o public/ --watch      %s
`,
		p.purple(p.bold("md2html")), p.dim("v"+render.Version),
		p.bold("USAGE"), p.bold("OPTIONS"), p.bold("EXAMPLES"),
		p.dim("# → README.html"), p.dim("# whole folder, keeps sub-folders"),
		p.dim("# stdin → stdout"), p.dim("# live rebuild while you write"))
}
