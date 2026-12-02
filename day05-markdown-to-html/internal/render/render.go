// Package render wraps converted Markdown in the built-in HTML page template.
package render

import (
	_ "embed"
	"fmt"
	"html/template"
	"strings"
	"time"
	"unicode"

	"github.com/Frtsnts10/30-days-code-challenge/day05-markdown-to-html/internal/markdown"
)

//go:embed template.html
var pageTemplate string

var tmpl = template.Must(template.New("page").Parse(pageTemplate))

// Config describes how a single document is rendered.
type Config struct {
	Title     string // overrides front matter and the first heading
	Theme     string // auto, light or dark
	TOC       bool   // include a table of contents
	Fragment  bool   // output only the HTML body, no page template
	Highlight bool   // load highlight.js for fenced code blocks
	ExtraCSS  string // extra CSS appended to the built-in styles
	Markdown  markdown.Options
	Fallback  string // title used when nothing else provides one (e.g. file name)
}

// FrontMatter holds the optional YAML-style header of a document.
type FrontMatter struct {
	Title       string
	Description string
	Author      string
	Date        string
	Lang        string
}

type pageData struct {
	Title       string
	Description string
	Author      string
	Date        string
	Lang        string
	Theme       string
	BodyHead    template.HTML // the leading <h1>, shown above the meta row
	Body        template.HTML
	TOC         template.HTML
	HasTOC      bool
	Highlight   bool
	ExtraCSS    template.CSS
	ReadingTime int
	Words       int
	Generated   string
	Version     string
}

// Version is shown in the page footer and the CLI.
const Version = "1.0.0"

// Document converts Markdown source into a complete HTML page (or a fragment).
func Document(src string, cfg Config) (string, error) {
	fm, body := ParseFrontMatter(src)
	res := markdown.Convert(body, cfg.Markdown)
	if cfg.Fragment {
		return res.HTML, nil
	}

	title := firstNonEmpty(cfg.Title, fm.Title, res.Title, cfg.Fallback, "Untitled")
	theme := cfg.Theme
	if theme != "light" && theme != "dark" {
		theme = "auto"
	}
	words := countWords(res.HTML)
	data := pageData{
		Title:       title,
		Description: fm.Description,
		Author:      fm.Author,
		Date:        fm.Date,
		Lang:        firstNonEmpty(fm.Lang, "en"),
		Theme:       theme,
		Body:        template.HTML(res.HTML),
		Highlight:   cfg.Highlight && strings.Contains(res.HTML, `<code class="language-`),
		ExtraCSS:    template.CSS(cfg.ExtraCSS),
		Words:       words,
		ReadingTime: max(1, (words+219)/220),
		Generated:   time.Now().Format("2 Jan 2006"),
		Version:     Version,
	}
	if strings.HasPrefix(res.HTML, "<h1") {
		if k := strings.Index(res.HTML, "</h1>\n"); k >= 0 {
			data.BodyHead = template.HTML(res.HTML[:k+6])
			data.Body = template.HTML(res.HTML[k+6:])
		}
	}
	if cfg.TOC {
		if toc := buildTOC(res.Headings); toc != "" {
			data.TOC = template.HTML(toc)
			data.HasTOC = true
		}
	}

	var b strings.Builder
	b.Grow(len(res.HTML) + len(pageTemplate) + 1024)
	if err := tmpl.Execute(&b, data); err != nil {
		return "", fmt.Errorf("render template: %w", err)
	}
	return b.String(), nil
}

// ParseFrontMatter splits an optional leading "---" block of key: value pairs
// from the document body. Unknown keys are ignored.
func ParseFrontMatter(src string) (FrontMatter, string) {
	var fm FrontMatter
	s := strings.TrimPrefix(src, "\uFEFF")
	s = strings.ReplaceAll(s, "\r\n", "\n")
	if !strings.HasPrefix(s, "---\n") {
		return fm, src
	}
	rest := s[4:]
	end := -1
	for _, marker := range []string{"\n---\n", "\n...\n"} {
		if k := strings.Index(rest, marker); k >= 0 && (end < 0 || k < end) {
			end = k
		}
	}
	if end < 0 && (strings.HasSuffix(rest, "\n---") || strings.HasSuffix(rest, "\n...")) {
		end = len(rest) - 4
	}
	if end < 0 {
		return fm, src
	}
	header := rest[:end]
	for _, line := range strings.Split(header, "\n") {
		key, val, ok := strings.Cut(line, ":")
		if !ok {
			if strings.TrimSpace(line) == "" || strings.HasPrefix(strings.TrimSpace(line), "#") {
				continue
			}
			return FrontMatter{}, src // not front matter after all
		}
		val = unquote(strings.TrimSpace(val))
		switch strings.ToLower(strings.TrimSpace(key)) {
		case "title":
			fm.Title = val
		case "description", "summary":
			fm.Description = val
		case "author":
			fm.Author = val
		case "date":
			fm.Date = val
		case "lang", "language":
			fm.Lang = val
		}
	}
	body := ""
	if end+5 <= len(rest) {
		body = rest[end+5:]
	}
	return fm, body
}

// buildTOC renders a nested list of links. Level-1 headings are skipped when
// the document has deeper headings (the h1 is usually the page title).
func buildTOC(hs []markdown.Heading) string {
	var items []markdown.Heading
	hasDeeper := false
	for _, h := range hs {
		if h.Level > 1 {
			hasDeeper = true
		}
	}
	for _, h := range hs {
		if h.Level > 4 || (hasDeeper && h.Level == 1) {
			continue
		}
		items = append(items, h)
	}
	if len(items) < 2 {
		return ""
	}
	var b strings.Builder
	var stack []int // heading level of each open <ul>
	for _, h := range items {
		link := fmt.Sprintf(`<li><a href="#%s" data-level="%d">%s</a>`, h.ID, h.Level, template.HTMLEscapeString(h.Text))
		switch {
		case len(stack) == 0:
			b.WriteString("<ul>\n" + link)
			stack = append(stack, h.Level)
		case h.Level > stack[len(stack)-1]:
			b.WriteString("\n<ul>\n" + link)
			stack = append(stack, h.Level)
		default:
			for len(stack) > 1 && h.Level < stack[len(stack)-1] {
				b.WriteString("</li>\n</ul>\n")
				stack = stack[:len(stack)-1]
			}
			b.WriteString("</li>\n" + link)
		}
	}
	b.WriteString("</li>\n")
	for len(stack) > 1 {
		b.WriteString("</ul>\n</li>\n")
		stack = stack[:len(stack)-1]
	}
	b.WriteString("</ul>\n")
	return b.String()
}

func countWords(html string) int {
	inTag, inWord, n := false, false, 0
	for _, r := range html {
		switch {
		case r == '<':
			inTag = true
			inWord = false
		case r == '>':
			inTag = false
		case inTag:
		case unicode.IsLetter(r) || unicode.IsDigit(r):
			if !inWord {
				n++
				inWord = true
			}
		default:
			inWord = false
		}
	}
	return n
}

// unquote removes one pair of matching surrounding quotes.
func unquote(s string) string {
	if len(s) >= 2 && (s[0] == '"' || s[0] == '\'') && s[len(s)-1] == s[0] {
		return s[1 : len(s)-1]
	}
	return s
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}
