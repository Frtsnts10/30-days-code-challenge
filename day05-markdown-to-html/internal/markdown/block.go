// Package markdown is a fast, dependency-free Markdown to HTML converter.
//
// It implements the everyday CommonMark syntax plus the most popular GitHub
// Flavored Markdown extensions: tables, task lists, strikethrough, bare URL
// autolinks, fenced code blocks and GitHub-style alert callouts.
//
// Raw HTML in the source is escaped by default (safe mode). Set
// Options.Unsafe to pass it through untouched.
package markdown

import (
	"html"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Options controls the conversion.
type Options struct {
	// Unsafe passes raw HTML blocks and inline tags through untouched and
	// allows javascript:/vbscript:/data: URLs. Only enable it for trusted input.
	Unsafe bool
	// RewriteMdLinks turns relative links such as "guide.md#setup" into
	// "guide.html#setup" so converted folders keep working in a browser.
	RewriteMdLinks bool
}

// Heading describes one heading found in the document (used for the TOC).
type Heading struct {
	Level int
	ID    string
	Text  string
}

// Result is the output of Convert.
type Result struct {
	HTML     string    // rendered HTML fragment
	Headings []Heading // every heading, in document order
	Title    string    // plain text of the first level-1 heading, if any
}

type linkRef struct {
	dest  string
	title string
}

type parser struct {
	opts     Options
	refs     map[string]linkRef
	headings []Heading
	ids      map[string]int
	inLink   int
}

var (
	atxRe        = regexp.MustCompile(`^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$`)
	hrRe         = regexp.MustCompile(`^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$`)
	setextH1Re   = regexp.MustCompile(`^ {0,3}=+[ \t]*$`)
	setextH2Re   = regexp.MustCompile(`^ {0,3}-+[ \t]*$`)
	bulletRe     = regexp.MustCompile(`^( {0,3})([-+*])([ \t]+|$)`)
	orderedRe    = regexp.MustCompile(`^( {0,3})(\d{1,9})([.)])([ \t]+|$)`)
	tableDelimRe = regexp.MustCompile(`^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$`)
	htmlBlockRe  = regexp.MustCompile(`^ {0,3}<(?:/?[a-zA-Z][a-zA-Z0-9-]*(?:[\s/>]|$)|!--)`)
	taskRe       = regexp.MustCompile(`^\[([ xX])\](?:[ \t]+|$)`)
	alertRe      = regexp.MustCompile(`^[ \t]*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*$`)
	refDefRe     = regexp.MustCompile(`^ {0,3}\[((?:[^\]\\]|\\.)+)\]:[ \t]*(<[^>\n]*>|\S+)(?:[ \t]+("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^)\\]|\\.)*\)))?[ \t]*$`)
)

// Convert renders Markdown source to an HTML fragment.
func Convert(src string, opts Options) Result {
	p := &parser{opts: opts, refs: map[string]linkRef{}, ids: map[string]int{}}
	lines := p.extractRefs(splitLines(src))

	var b strings.Builder
	b.Grow(len(src) + len(src)/2)
	p.parseBlocks(lines, false, &b)

	res := Result{HTML: b.String(), Headings: p.headings}
	for _, h := range p.headings {
		if h.Level == 1 {
			res.Title = h.Text
			break
		}
	}
	return res
}

// splitLines normalises line endings, encoding and leading tabs.
func splitLines(src string) []string {
	src = strings.TrimPrefix(src, "\uFEFF")
	if !utf8.ValidString(src) {
		src = strings.ToValidUTF8(src, "\uFFFD")
	}
	src = strings.ReplaceAll(src, "\r\n", "\n")
	src = strings.ReplaceAll(src, "\r", "\n")
	src = strings.ReplaceAll(src, "\x00", "\uFFFD")
	lines := strings.Split(src, "\n")
	for i, l := range lines {
		if strings.Contains(l, "\t") {
			lines[i] = expandLeadingTabs(l)
		}
	}
	return lines
}

// expandLeadingTabs converts tabs in the indentation to spaces (tab stop 4).
func expandLeadingTabs(l string) string {
	var b strings.Builder
	col := 0
	for i := 0; i < len(l); i++ {
		switch l[i] {
		case ' ':
			b.WriteByte(' ')
			col++
		case '\t':
			n := 4 - col%4
			b.WriteString(strings.Repeat(" ", n))
			col += n
		default:
			b.WriteString(l[i:])
			return b.String()
		}
	}
	return b.String()
}

// extractRefs collects [label]: url "title" definitions and drops those lines.
func (p *parser) extractRefs(lines []string) []string {
	out := make([]string, 0, len(lines))
	var fence *fenceInfo
	for _, l := range lines {
		if fence != nil {
			if fence.closes(l) {
				fence = nil
			}
			out = append(out, l)
			continue
		}
		if f, ok := openFence(l); ok {
			fence = &f
			out = append(out, l)
			continue
		}
		if strings.Contains(l, "]:") {
			if m := refDefRe.FindStringSubmatch(l); m != nil {
				label := normalizeLabel(m[1])
				if _, exists := p.refs[label]; !exists && label != "" {
					dest := m[2]
					if strings.HasPrefix(dest, "<") {
						dest = dest[1 : len(dest)-1]
					}
					title := ""
					if len(m[3]) >= 2 {
						title = unescapeBackslashes(m[3][1 : len(m[3])-1])
					}
					p.refs[label] = linkRef{dest: unescapeBackslashes(dest), title: title}
				}
				continue
			}
		}
		out = append(out, l)
	}
	return out
}

func normalizeLabel(s string) string {
	return strings.ToLower(strings.Join(strings.Fields(s), " "))
}

func indentOf(l string) int {
	n := 0
	for n < len(l) && l[n] == ' ' {
		n++
	}
	return n
}

func isBlank(l string) bool { return strings.TrimSpace(l) == "" }

// stripIndent removes up to n leading spaces.
func stripIndent(l string, n int) string {
	i := 0
	for i < n && i < len(l) && l[i] == ' ' {
		i++
	}
	return l[i:]
}

type fenceInfo struct {
	indent int
	char   byte
	n      int
	info   string
}

func openFence(l string) (fenceInfo, bool) {
	ind := indentOf(l)
	if ind > 3 || ind >= len(l) {
		return fenceInfo{}, false
	}
	c := l[ind]
	if c != '`' && c != '~' {
		return fenceInfo{}, false
	}
	n := 0
	for ind+n < len(l) && l[ind+n] == c {
		n++
	}
	if n < 3 {
		return fenceInfo{}, false
	}
	info := strings.TrimSpace(l[ind+n:])
	if c == '`' && strings.Contains(info, "`") {
		return fenceInfo{}, false
	}
	return fenceInfo{indent: ind, char: c, n: n, info: info}, true
}

func (f fenceInfo) closes(l string) bool {
	ind := indentOf(l)
	if ind > 3 {
		return false
	}
	n := 0
	for ind+n < len(l) && l[ind+n] == f.char {
		n++
	}
	return n >= f.n && strings.TrimSpace(l[ind+n:]) == ""
}

type listMarker struct {
	ordered       bool
	char          byte // bullet character, or '.'/')' for ordered lists
	start         int
	indent        int
	contentIndent int
	content       string
	empty         bool
}

func parseListMarker(l string) (listMarker, bool) {
	ind := indentOf(l)
	if ind > 3 || ind >= len(l) {
		return listMarker{}, false
	}
	if c := l[ind]; c != '-' && c != '+' && c != '*' && (c < '0' || c > '9') {
		return listMarker{}, false
	}
	if m := bulletRe.FindStringSubmatchIndex(l); m != nil {
		ind := m[3] - m[2]
		return finishMarker(l, listMarker{char: l[m[4]], indent: ind}, ind+1), true
	}
	if m := orderedRe.FindStringSubmatchIndex(l); m != nil {
		ind := m[3] - m[2]
		start, _ := strconv.Atoi(l[m[4]:m[5]])
		mk := listMarker{ordered: true, char: l[m[6]], start: start, indent: ind}
		return finishMarker(l, mk, m[7]), true
	}
	return listMarker{}, false
}

// finishMarker works out where the item content starts. afterMarker is the
// byte offset just past the marker character(s).
func finishMarker(l string, mk listMarker, afterMarker int) listMarker {
	rest := l[afterMarker:]
	if strings.TrimSpace(rest) == "" {
		mk.empty = true
		mk.contentIndent = afterMarker + 1
		return mk
	}
	sp := indentOf(rest)
	if sp > 4 { // content is an indented code block: only one space belongs to the marker
		sp = 1
	}
	mk.contentIndent = afterMarker + sp
	mk.content = l[mk.contentIndent:]
	return mk
}

// isHR reports whether l is a thematic break (cheap check before the regex).
func isHR(l string) bool {
	ind := indentOf(l)
	if ind > 3 || ind >= len(l) {
		return false
	}
	if c := l[ind]; c != '*' && c != '-' && c != '_' {
		return false
	}
	return hrRe.MatchString(l)
}

// isSetext reports whether l underlines a setext heading (0 = no).
func isSetext(l string) int {
	ind := indentOf(l)
	if ind > 3 || ind >= len(l) {
		return 0
	}
	switch l[ind] {
	case '=':
		if setextH1Re.MatchString(l) {
			return 1
		}
	case '-':
		if setextH2Re.MatchString(l) {
			return 2
		}
	}
	return 0
}

// startsBlock reports whether l begins a block that may interrupt a paragraph.
func (p *parser) startsBlock(l string) bool {
	ind := indentOf(l)
	if ind > 3 || ind >= len(l) {
		return false
	}
	switch c := l[ind]; {
	case c == '#':
		return atxRe.MatchString(l)
	case c == '>':
		return true
	case c == '`' || c == '~':
		_, ok := openFence(l)
		return ok
	case c == '<':
		return p.opts.Unsafe && htmlBlockRe.MatchString(l)
	}
	if isHR(l) {
		return true
	}
	if mk, ok := parseListMarker(l); ok && !mk.empty {
		return !mk.ordered || mk.start == 1
	}
	return false
}

// parseBlocks renders a sequence of lines as block-level HTML. When tight is
// true (inside a tight list item) paragraphs are written without <p> tags.
func (p *parser) parseBlocks(lines []string, tight bool, b *strings.Builder) {
	n := len(lines)
	for i := 0; i < n; {
		line := lines[i]
		if isBlank(line) {
			i++
			continue
		}
		ind := indentOf(line)

		// Indented code block.
		if ind >= 4 {
			j := i
			var body []string
			for j < n && (isBlank(lines[j]) || indentOf(lines[j]) >= 4) {
				body = append(body, stripIndent(lines[j], 4))
				j++
			}
			for len(body) > 0 && isBlank(body[len(body)-1]) {
				body = body[:len(body)-1]
			}
			b.WriteString("<pre><code>")
			b.WriteString(escapeHTML(strings.Join(body, "\n") + "\n"))
			b.WriteString("</code></pre>\n")
			i = j
			continue
		}

		if f, ok := openFence(line); ok {
			i = p.fencedCode(lines, i, f, b)
			continue
		}

		if line[ind] == '#' {
			if m := atxRe.FindStringSubmatch(line); m != nil {
				p.heading(len(m[1]), m[2], b)
				i++
				continue
			}
		}

		if isHR(line) {
			b.WriteString("<hr>\n")
			i++
			continue
		}

		if line[ind] == '>' {
			i = p.blockquote(lines, i, b)
			continue
		}

		if p.opts.Unsafe && line[ind] == '<' && htmlBlockRe.MatchString(line) {
			j := i
			for j < n && !isBlank(lines[j]) {
				b.WriteString(lines[j])
				b.WriteByte('\n')
				j++
			}
			i = j
			continue
		}

		if p.isTableStart(lines, i) {
			i = p.table(lines, i, b)
			continue
		}

		if mk, ok := parseListMarker(line); ok {
			i = p.list(lines, i, mk, b)
			continue
		}

		i = p.paragraph(lines, i, tight, b)
	}
}

func (p *parser) fencedCode(lines []string, i int, f fenceInfo, b *strings.Builder) int {
	j := i + 1
	var body []string
	for j < len(lines) {
		if f.closes(lines[j]) {
			j++
			break
		}
		body = append(body, stripIndent(lines[j], f.indent))
		j++
	}
	lang := ""
	if f.info != "" {
		lang = sanitizeLang(unescapeBackslashes(strings.Fields(f.info)[0]))
	}
	if lang != "" {
		b.WriteString(`<pre><code class="language-` + lang + `">`)
	} else {
		b.WriteString("<pre><code>")
	}
	if len(body) > 0 {
		b.WriteString(escapeHTML(strings.Join(body, "\n") + "\n"))
	}
	b.WriteString("</code></pre>\n")
	return j
}

func sanitizeLang(s string) string {
	var b strings.Builder
	for _, r := range s {
		if r < 128 && (unicode.IsLetter(r) || unicode.IsDigit(r) || strings.ContainsRune("_+#.-", r)) {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func (p *parser) heading(level int, text string, b *strings.Builder) {
	inner := p.inline(strings.TrimSpace(text))
	plain := strings.TrimSpace(stripTags(inner))
	id := p.uniqueID(slugify(plain))
	p.headings = append(p.headings, Heading{Level: level, ID: id, Text: plain})
	lv := strconv.Itoa(level)
	b.WriteString("<h" + lv + ` id="` + id + `">` + inner)
	b.WriteString(`<a class="anchor" href="#` + id + `" aria-label="Link to this section">#</a>`)
	b.WriteString("</h" + lv + ">\n")
}

func (p *parser) uniqueID(base string) string {
	if base == "" {
		base = "section"
	}
	n, seen := p.ids[base]
	p.ids[base] = n + 1
	if !seen {
		return base
	}
	for {
		id := base + "-" + strconv.Itoa(n)
		if _, taken := p.ids[id]; !taken {
			p.ids[id] = 1
			return id
		}
		n++
	}
}

// slugify builds a GitHub-style anchor id from heading text.
func slugify(s string) string {
	var b strings.Builder
	dash := false
	for _, r := range strings.ToLower(s) {
		switch {
		case unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_':
			b.WriteRune(r)
			dash = false
		case r == ' ' || r == '-':
			if !dash && b.Len() > 0 {
				b.WriteByte('-')
				dash = true
			}
		}
	}
	return strings.TrimRight(b.String(), "-")
}

func (p *parser) blockquote(lines []string, i int, b *strings.Builder) int {
	var inner []string
	j := i
	for j < len(lines) {
		l := lines[j]
		if isBlank(l) {
			break
		}
		ind := indentOf(l)
		if ind <= 3 && l[ind] == '>' {
			rest := l[ind+1:]
			if strings.HasPrefix(rest, " ") {
				rest = rest[1:]
			}
			inner = append(inner, rest)
			j++
			continue
		}
		// Lazy continuation of a paragraph inside the quote.
		if len(inner) > 0 && !isBlank(inner[len(inner)-1]) && !p.startsBlock(l) && isSetext(l) != 2 {
			inner = append(inner, l)
			j++
			continue
		}
		break
	}

	if len(inner) > 0 {
		if m := alertRe.FindStringSubmatch(inner[0]); m != nil {
			kind := strings.ToLower(m[1])
			label := strings.ToUpper(kind[:1]) + kind[1:]
			b.WriteString(`<div class="callout callout-` + kind + `" role="note">` + "\n")
			b.WriteString(`<p class="callout-title">` + label + "</p>\n")
			p.parseBlocks(inner[1:], false, b)
			b.WriteString("</div>\n")
			return j
		}
	}
	b.WriteString("<blockquote>\n")
	p.parseBlocks(inner, false, b)
	b.WriteString("</blockquote>\n")
	return j
}

func (p *parser) paragraph(lines []string, i int, tight bool, b *strings.Builder) int {
	para := []string{lines[i]}
	j := i + 1
	for j < len(lines) {
		l := lines[j]
		if isBlank(l) {
			break
		}
		if level := isSetext(l); level > 0 {
			text := make([]string, len(para))
			for k, pl := range para {
				text[k] = strings.TrimSpace(pl)
			}
			p.heading(level, strings.Join(text, "\n"), b)
			return j + 1
		}
		if indentOf(l) < 4 && (p.startsBlock(l) || p.isTableStart(lines, j)) {
			break
		}
		para = append(para, l)
		j++
	}

	for k := range para {
		para[k] = strings.TrimLeft(para[k], " ")
	}
	para[len(para)-1] = strings.TrimRight(para[len(para)-1], " ")
	content := p.inline(strings.Join(para, "\n"))
	if tight {
		b.WriteString(content)
		b.WriteByte('\n')
	} else {
		b.WriteString("<p>" + content + "</p>\n")
	}
	return j
}

// ---- Tables (GFM) ----

func (p *parser) isTableStart(lines []string, i int) bool {
	if i+1 >= len(lines) || !strings.Contains(lines[i], "|") || indentOf(lines[i]) > 3 {
		return false
	}
	d := lines[i+1]
	if !strings.Contains(d, "|") && !strings.Contains(d, ":") {
		return false
	}
	if !tableDelimRe.MatchString(d) {
		return false
	}
	return len(splitRow(lines[i])) == len(splitRow(d))
}

// splitRow splits a table row into trimmed cells, honouring "\|" escapes.
func splitRow(l string) []string {
	l = strings.TrimSpace(l)
	l = strings.TrimPrefix(l, "|")
	if strings.HasSuffix(l, "|") && !strings.HasSuffix(l, `\|`) {
		l = l[:len(l)-1]
	}
	var cells []string
	var cur strings.Builder
	for i := 0; i < len(l); i++ {
		c := l[i]
		if c == '\\' && i+1 < len(l) && l[i+1] == '|' {
			cur.WriteByte('|')
			i++
			continue
		}
		if c == '|' {
			cells = append(cells, strings.TrimSpace(cur.String()))
			cur.Reset()
			continue
		}
		cur.WriteByte(c)
	}
	return append(cells, strings.TrimSpace(cur.String()))
}

func (p *parser) table(lines []string, i int, b *strings.Builder) int {
	header := splitRow(lines[i])
	delims := splitRow(lines[i+1])
	aligns := make([]string, len(delims))
	for k, d := range delims {
		left, right := strings.HasPrefix(d, ":"), strings.HasSuffix(d, ":")
		switch {
		case left && right:
			aligns[k] = "center"
		case right:
			aligns[k] = "right"
		case left:
			aligns[k] = "left"
		}
	}

	cell := func(tag, content string, k int) {
		if aligns[k] != "" {
			b.WriteString("<" + tag + ` style="text-align:` + aligns[k] + `">`)
		} else {
			b.WriteString("<" + tag + ">")
		}
		b.WriteString(p.inline(content))
		b.WriteString("</" + tag + ">\n")
	}

	b.WriteString("<div class=\"table-wrap\">\n<table>\n<thead>\n<tr>\n")
	for k, h := range header {
		cell("th", h, k)
	}
	b.WriteString("</tr>\n</thead>\n")

	j := i + 2
	bodyOpen := false
	for j < len(lines) {
		l := lines[j]
		if isBlank(l) || p.startsBlock(l) {
			break
		}
		if !bodyOpen {
			b.WriteString("<tbody>\n")
			bodyOpen = true
		}
		row := splitRow(l)
		b.WriteString("<tr>\n")
		for k := range header {
			c := ""
			if k < len(row) {
				c = row[k]
			}
			cell("td", c, k)
		}
		b.WriteString("</tr>\n")
		j++
	}
	if bodyOpen {
		b.WriteString("</tbody>\n")
	}
	b.WriteString("</table>\n</div>\n")
	return j
}

// ---- Lists ----

type listItem struct {
	lines []string
}

func (p *parser) list(lines []string, i int, first listMarker, b *strings.Builder) int {
	var items []*listItem
	cur := &listItem{lines: []string{first.content}}
	ci := first.contentIndent
	loose := false
	sawBlank := false

	j := i + 1
	for j < len(lines) {
		l := lines[j]
		if isBlank(l) {
			cur.lines = append(cur.lines, "")
			sawBlank = true
			j++
			continue
		}
		ind := indentOf(l)
		if ind >= ci {
			cur.lines = append(cur.lines, l[ci:])
			sawBlank = false
			j++
			continue
		}
		if mk, ok := parseListMarker(l); ok && mk.ordered == first.ordered && mk.char == first.char {
			if sawBlank {
				loose = true
			}
			items = append(items, cur)
			cur = &listItem{lines: []string{mk.content}}
			ci = mk.contentIndent
			sawBlank = false
			j++
			continue
		}
		if sawBlank {
			break
		}
		// Lazy paragraph continuation.
		last := cur.lines[len(cur.lines)-1]
		if !isBlank(last) && !p.startsBlock(l) && !isHR(l) {
			cur.lines = append(cur.lines, strings.TrimLeft(l, " "))
			j++
			continue
		}
		break
	}
	items = append(items, cur)

	for _, it := range items {
		for len(it.lines) > 0 && isBlank(it.lines[len(it.lines)-1]) {
			it.lines = it.lines[:len(it.lines)-1]
		}
		if !loose && itemIsLoose(it.lines) {
			loose = true
		}
	}

	tag := "ul"
	if first.ordered {
		tag = "ol"
	}
	hasTasks := false
	for _, it := range items {
		if len(it.lines) > 0 && taskRe.MatchString(it.lines[0]) {
			hasTasks = true
			break
		}
	}

	b.WriteString("<" + tag)
	if first.ordered && first.start != 1 {
		b.WriteString(` start="` + strconv.Itoa(first.start) + `"`)
	}
	if hasTasks {
		b.WriteString(` class="contains-task-list"`)
	}
	b.WriteString(">\n")

	for _, it := range items {
		checkbox := ""
		if len(it.lines) > 0 {
			if m := taskRe.FindStringSubmatch(it.lines[0]); m != nil {
				if m[1] == " " {
					checkbox = `<input type="checkbox" disabled> `
				} else {
					checkbox = `<input type="checkbox" checked disabled> `
				}
				it.lines[0] = it.lines[0][len(m[0]):]
			}
		}
		var inner strings.Builder
		p.parseBlocks(it.lines, !loose, &inner)
		s := strings.TrimRight(inner.String(), "\n")
		if checkbox != "" {
			b.WriteString(`<li class="task-list-item">`)
			if strings.HasPrefix(s, "<p>") {
				s = "<p>" + checkbox + s[3:]
			} else {
				s = checkbox + s
			}
		} else {
			b.WriteString("<li>")
		}
		b.WriteString(s)
		b.WriteString("</li>\n")
	}
	b.WriteString("</" + tag + ">\n")
	return j
}

// itemIsLoose reports whether a list item directly contains two blocks
// separated by a blank line (ignoring blanks inside code fences and nested lists).
func itemIsLoose(lines []string) bool {
	var fence *fenceInfo
	for k, l := range lines {
		if fence != nil {
			if fence.closes(l) {
				fence = nil
			}
			continue
		}
		if f, ok := openFence(l); ok {
			fence = &f
			continue
		}
		if !isBlank(l) || k == 0 {
			continue
		}
		for m := k + 1; m < len(lines); m++ {
			if isBlank(lines[m]) {
				continue
			}
			next := lines[m]
			if indentOf(next) == 0 {
				if _, isItem := parseListMarker(next); !isItem {
					return true
				}
			}
			break
		}
	}
	return false
}

// ---- Escaping helpers ----

var htmlEscaper = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;")

func escapeHTML(s string) string { return htmlEscaper.Replace(s) }

var tagRe = regexp.MustCompile(`<[^>]*>`)

// stripTags turns rendered inline HTML back into plain text.
func stripTags(s string) string {
	return html.UnescapeString(tagRe.ReplaceAllString(s, ""))
}

func unescapeBackslashes(s string) string {
	if !strings.Contains(s, `\`) {
		return s
	}
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] == '\\' && i+1 < len(s) && isASCIIPunct(s[i+1]) {
			i++
		}
		b.WriteByte(s[i])
	}
	return b.String()
}

func isASCIIPunct(c byte) bool {
	return strings.IndexByte("!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~", c) >= 0
}
