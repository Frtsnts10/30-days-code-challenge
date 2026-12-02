package render

import (
	"strings"
	"testing"

	"github.com/Frtsnts10/30-days-code-challenge/day05-markdown-to-html/internal/markdown"
)

func TestFrontMatter(t *testing.T) {
	fm, body := ParseFrontMatter("---\ntitle: \"Hello\"\ndescription: A page\nauthor: Filbert\ndate: 2026-11-25\nlang: id\n---\n# Body\n")
	if fm.Title != "Hello" || fm.Description != "A page" || fm.Author != "Filbert" || fm.Date != "2026-11-25" || fm.Lang != "id" {
		t.Errorf("unexpected front matter: %+v", fm)
	}
	if body != "# Body\n" {
		t.Errorf("body = %q", body)
	}
}

func TestFrontMatterOnlyWhenValid(t *testing.T) {
	src := "---\n\nJust a horizontal rule above.\n"
	fm, body := ParseFrontMatter(src)
	if fm != (FrontMatter{}) || body != src {
		t.Errorf("a leading hr was taken for front matter: %+v %q", fm, body)
	}
}

func TestDocumentTitlePriority(t *testing.T) {
	cases := []struct {
		cfg  Config
		src  string
		want string
	}{
		{Config{Title: "Flag"}, "---\ntitle: FM\n---\n# H1", "<title>Flag</title>"},
		{Config{}, "---\ntitle: FM\n---\n# H1", "<title>FM</title>"},
		{Config{}, "# H1 &amp; more", "<title>H1 &amp; more</title>"},
		{Config{Fallback: "File Name"}, "no heading", "<title>File Name</title>"},
		{Config{}, "", "<title>Untitled</title>"},
	}
	for _, c := range cases {
		out, err := Document(c.src, c.cfg)
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(out, c.want) {
			t.Errorf("src %q: missing %q", c.src, c.want)
		}
	}
}

func TestDocumentEscapesTitleAndDescription(t *testing.T) {
	out, err := Document("---\ntitle: <script>x</script>\ndescription: a \"quote\"\n---\nhi", Config{})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(out, "<script>x</script>") {
		t.Error("title was not escaped")
	}
	if !strings.Contains(out, `content="a &#34;quote&#34;"`) {
		t.Error("description attribute not escaped")
	}
}

func TestDocumentFeatures(t *testing.T) {
	src := "# T\n\n## A\n\n### A1\n\n## B\n\n```go\nx\n```\n"
	out, err := Document(src, Config{TOC: true, Theme: "dark", Highlight: true, ExtraCSS: "body{color:red}"})
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{
		`data-theme="dark"`,
		`<details class="toc" id="toc">`,
		`<li><a href="#a" data-level="2">A</a>` + "\n<ul>\n" + `<li><a href="#a1" data-level="3">A1</a></li>` + "\n</ul>\n</li>\n" + `<li><a href="#b" data-level="2">B</a></li>`,
		"highlight.min.js",
		"body{color:red}",
		`<pre><code class="language-go">`,
	} {
		if !strings.Contains(out, want) {
			t.Errorf("output is missing %q", want)
		}
	}
}

func TestNoHighlightWithoutCode(t *testing.T) {
	out, _ := Document("plain text", Config{Highlight: true})
	if strings.Contains(out, "highlight.min.js") {
		t.Error("highlight.js loaded for a page without code blocks")
	}
}

func TestInvalidThemeFallsBackToAuto(t *testing.T) {
	out, _ := Document("x", Config{Theme: "neon"})
	if !strings.Contains(out, `data-theme="auto"`) {
		t.Error("invalid theme should fall back to auto")
	}
}

func TestFragment(t *testing.T) {
	out, err := Document("---\ntitle: x\n---\n**hi**", Config{Fragment: true, Markdown: markdown.Options{}})
	if err != nil {
		t.Fatal(err)
	}
	if out != "<p><strong>hi</strong></p>\n" {
		t.Errorf("fragment = %q", out)
	}
}

func TestTOCHandlesLevelJumps(t *testing.T) {
	toc := buildTOC([]markdown.Heading{{Level: 2, ID: "a", Text: "A"}, {Level: 4, ID: "b", Text: "B"}, {Level: 2, ID: "c", Text: "C"}, {Level: 3, ID: "d", Text: "D"}})
	if strings.Count(toc, "<ul>") != strings.Count(toc, "</ul>") || strings.Count(toc, "<li>") != strings.Count(toc, "</li>") {
		t.Errorf("unbalanced TOC:\n%s", toc)
	}
	if buildTOC([]markdown.Heading{{Level: 2, ID: "only", Text: "Only"}}) != "" {
		t.Error("a single heading should not produce a TOC")
	}
}

func TestCountWords(t *testing.T) {
	if n := countWords("<p>Hello <b>big</b> world, 2026!</p>"); n != 4 {
		t.Errorf("countWords = %d, want 4", n)
	}
}
