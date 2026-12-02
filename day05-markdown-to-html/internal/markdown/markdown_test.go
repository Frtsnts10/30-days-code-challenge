package markdown

import (
	"strings"
	"testing"
	"time"
)

func conv(src string) string {
	return Convert(src, Options{RewriteMdLinks: true}).HTML
}

func h(id, level, text string) string {
	return "<h" + level + ` id="` + id + `">` + text + `<a class="anchor" href="#` + id + `" aria-label="Link to this section">#</a></h` + level + ">\n"
}

func TestBlocks(t *testing.T) {
	cases := []struct {
		name, in, want string
	}{
		{"paragraph", "Hello world", "<p>Hello world</p>\n"},
		{"two paragraphs", "one\n\ntwo", "<p>one</p>\n<p>two</p>\n"},
		{"atx heading", "## Hello *you* ##", h("hello-you", "2", "Hello <em>you</em>")},
		{"not a heading", "#hashtag", "<p>#hashtag</p>\n"},
		{"setext h1", "Title\n=====", h("title", "1", "Title")},
		{"setext h2", "Sub\n---", h("sub", "2", "Sub")},
		{"hr", "a\n\n***\n\nb", "<p>a</p>\n<hr>\n<p>b</p>\n"},
		{"fenced code", "```go\nx := 1 < 2\n```", "<pre><code class=\"language-go\">x := 1 &lt; 2\n</code></pre>\n"},
		{"tilde fence keeps backticks", "~~~\n```\n~~~", "<pre><code>```\n</code></pre>\n"},
		{"unclosed fence", "```\ncode", "<pre><code>code\n</code></pre>\n"},
		{"indented code", "    a\n\n    b", "<pre><code>a\n\nb\n</code></pre>\n"},
		{"blockquote lazy", "> a\nb", "<blockquote>\n<p>a\nb</p>\n</blockquote>\n"},
		{"nested quote", "> > deep", "<blockquote>\n<blockquote>\n<p>deep</p>\n</blockquote>\n</blockquote>\n"},
		{"alert", "> [!NOTE]\n> hi", "<div class=\"callout callout-note\" role=\"note\">\n<p class=\"callout-title\">Note</p>\n<p>hi</p>\n</div>\n"},
		{"tight list", "- a\n- b", "<ul>\n<li>a</li>\n<li>b</li>\n</ul>\n"},
		{"loose list", "- a\n\n- b", "<ul>\n<li><p>a</p></li>\n<li><p>b</p></li>\n</ul>\n"},
		{"ordered start", "3. x\n4. y", "<ol start=\"3\">\n<li>x</li>\n<li>y</li>\n</ol>\n"},
		{"nested list", "- a\n  - b\n- c", "<ul>\n<li>a\n<ul>\n<li>b</li>\n</ul></li>\n<li>c</li>\n</ul>\n"},
		{"list type change", "- a\n+ b", "<ul>\n<li>a</li>\n</ul>\n<ul>\n<li>b</li>\n</ul>\n"},
		{"task list", "- [ ] todo\n- [x] done", "<ul class=\"contains-task-list\">\n<li class=\"task-list-item\"><input type=\"checkbox\" disabled> todo</li>\n<li class=\"task-list-item\"><input type=\"checkbox\" checked disabled> done</li>\n</ul>\n"},
		{"list after paragraph", "intro\n- a", "<p>intro</p>\n<ul>\n<li>a</li>\n</ul>\n"},
		{"number in paragraph", "the year\n2024. was good", "<p>the year\n2024. was good</p>\n"},
		{"code inside list item", "- step:\n\n  ```\n  run\n  ```", "<ul>\n<li><p>step:</p>\n<pre><code>run\n</code></pre></li>\n</ul>\n"},
		{"table", "| a | b |\n|:-:|--:|\n| 1 | 2 |",
			"<div class=\"table-wrap\">\n<table>\n<thead>\n<tr>\n<th style=\"text-align:center\">a</th>\n<th style=\"text-align:right\">b</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td style=\"text-align:center\">1</td>\n<td style=\"text-align:right\">2</td>\n</tr>\n</tbody>\n</table>\n</div>\n"},
		{"table escaped pipe", "a | b\n--|--\n`x\\|y` | z", "<div class=\"table-wrap\">\n<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td><code>x|y</code></td>\n<td>z</td>\n</tr>\n</tbody>\n</table>\n</div>\n"},
		{"not a table", "a | b\nnot | delim", "<p>a | b\nnot | delim</p>\n"},
		{"empty input", "", ""},
		{"only blanks", "\n\n  \n", ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := conv(c.in); got != c.want {
				t.Errorf("input %q\n got: %q\nwant: %q", c.in, got, c.want)
			}
		})
	}
}

func TestInline(t *testing.T) {
	cases := []struct {
		name, in, want string
	}{
		{"strong and em", "**b** *i* _u_", "<strong>b</strong> <em>i</em> <em>u</em>"},
		{"triple", "***both***", "<em><strong>both</strong></em>"},
		{"nested", "*a **b** c*", "<em>a <strong>b</strong> c</em>"},
		{"intraword underscore", "snake_case_name", "snake_case_name"},
		{"intraword star", "un*frigging*believable", "un<em>frigging</em>believable"},
		{"unmatched", "2 * 3 * 4", "2 * 3 * 4"},
		{"strike", "~~old~~ new", "<del>old</del> new"},
		{"code span", "use `a < b` here", "use <code>a &lt; b</code> here"},
		{"double backtick", "``a `b` c``", "<code>a `b` c</code>"},
		{"code wins over emphasis", "`*not em*`", "<code>*not em*</code>"},
		{"escapes", `\*not\* \# \\`, `*not* # \`},
		{"html escaped", "<b>x</b> & y", "&lt;b&gt;x&lt;/b&gt; &amp; y"},
		{"entity kept", "&copy; &#169;", "&copy; &#169;"},
		{"link", `[go](https://go.dev "Go")`, `<a href="https://go.dev" title="Go">go</a>`},
		{"link angle dest", "[x](<a b.md>)", `<a href="a%20b.html">x</a>`},
		{"md link rewrite", "[g](docs/guide.md#top)", `<a href="docs/guide.html#top">g</a>`},
		{"external md not rewritten", "[r](https://x.com/README.md)", `<a href="https://x.com/README.md">r</a>`},
		{"link with parens", "[w](https://en.wikipedia.org/wiki/Go_(language))", `<a href="https://en.wikipedia.org/wiki/Go_(language)">w</a>`},
		{"image", `![a *cat*](cat.png)`, `<img src="cat.png" alt="a cat" loading="lazy">`},
		{"link around image", "[![i](i.png)](https://x.com)", `<a href="https://x.com"><img src="i.png" alt="i" loading="lazy"></a>`},
		{"not a link", "[just brackets]", "[just brackets]"},
		{"javascript blocked", "[x](javascript:alert(1))", `<a href="#">x</a>`},
		{"autolink", "<https://a.com/x?y=1&z=2>", `<a href="https://a.com/x?y=1&amp;z=2">https://a.com/x?y=1&amp;z=2</a>`},
		{"email autolink", "<me@example.com>", `<a href="mailto:me@example.com">me@example.com</a>`},
		{"bare url", "see https://go.dev/doc.", `see <a href="https://go.dev/doc">https://go.dev/doc</a>.`},
		{"www url", "www.example.com", `<a href="http://www.example.com">www.example.com</a>`},
		{"url in parens", "(https://go.dev)", `(<a href="https://go.dev">https://go.dev</a>)`},
		{"hard break spaces", "a  \nb", "a<br>\nb"},
		{"hard break backslash", "a\\\nb", "a<br>\nb"},
		{"soft break", "a\nb", "a\nb"},
		{"quotes escaped", `say "hi"`, "say &quot;hi&quot;"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := strings.TrimSuffix(strings.TrimPrefix(conv(c.in), "<p>"), "</p>\n")
			if got != c.want {
				t.Errorf("input %q\n got: %q\nwant: %q", c.in, got, c.want)
			}
		})
	}
}

func TestReferenceLinks(t *testing.T) {
	src := "Read [the docs][d], [D] or [d][].\n\n[d]: https://go.dev/doc \"Docs\"\n"
	want := `<p>Read <a href="https://go.dev/doc" title="Docs">the docs</a>, <a href="https://go.dev/doc" title="Docs">D</a> or <a href="https://go.dev/doc" title="Docs">d</a>.</p>` + "\n"
	if got := conv(src); got != want {
		t.Errorf("got %q\nwant %q", got, want)
	}
}

func TestRefDefInsideCodeIsKept(t *testing.T) {
	src := "```\n[x]: http://a.com\n```"
	if got := conv(src); !strings.Contains(got, "[x]: http://a.com") {
		t.Errorf("reference definition inside code was removed: %q", got)
	}
}

func TestSafeVersusUnsafe(t *testing.T) {
	src := "<div class=\"box\">hi</div>\n\ntext <kbd>Ctrl</kbd> [x](javascript:void(0))"
	safe := Convert(src, Options{}).HTML
	if strings.Contains(safe, "<div") || strings.Contains(safe, "<kbd>") || strings.Contains(safe, "javascript:") {
		t.Errorf("safe mode leaked raw HTML: %q", safe)
	}
	unsafe := Convert(src, Options{Unsafe: true}).HTML
	if !strings.Contains(unsafe, `<div class="box">hi</div>`) || !strings.Contains(unsafe, "<kbd>Ctrl</kbd>") {
		t.Errorf("unsafe mode should keep raw HTML: %q", unsafe)
	}
}

func TestHeadingIDsAndTitle(t *testing.T) {
	res := Convert("# My Doc\n\n## Setup & Install\n\n## Setup & Install\n\n### Ünïcode ✓", Options{})
	if res.Title != "My Doc" {
		t.Errorf("title = %q", res.Title)
	}
	want := []string{"my-doc", "setup-install", "setup-install-1", "ünïcode"}
	if len(res.Headings) != len(want) {
		t.Fatalf("got %d headings", len(res.Headings))
	}
	for i, h := range res.Headings {
		if h.ID != want[i] {
			t.Errorf("heading %d id = %q, want %q", i, h.ID, want[i])
		}
	}
	if res.Headings[1].Text != "Setup & Install" {
		t.Errorf("heading text = %q", res.Headings[1].Text)
	}
}

func TestNormalisation(t *testing.T) {
	src := "\uFEFF# T\r\n\r\n\tcode\r\n\xff"
	got := conv(src)
	if !strings.Contains(got, `id="t"`) || !strings.Contains(got, "<pre><code>code\n</code></pre>") || !strings.Contains(got, "\uFFFD") {
		t.Errorf("normalisation failed: %q", got)
	}
}

func TestPathologicalInputIsFast(t *testing.T) {
	// Deep nesting / many delimiters must not blow up or hang.
	src := strings.Repeat("*a ", 3000) + strings.Repeat("[", 3000) + strings.Repeat("> ", 200) + "x"
	_ = conv(src)

	start := time.Now()
	_ = conv(strings.Repeat("[", 200000) + strings.Repeat("*x_", 50000))
	if d := time.Since(start); d > 3*time.Second {
		t.Errorf("pathological input took %v", d)
	}
}

func BenchmarkConvert(b *testing.B) {
	doc := strings.Repeat("# Heading\n\nSome **bold** and *em* text with `code` and a [link](https://go.dev).\n\n- item one\n- item two\n\n```go\nfmt.Println(1)\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n", 200)
	b.SetBytes(int64(len(doc)))
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		Convert(doc, Options{})
	}
}
