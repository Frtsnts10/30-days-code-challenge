package report

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"

	"github.com/Frtsnts10/30-days-code-challenge/day17-disk-space-analyzer/internal/scan"
)

func TestHumanSize(t *testing.T) {
	for n, want := range map[int64]string{0: "0 B", 1023: "1023 B", 1024: "1.0 KiB", 1536: "1.5 KiB", 5 << 20: "5.0 MiB", 3 << 30: "3.0 GiB"} {
		if got := HumanSize(n); got != want {
			t.Errorf("HumanSize(%d) = %q, want %q", n, got, want)
		}
	}
}

func TestBar(t *testing.T) {
	if got := []rune(Bar(1, 10)); len(got) != 10 || got[0] != '█' {
		t.Errorf("full bar wrong: %q", string(got))
	}
	if got := Bar(0, 10); strings.ContainsRune(got, '█') {
		t.Errorf("empty bar has fill: %q", got)
	}
	if got := Bar(0.0001, 10); !strings.ContainsAny(got, "▏") {
		t.Errorf("tiny share should still be visible: %q", got)
	}
	if n := len([]rune(Bar(0.37, 20))); n != 20 {
		t.Errorf("width = %d, want 20", n)
	}
}

func sample() *scan.Result {
	a := &scan.Node{Name: "a", Path: "/r/a", IsDir: true, Size: 900, Files: 2}
	b := &scan.Node{Name: "b", Path: "/r/b", IsDir: true, Size: 100, Files: 1}
	root := &scan.Node{Name: "r", Path: "/r", IsDir: true, Size: 1000, Files: 3, Children: []*scan.Node{a, b}}
	return &scan.Result{Root: root, Exts: []scan.ExtStat{{Ext: ".go", Size: 1000, Count: 3}}}
}

func TestTextAndJSON(t *testing.T) {
	o := Options{Depth: 1, Top: 1, Exts: 3, BarWidth: 10}
	var buf bytes.Buffer
	Text(&buf, sample(), o)
	out := buf.String()
	for _, want := range []string{"a/", "90.0%", "1 more folder", ".go"} {
		if !strings.Contains(out, want) {
			t.Errorf("text report missing %q:\n%s", want, out)
		}
	}
	buf.Reset()
	if err := JSON(&buf, sample(), o); err != nil {
		t.Fatal(err)
	}
	var v map[string]any
	if err := json.Unmarshal(buf.Bytes(), &v); err != nil {
		t.Fatalf("invalid JSON: %v", err)
	}
}
