package main

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func writeFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func runCLI(t *testing.T, stdin string, args ...string) (int, string, string) {
	t.Helper()
	var out, errb bytes.Buffer
	code := run(context.Background(), append([]string{"--no-color"}, args...), strings.NewReader(stdin), &out, &errb)
	return code, out.String(), errb.String()
}

func TestSingleFileNextToSource(t *testing.T) {
	dir := t.TempDir()
	src := filepath.Join(dir, "notes.md")
	writeFile(t, src, "# Notes\n\nHello **world**")
	code, out, _ := runCLI(t, "", src)
	if code != 0 {
		t.Fatalf("exit %d: %s", code, out)
	}
	html, err := os.ReadFile(filepath.Join(dir, "notes.html"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(html), "<strong>world</strong>") || !strings.Contains(string(html), "<title>Notes</title>") {
		t.Error("unexpected HTML output")
	}
	if !strings.Contains(out, "1 converted") {
		t.Errorf("missing summary: %s", out)
	}
}

func TestFlagsAfterFileAndExplicitOutput(t *testing.T) {
	dir := t.TempDir()
	src := filepath.Join(dir, "a.md")
	writeFile(t, src, "x")
	dst := filepath.Join(dir, "site", "page.html")
	if code, out, errs := runCLI(t, "", src, "-o", dst, "--title", "Custom", "-q"); code != 0 {
		t.Fatalf("exit %d: %s %s", code, out, errs)
	}
	b, err := os.ReadFile(dst)
	if err != nil || !strings.Contains(string(b), "<title>Custom</title>") {
		t.Fatalf("output not written correctly: %v", err)
	}
}

func TestFolderMirrorsStructureAndSkipsHidden(t *testing.T) {
	dir := t.TempDir()
	in := filepath.Join(dir, "docs")
	writeFile(t, filepath.Join(in, "index.md"), "[guide](guide/setup.md)")
	writeFile(t, filepath.Join(in, "guide", "setup.markdown"), "# Setup")
	writeFile(t, filepath.Join(in, ".git", "x.md"), "hidden")
	writeFile(t, filepath.Join(in, "node_modules", "pkg", "README.md"), "dep")
	writeFile(t, filepath.Join(in, "image.png"), "not markdown")
	out := filepath.Join(dir, "public")

	code, stdout, _ := runCLI(t, "", in, "-o", out, "-j", "2")
	if code != 0 {
		t.Fatalf("exit %d: %s", code, stdout)
	}
	for _, p := range []string{"index.html", filepath.Join("guide", "setup.html")} {
		if _, err := os.Stat(filepath.Join(out, p)); err != nil {
			t.Errorf("missing %s", p)
		}
	}
	for _, p := range []string{filepath.Join(".git", "x.html"), filepath.Join("node_modules", "pkg", "README.html")} {
		if _, err := os.Stat(filepath.Join(out, p)); err == nil {
			t.Errorf("%s should have been skipped", p)
		}
	}
	idx, _ := os.ReadFile(filepath.Join(out, "index.html"))
	if !strings.Contains(string(idx), `href="guide/setup.html"`) {
		t.Error(".md link was not rewritten to .html")
	}
	if !strings.Contains(stdout, "2 converted") {
		t.Errorf("summary: %s", stdout)
	}
}

func TestStdinToStdout(t *testing.T) {
	code, out, errs := runCLI(t, "# Hi *there*", "-", "--fragment")
	if code != 0 {
		t.Fatalf("exit %d: %s", code, errs)
	}
	if !strings.HasPrefix(out, `<h1 id="hi-there">Hi <em>there</em>`) {
		t.Errorf("stdout = %q", out)
	}
	if !strings.Contains(errs, "stdin → stdout") {
		t.Errorf("status should go to stderr when HTML goes to stdout: %q", errs)
	}
}

func TestPipedStdinWithoutArguments(t *testing.T) {
	code, out, _ := runCLI(t, "plain", "--fragment", "-q")
	if code != 0 || out != "<p>plain</p>\n" {
		t.Fatalf("exit %d, out %q", code, out)
	}
}

func TestErrors(t *testing.T) {
	dir := t.TempDir()
	good := filepath.Join(dir, "good.md")
	writeFile(t, good, "ok")
	bin := filepath.Join(dir, "bin.md")
	writeFile(t, bin, "abc\x00def")
	htmlIn := filepath.Join(dir, "page.html")
	writeFile(t, htmlIn, "<p>x</p>")

	cases := []struct {
		name     string
		args     []string
		wantCode int
		wantMsg  string
	}{
		{"missing file", []string{filepath.Join(dir, "nope.md")}, 1, "no such file or folder"},
		{"binary file", []string{bin}, 1, "binary file"},
		{"overwrite input", []string{htmlIn}, 1, "overwrite the input"},
		{"bad theme", []string{good, "--theme", "neon"}, 2, "invalid --theme"},
		{"unknown flag", []string{good, "--nope"}, 2, "unknown flag"},
		{"missing value", []string{good, "-o"}, 2, "needs a value"},
		{"stdin twice", []string{"-", "-"}, 2, "only be used once"},
		{"watch stdin", []string{"-", "--watch"}, 2, "--watch cannot be used with stdin"},
		{"bad css", []string{good, "--css", filepath.Join(dir, "missing.css")}, 2, "cannot read CSS file"},
		{"empty folder", []string{t.TempDir()}, 1, "no Markdown files"},
		{"partial failure", []string{good, filepath.Join(dir, "gone.md")}, 1, "1 failed"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			code, out, errs := runCLI(t, "", c.args...)
			if code != c.wantCode {
				t.Errorf("exit code %d, want %d (%s%s)", code, c.wantCode, out, errs)
			}
			if !strings.Contains(out+errs, c.wantMsg) {
				t.Errorf("output missing %q:\n%s%s", c.wantMsg, out, errs)
			}
		})
	}
}

func TestOutputMustBeFolderForSeveralInputs(t *testing.T) {
	dir := t.TempDir()
	a, b := filepath.Join(dir, "a.md"), filepath.Join(dir, "b.md")
	writeFile(t, a, "a")
	writeFile(t, b, "b")
	file := filepath.Join(dir, "existing.html")
	writeFile(t, file, "")
	if code, _, errs := runCLI(t, "", a, b, "-o", file); code != 2 || !strings.Contains(errs, "need a folder") {
		t.Errorf("exit %d: %s", code, errs)
	}
}

func TestHelpAndVersion(t *testing.T) {
	if code, out, _ := runCLI(t, "", "--help"); code != 0 || !strings.Contains(out, "USAGE") {
		t.Errorf("help: %d %s", code, out)
	}
	if code, out, _ := runCLI(t, "", "-v"); code != 0 || !strings.HasPrefix(out, "md2html 1.") {
		t.Errorf("version: %d %s", code, out)
	}
}

func TestWatchRebuildsChangedFiles(t *testing.T) {
	dir := t.TempDir()
	src := filepath.Join(dir, "live.md")
	writeFile(t, src, "# One")

	ctx, cancel := context.WithCancel(context.Background())
	var out bytes.Buffer
	done := make(chan int)
	go func() { done <- run(ctx, []string{"--no-color", "--watch", src}, strings.NewReader(""), &out, &out) }()

	dst := filepath.Join(dir, "live.html")
	waitFor(t, func() bool { b, _ := os.ReadFile(dst); return strings.Contains(string(b), "One") })
	time.Sleep(50 * time.Millisecond)
	writeFile(t, src, "# Two")
	future := time.Now().Add(2 * time.Second)
	_ = os.Chtimes(src, future, future)
	waitFor(t, func() bool { b, _ := os.ReadFile(dst); return strings.Contains(string(b), "Two") })

	cancel()
	select {
	case code := <-done:
		if code != 0 {
			t.Errorf("watch exit code %d", code)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("watch did not stop after cancel")
	}
}

func waitFor(t *testing.T, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatal("condition not met in time")
}

func TestTitleFromFilename(t *testing.T) {
	cases := map[string]string{
		"getting-started.md":      "Getting Started",
		"my_notes.markdown":       "My Notes",
		"projects/blog/README.md": "Blog",
	}
	for in, want := range cases {
		if got := titleFromFilename(in); got != want {
			t.Errorf("titleFromFilename(%q) = %q, want %q", in, got, want)
		}
	}
}
