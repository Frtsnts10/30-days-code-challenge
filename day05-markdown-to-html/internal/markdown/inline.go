package markdown

import (
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

// inode is one piece of a paragraph: either ready-made HTML or a run of
// emphasis delimiters (*, _ or ~) that is resolved by processEmphasis.
type inode struct {
	delim    bool
	html     string
	ch       byte
	n, orig  int
	canOpen  bool
	canClose bool
	open     []string // tags emitted after the remaining delimiter chars
	close    []string // tags emitted before the remaining delimiter chars
}

var (
	entityRe     = regexp.MustCompile(`^&(?:[a-zA-Z][a-zA-Z0-9]{1,31}|#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6});`)
	autolinkRe   = regexp.MustCompile(`^<([a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^\s<>]*)>`)
	emailLinkRe  = regexp.MustCompile(`^<([a-zA-Z0-9.!#$%&'*+/=?^_` + "`" + `{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*)>`)
	inlineHTMLRe = regexp.MustCompile(`^(?:<!--[\s\S]*?-->|</?[a-zA-Z][a-zA-Z0-9-]*(?:\s+[a-zA-Z_:][a-zA-Z0-9_.:-]*(?:\s*=\s*(?:[^\s"'=<>` + "`" + `]+|'[^']*'|"[^"]*"))?)*\s*/?>)`)
	bareURLRe    = regexp.MustCompile(`^(?:https?://|www\.)[^\s<]+`)
)

// inline renders inline Markdown (emphasis, code, links...) to HTML.
func (p *parser) inline(s string) string {
	if s == "" {
		return ""
	}
	nodes := p.tokenize(s)
	if len(nodes) == 1 && !nodes[0].delim {
		return nodes[0].html
	}
	processEmphasis(nodes)

	var b strings.Builder
	b.Grow(len(s) + 16)
	for _, nd := range nodes {
		if !nd.delim {
			b.WriteString(nd.html)
			continue
		}
		for _, t := range nd.close {
			b.WriteString(t)
		}
		for k := 0; k < nd.n; k++ {
			b.WriteByte(nd.ch)
		}
		for _, t := range nd.open {
			b.WriteString(t)
		}
	}
	return b.String()
}

// specialChars are the bytes that can start inline syntax or need escaping.
const specialChars = "\\\n`*_~![<&>\""

func (p *parser) tokenize(s string) []*inode {
	var nodes []*inode
	var text strings.Builder
	text.Grow(len(s) + 16)
	var closeAt map[int]int
	brackets := func() map[int]int {
		if closeAt == nil {
			closeAt = bracketMatches(s)
		}
		return closeAt
	}
	urls := p.inLink == 0 && (strings.Contains(s, "://") || strings.Contains(s, "www."))
	flush := func() {
		if text.Len() > 0 {
			nodes = append(nodes, &inode{html: text.String()})
			text.Reset()
		}
	}

	for i := 0; i < len(s); {
		c := s[i]
		switch c {
		case '\\':
			if i+1 < len(s) {
				nx := s[i+1]
				if nx == '\n' {
					text.WriteString("<br>\n")
					i += 2
					for i < len(s) && s[i] == ' ' {
						i++
					}
					continue
				}
				if isASCIIPunct(nx) {
					text.WriteString(escapeHTML(string(nx)))
					i += 2
					continue
				}
			}
			text.WriteByte('\\')
			i++

		case '\n':
			t := text.String()
			trimmed := strings.TrimRight(t, " ")
			hard := len(t)-len(trimmed) >= 2
			text.Reset()
			text.WriteString(trimmed)
			if hard {
				text.WriteString("<br>\n")
			} else {
				text.WriteByte('\n')
			}
			i++
			for i < len(s) && s[i] == ' ' {
				i++
			}

		case '`':
			run := runLength(s, i, '`')
			if end := findCodeClose(s, i+run, run); end >= 0 {
				code := strings.ReplaceAll(s[i+run:end], "\n", " ")
				if len(code) >= 2 && code[0] == ' ' && code[len(code)-1] == ' ' && strings.Trim(code, " ") != "" {
					code = code[1 : len(code)-1]
				}
				text.WriteString("<code>" + escapeHTML(code) + "</code>")
				i = end + run
			} else {
				text.WriteString(strings.Repeat("`", run))
				i += run
			}

		case '*', '_', '~':
			run := runLength(s, i, c)
			if c == '~' && run > 2 {
				text.WriteString(s[i : i+run])
				i += run
				continue
			}
			before, after := runeBefore(s, i), runeAfter(s, i+run)
			left := !isSpace(after) && (!isPunctRune(after) || isSpace(before) || isPunctRune(before))
			right := !isSpace(before) && (!isPunctRune(before) || isSpace(after) || isPunctRune(after))
			nd := &inode{delim: true, ch: c, n: run, orig: run}
			if c == '_' {
				nd.canOpen = left && (!right || isPunctRune(before))
				nd.canClose = right && (!left || isPunctRune(after))
			} else {
				nd.canOpen, nd.canClose = left, right
			}
			flush()
			nodes = append(nodes, nd)
			i += run

		case '!':
			if i+1 < len(s) && s[i+1] == '[' {
				if h, end, ok := p.parseLink(s, i+1, brackets(), true); ok {
					text.WriteString(h)
					i = end
					continue
				}
			}
			text.WriteByte('!')
			i++

		case '[':
			if h, end, ok := p.parseLink(s, i, brackets(), false); ok {
				text.WriteString(h)
				i = end
				continue
			}
			text.WriteByte('[')
			i++

		case '<':
			rest := s[i:]
			if m := autolinkRe.FindStringSubmatch(rest); m != nil && p.inLink == 0 {
				text.WriteString(`<a href="` + p.cleanURL(m[1], false) + `">` + escapeHTML(m[1]) + "</a>")
				i += len(m[0])
				continue
			}
			if m := emailLinkRe.FindStringSubmatch(rest); m != nil && p.inLink == 0 {
				text.WriteString(`<a href="mailto:` + escapeHTML(m[1]) + `">` + escapeHTML(m[1]) + "</a>")
				i += len(m[0])
				continue
			}
			if p.opts.Unsafe {
				if m := inlineHTMLRe.FindString(rest); m != "" {
					text.WriteString(m)
					i += len(m)
					continue
				}
			}
			text.WriteString("&lt;")
			i++

		case '&':
			if m := entityRe.FindString(s[i:]); m != "" {
				text.WriteString(m)
				i += len(m)
			} else {
				text.WriteString("&amp;")
				i++
			}

		case '>':
			text.WriteString("&gt;")
			i++
		case '"':
			text.WriteString("&quot;")
			i++

		case 'h', 'w':
			if urls && atWordStart(s, i) {
				if url, ok := matchBareURL(s[i:]); ok {
					href := url
					if strings.HasPrefix(href, "www.") {
						href = "http://" + href
					}
					text.WriteString(`<a href="` + p.cleanURL(href, false) + `">` + escapeHTML(url) + "</a>")
					i += len(url)
					continue
				}
			}
			text.WriteByte(c)
			i++

		default:
			// Copy the whole run of ordinary text in one go.
			j := i + 1
			for j < len(s) && strings.IndexByte(specialChars, s[j]) < 0 && !(urls && (s[j] == 'h' || s[j] == 'w')) {
				j++
			}
			text.WriteString(s[i:j])
			i = j
		}
	}
	flush()
	return nodes
}

func runLength(s string, i int, c byte) int {
	n := 0
	for i+n < len(s) && s[i+n] == c {
		n++
	}
	return n
}

// findCodeClose finds a backtick run of exactly n characters at or after i.
func findCodeClose(s string, i, n int) int {
	for i < len(s) {
		k := strings.IndexByte(s[i:], '`')
		if k < 0 {
			return -1
		}
		start := i + k
		run := runLength(s, start, '`')
		if run == n {
			return start
		}
		i = start + run
	}
	return -1
}

func runeBefore(s string, i int) rune {
	if i == 0 {
		return ' '
	}
	r, _ := utf8.DecodeLastRuneInString(s[:i])
	return r
}

func runeAfter(s string, i int) rune {
	if i >= len(s) {
		return ' '
	}
	r, _ := utf8.DecodeRuneInString(s[i:])
	return r
}

func isSpace(r rune) bool     { return unicode.IsSpace(r) }
func isPunctRune(r rune) bool { return unicode.IsPunct(r) || unicode.IsSymbol(r) }

func atWordStart(s string, i int) bool {
	if i == 0 {
		return true
	}
	r := runeBefore(s, i)
	return isSpace(r) || strings.ContainsRune("(*_~", r)
}

// matchBareURL finds a GFM-style bare URL and trims trailing punctuation.
func matchBareURL(s string) (string, bool) {
	m := bareURLRe.FindString(s)
	if m == "" {
		return "", false
	}
	for len(m) > 0 {
		last := m[len(m)-1]
		if strings.IndexByte("?!.,:*_~'\"", last) >= 0 {
			m = m[:len(m)-1]
			continue
		}
		if last == ')' && strings.Count(m, ")") > strings.Count(m, "(") {
			m = m[:len(m)-1]
			continue
		}
		break
	}
	if strings.HasPrefix(m, "www.") && !strings.Contains(m[4:], ".") {
		return "", false
	}
	if !strings.HasPrefix(m, "www.") && !strings.Contains(m[strings.Index(m, "//")+2:], ".") && !strings.Contains(m, "localhost") {
		return "", false
	}
	return m, true
}

// processEmphasis matches delimiter runs into <em>, <strong> and <del> tags,
// following the CommonMark delimiter algorithm (rule of 3, openers bottom).
// Active delimiters live in a doubly linked list so the work stays linear
// even for adversarial input.
func processEmphasis(nodes []*inode) {
	var d []*inode
	for _, nd := range nodes {
		if nd.delim {
			d = append(d, nd)
		}
	}
	n := len(d)
	if n < 2 {
		return
	}
	prev := make([]int, n)
	next := make([]int, n)
	for i := range d {
		prev[i], next[i] = i-1, i+1
	}
	remove := func(i int) {
		if prev[i] >= 0 {
			next[prev[i]] = next[i]
		}
		if next[i] < n {
			prev[next[i]] = prev[i]
		}
	}
	type key struct {
		ch   byte
		open bool
		mod  int
	}
	bottom := map[key]int{}

	for ci := 0; ci < n; ci = next[ci] {
		c := d[ci]
		if !c.canClose || c.n == 0 {
			continue
		}
		k := key{c.ch, c.canOpen, c.orig % 3}
		if c.ch == '~' {
			k.mod = c.n
		}
		lo, ok := bottom[k]
		if !ok {
			lo = -1
		}
		for c.n > 0 {
			found := -1
			for oi := prev[ci]; oi > lo; oi = prev[oi] {
				o := d[oi]
				if o.ch != c.ch || !o.canOpen || o.n == 0 {
					continue
				}
				if c.ch == '~' {
					if o.n != c.n {
						continue
					}
				} else if (o.canClose || c.canOpen) && (o.orig+c.orig)%3 == 0 && !(o.orig%3 == 0 && c.orig%3 == 0) {
					continue
				}
				found = oi
				break
			}
			if found < 0 {
				bottom[k] = prev[ci]
				if !c.canOpen {
					remove(ci)
				}
				break
			}
			o := d[found]
			use := 1
			if c.ch == '~' {
				use = c.n
			} else if o.n >= 2 && c.n >= 2 {
				use = 2
			}
			tag := "em"
			switch {
			case c.ch == '~':
				tag = "del"
			case use == 2:
				tag = "strong"
			}
			o.n -= use
			c.n -= use
			o.open = append([]string{"<" + tag + ">"}, o.open...)
			c.close = append(c.close, "</"+tag+">")
			// Delimiters between opener and closer can no longer match.
			next[found], prev[ci] = ci, found
			if o.n == 0 {
				remove(found)
			}
			if c.n == 0 {
				remove(ci)
			}
		}
	}
}

// bracketMatches pairs every '[' with its closing ']' in one pass, skipping
// escapes and code spans. Unmatched brackets are absent from the map.
func bracketMatches(s string) map[int]int {
	m := map[int]int{}
	var stack []int
	for j := 0; j < len(s); j++ {
		switch s[j] {
		case '\\':
			j++
		case '`':
			run := runLength(s, j, '`')
			if end := findCodeClose(s, j+run, run); end >= 0 {
				j = end + run - 1
			} else {
				j += run - 1
			}
		case '[':
			stack = append(stack, j)
		case ']':
			if len(stack) > 0 {
				m[stack[len(stack)-1]] = j
				stack = stack[:len(stack)-1]
			}
		}
	}
	return m
}

// parseLink tries to parse a link or image starting at the '[' at index start.
func (p *parser) parseLink(s string, start int, closeAt map[int]int, image bool) (string, int, bool) {
	if !image && p.inLink > 0 {
		return "", 0, false
	}
	j, ok := closeAt[start]
	if !ok {
		return "", 0, false
	}
	label := s[start+1 : j]
	k := j + 1

	var dest, title string
	end := -1
	if k < len(s) && s[k] == '(' {
		if d, t, e, ok := parseInlineDest(s, k+1); ok {
			dest, title, end = d, t, e
		}
	}
	if end < 0 {
		refLabel := label
		refEnd := k
		if k < len(s) && s[k] == '[' {
			if q := strings.IndexByte(s[k+1:], ']'); q >= 0 {
				if inner := s[k+1 : k+1+q]; inner != "" {
					refLabel = inner
				}
				refEnd = k + 1 + q + 1
			}
		}
		ref, ok := p.refs[normalizeLabel(refLabel)]
		if !ok {
			return "", 0, false
		}
		dest, title, end = ref.dest, ref.title, refEnd
	}

	titleAttr := ""
	if title != "" {
		titleAttr = ` title="` + escapeHTML(title) + `"`
	}
	if image {
		alt := stripTags(p.inline(label))
		return `<img src="` + p.cleanURL(dest, true) + `" alt="` + escapeHTML(alt) + `"` + titleAttr + ` loading="lazy">`, end, true
	}
	p.inLink++
	inner := p.inline(label)
	p.inLink--
	return `<a href="` + p.cleanURL(dest, false) + `"` + titleAttr + ">" + inner + "</a>", end, true
}

// parseInlineDest parses `url "title")` starting just after '('.
func parseInlineDest(s string, i int) (dest, title string, end int, ok bool) {
	skipWS := func() {
		for i < len(s) && (s[i] == ' ' || s[i] == '\n' || s[i] == '\t') {
			i++
		}
	}
	skipWS()
	if i < len(s) && s[i] == '<' {
		k := i + 1
		for k < len(s) && s[k] != '>' && s[k] != '\n' && s[k] != '<' {
			if s[k] == '\\' {
				k++
			}
			k++
		}
		if k >= len(s) || s[k] != '>' {
			return "", "", 0, false
		}
		dest = s[i+1 : k]
		i = k + 1
	} else {
		k := i
		depth := 0
		for k < len(s) {
			c := s[k]
			if c == '\\' && k+1 < len(s) {
				k += 2
				continue
			}
			if c == ' ' || c == '\n' || c == '\t' || c < 0x20 {
				break
			}
			if c == '(' {
				depth++
			} else if c == ')' {
				if depth == 0 {
					break
				}
				depth--
			}
			k++
		}
		dest = s[i:k]
		i = k
	}
	skipWS()
	if i < len(s) && (s[i] == '"' || s[i] == '\'' || s[i] == '(') {
		closer := s[i]
		if closer == '(' {
			closer = ')'
		}
		k := i + 1
		for k < len(s) && s[k] != closer {
			if s[k] == '\\' {
				k++
			}
			k++
		}
		if k >= len(s) {
			return "", "", 0, false
		}
		title = unescapeBackslashes(s[i+1 : k])
		i = k + 1
		skipWS()
	}
	if i >= len(s) || s[i] != ')' {
		return "", "", 0, false
	}
	return unescapeBackslashes(dest), title, i + 1, true
}

// cleanURL rewrites .md links, blocks dangerous schemes in safe mode and
// escapes the result for use inside an HTML attribute.
func (p *parser) cleanURL(u string, image bool) string {
	u = strings.TrimSpace(u)
	lower := strings.ToLower(u)
	if !p.opts.Unsafe {
		if strings.HasPrefix(lower, "javascript:") || strings.HasPrefix(lower, "vbscript:") || strings.HasPrefix(lower, "file:") ||
			(strings.HasPrefix(lower, "data:") && !(image && strings.HasPrefix(lower, "data:image/") && !strings.HasPrefix(lower, "data:image/svg"))) {
			return "#"
		}
	}
	if p.opts.RewriteMdLinks && !image && !strings.Contains(u, "://") && !strings.HasPrefix(lower, "mailto:") {
		path, frag := u, ""
		if h := strings.IndexByte(u, '#'); h >= 0 {
			path, frag = u[:h], u[h:]
		}
		lp := strings.ToLower(path)
		switch {
		case strings.HasSuffix(lp, ".md"):
			u = path[:len(path)-3] + ".html" + frag
		case strings.HasSuffix(lp, ".markdown"):
			u = path[:len(path)-9] + ".html" + frag
		}
	}
	u = strings.ReplaceAll(u, " ", "%20")
	// Keep existing entities, escape everything else.
	var b strings.Builder
	for i := 0; i < len(u); i++ {
		switch u[i] {
		case '&':
			if m := entityRe.FindString(u[i:]); m != "" {
				b.WriteString(m)
				i += len(m) - 1
			} else {
				b.WriteString("&amp;")
			}
		case '"':
			b.WriteString("%22")
		case '<':
			b.WriteString("%3C")
		case '>':
			b.WriteString("%3E")
		default:
			b.WriteByte(u[i])
		}
	}
	return b.String()
}
