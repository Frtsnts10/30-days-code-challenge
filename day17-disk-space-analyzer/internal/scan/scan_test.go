package scan

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func write(t *testing.T, path string, n int) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, make([]byte, n), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestScanAggregates(t *testing.T) {
	d := t.TempDir()
	write(t, filepath.Join(d, "a/big.bin"), 5000)
	write(t, filepath.Join(d, "a/sub/x.txt"), 100)
	write(t, filepath.Join(d, "b/y.txt"), 200)
	write(t, filepath.Join(d, "node_modules/z.js"), 9999)
	_ = os.Symlink(d, filepath.Join(d, "loop")) // must not be followed

	res, err := Scan(context.Background(), d, Options{Exclude: []string{"node_modules"}, TopFiles: 2})
	if err != nil {
		t.Fatal(err)
	}
	if res.Root.Size != 5300 || res.Root.Files != 3 {
		t.Fatalf("root = %d bytes / %d files, want 5300 / 3", res.Root.Size, res.Root.Files)
	}
	if res.Root.Children[0].Name != "a" {
		t.Fatalf("largest child = %s, want a", res.Root.Children[0].Name)
	}
	if len(res.TopFiles) != 2 || res.TopFiles[0].Size != 5000 {
		t.Fatalf("bad top files: %+v", res.TopFiles)
	}
	if res.Exts[0].Ext != ".bin" {
		t.Fatalf("top ext = %s, want .bin", res.Exts[0].Ext)
	}
}

func TestScanErrors(t *testing.T) {
	if _, err := Scan(context.Background(), "/definitely/not/here", Options{}); err == nil {
		t.Fatal("expected error for missing dir")
	}
	f := filepath.Join(t.TempDir(), "f")
	write(t, f, 1)
	if _, err := Scan(context.Background(), f, Options{}); err == nil {
		t.Fatal("expected error for a file")
	}
}

func TestScanCancelled(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := Scan(ctx, t.TempDir(), Options{}); err == nil {
		t.Fatal("expected cancellation error")
	}
}
