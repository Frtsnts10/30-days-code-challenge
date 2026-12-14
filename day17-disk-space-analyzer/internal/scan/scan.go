// Package scan walks a directory tree concurrently and aggregates sizes.
package scan

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
)

// Node is a file or directory with its aggregated (recursive) size.
type Node struct {
	Name     string  `json:"name"`
	Path     string  `json:"path"`
	IsDir    bool    `json:"is_dir"`
	Size     int64   `json:"size"`
	Files    int64   `json:"files"`
	Children []*Node `json:"children,omitempty"`
}

// ExtStat is the total size of all files sharing an extension.
type ExtStat struct {
	Ext   string `json:"ext"`
	Size  int64  `json:"size"`
	Count int64  `json:"count"`
}

// Result is the outcome of a scan.
type Result struct {
	Root     *Node
	TopFiles []*Node
	Exts     []ExtStat
	Errors   []string // unreadable paths (permission denied, vanished files...)
}

// Options controls a scan.
type Options struct {
	Exclude  []string // glob patterns matched against base names
	TopFiles int      // how many largest files to keep
	Workers  int      // max concurrent directory reads
}

type scanner struct {
	opt  Options
	sem  chan struct{}
	ctx  context.Context
	mu   sync.Mutex
	errs []string
	exts map[string]*ExtStat
	all  []*Node // candidate large files, pruned periodically
}

// Scan analyses root. It never follows symlinks and keeps going past
// unreadable entries, reporting them in Result.Errors.
func Scan(ctx context.Context, root string, opt Options) (*Result, error) {
	abs, err := filepath.Abs(root)
	if err != nil {
		return nil, err
	}
	st, err := os.Lstat(abs)
	if err != nil {
		return nil, err
	}
	if !st.IsDir() {
		return nil, errors.New(abs + " is not a directory")
	}
	if opt.Workers <= 0 {
		opt.Workers = 16
	}
	if opt.TopFiles <= 0 {
		opt.TopFiles = 10
	}
	s := &scanner{opt: opt, sem: make(chan struct{}, opt.Workers), ctx: ctx, exts: map[string]*ExtStat{}}
	node := &Node{Name: filepath.Base(abs), Path: abs, IsDir: true}
	s.walk(node)
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	sort.Slice(s.all, func(i, j int) bool { return s.all[i].Size > s.all[j].Size })
	if len(s.all) > opt.TopFiles {
		s.all = s.all[:opt.TopFiles]
	}
	exts := make([]ExtStat, 0, len(s.exts))
	for _, e := range s.exts {
		exts = append(exts, *e)
	}
	sort.Slice(exts, func(i, j int) bool { return exts[i].Size > exts[j].Size })
	sort.Strings(s.errs)
	return &Result{Root: node, TopFiles: s.all, Exts: exts, Errors: s.errs}, nil
}

func (s *scanner) fail(path string, err error) {
	s.mu.Lock()
	s.errs = append(s.errs, path+": "+shortErr(err))
	s.mu.Unlock()
}

func shortErr(err error) string {
	switch {
	case errors.Is(err, os.ErrPermission):
		return "permission denied"
	case errors.Is(err, os.ErrNotExist):
		return "disappeared during scan"
	}
	return err.Error()
}

func (s *scanner) excluded(name string) bool {
	for _, p := range s.opt.Exclude {
		if ok, _ := filepath.Match(p, name); ok {
			return true
		}
	}
	return false
}

func (s *scanner) walk(dir *Node) {
	if s.ctx.Err() != nil {
		return
	}
	s.sem <- struct{}{}
	entries, err := os.ReadDir(dir.Path)
	<-s.sem
	if err != nil {
		s.fail(dir.Path, err)
		return
	}
	var wg sync.WaitGroup
	for _, e := range entries {
		if s.excluded(e.Name()) {
			continue
		}
		child := &Node{Name: e.Name(), Path: filepath.Join(dir.Path, e.Name())}
		switch {
		case e.IsDir():
			child.IsDir = true
			dir.Children = append(dir.Children, child)
			wg.Add(1)
			go func() { defer wg.Done(); s.walk(child) }()
		case e.Type()&os.ModeSymlink != 0:
			// Symlinks are skipped: following them risks loops and double counting.
		default:
			info, err := e.Info()
			if err != nil {
				s.fail(child.Path, err)
				continue
			}
			if !info.Mode().IsRegular() {
				continue
			}
			child.Size, child.Files = info.Size(), 1
			dir.Children = append(dir.Children, child)
			s.record(child)
		}
	}
	wg.Wait()
	for _, c := range dir.Children {
		dir.Size += c.Size
		dir.Files += c.Files
	}
	sort.Slice(dir.Children, func(i, j int) bool { return dir.Children[i].Size > dir.Children[j].Size })
}

func (s *scanner) record(f *Node) {
	ext := strings.ToLower(filepath.Ext(f.Name))
	if ext == "" {
		ext = "(none)"
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	e := s.exts[ext]
	if e == nil {
		e = &ExtStat{Ext: ext}
		s.exts[ext] = e
	}
	e.Size += f.Size
	e.Count++
	s.all = append(s.all, f)
	// Keep memory bounded on huge trees: prune when the candidate list grows large.
	if len(s.all) > s.opt.TopFiles*200+1000 {
		sort.Slice(s.all, func(i, j int) bool { return s.all[i].Size > s.all[j].Size })
		s.all = s.all[:s.opt.TopFiles]
	}
}
