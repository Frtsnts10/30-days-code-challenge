package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"
)

var ts *httptest.Server

// TestMain starts a throw-away real redis-server (port 6391) unless REDIS_TEST_ADDR points at one.
func TestMain(m *testing.M) {
	addr := os.Getenv("REDIS_TEST_ADDR")
	if addr == "" {
		addr = "127.0.0.1:6391"
		cmd := exec.Command("redis-server", "--port", "6391", "--save", "", "--appendonly", "no")
		if err := cmd.Start(); err != nil {
			println("redis-server not found; set REDIS_TEST_ADDR:", err.Error())
			os.Exit(1)
		}
		defer cmd.Process.Kill()
		time.Sleep(500 * time.Millisecond)
	}
	ts = httptest.NewServer(newHandler(NewServer(addr, "", ""), "", ""))
	code := m.Run()
	ts.Close()
	os.Exit(code)
}

func call(t *testing.T, method, path string, body any) (int, map[string]any) {
	t.Helper()
	var rd *strings.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = strings.NewReader(string(b))
	} else {
		rd = strings.NewReader("")
	}
	req, _ := http.NewRequest(method, ts.URL+path, rd)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var out map[string]any
	json.NewDecoder(res.Body).Decode(&out)
	return res.StatusCode, out
}

func TestCRUDAllTypes(t *testing.T) {
	call(t, "POST", "/api/flush", map[string]any{"db": 15, "confirm": "FLUSH"})
	cases := map[string]any{
		"string": "hello",
		"hash":   map[string]string{"a": "1", "b": "2"},
		"list":   []string{"x", "y", "z"},
		"set":    []string{"m1", "m2"},
		"zset":   []map[string]any{{"member": "p", "score": 1.5}, {"member": "q", "score": 2}},
	}
	for typ, val := range cases {
		code, out := call(t, "PUT", "/api/key", map[string]any{"db": 15, "key": "t:" + typ, "type": typ, "value": val, "create": true, "ttl": 100})
		if code != 200 {
			t.Fatalf("create %s: %d %v", typ, code, out)
		}
		code, out = call(t, "GET", "/api/key?db=15&key=t:"+typ, nil)
		if code != 200 || out["type"] != typ || out["size"].(float64) < 1 {
			t.Fatalf("get %s: %d %v", typ, code, out)
		}
		if ttl := out["ttl"].(float64); ttl < 90 || ttl > 100 {
			t.Fatalf("ttl %s = %v", typ, ttl)
		}
	}
	if code, _ := call(t, "PUT", "/api/key", map[string]any{"db": 15, "key": "t:string", "type": "string", "value": "x", "create": true}); code != 409 {
		t.Fatalf("duplicate create should be 409, got %d", code)
	}
	// edit replaces value and drops ttl
	call(t, "PUT", "/api/key", map[string]any{"db": 15, "key": "t:string", "type": "string", "value": "changed"})
	_, out := call(t, "GET", "/api/key?db=15&key=t:string", nil)
	if out["value"] != "changed" || out["ttl"].(float64) != -1 {
		t.Fatalf("edit: %v", out)
	}
}

func TestScanPatternAndPagination(t *testing.T) {
	call(t, "POST", "/api/flush", map[string]any{"db": 14, "confirm": "FLUSH"})
	for i := 0; i < 120; i++ {
		call(t, "PUT", "/api/key", map[string]any{"db": 14, "key": "page:" + strings.Repeat("k", i%3) + string(rune('a'+i%26)) + string(rune('A'+i/26)), "type": "string", "value": "v"})
	}
	call(t, "PUT", "/api/key", map[string]any{"db": 14, "key": "other", "type": "string", "value": "v"})
	total := 0
	cursor := "0"
	for i := 0; i < 20; i++ {
		_, out := call(t, "GET", "/api/keys?db=14&pattern=page:*&count=10&cursor="+cursor, nil)
		total += len(out["keys"].([]any))
		cursor = out["cursor"].(string)
		if cursor == "0" {
			break
		}
	}
	if total == 0 || cursor != "0" {
		t.Fatalf("pagination total=%d cursor=%s", total, cursor)
	}
	_, out := call(t, "GET", "/api/keys?db=14&pattern=other", nil)
	if len(out["keys"].([]any)) != 1 {
		t.Fatalf("pattern: %v", out)
	}
}

func TestTTLDeleteFlushAndErrors(t *testing.T) {
	call(t, "PUT", "/api/key", map[string]any{"db": 13, "key": "k", "type": "string", "value": "v"})
	if code, _ := call(t, "PUT", "/api/ttl", map[string]any{"db": 13, "key": "k", "ttl": 50}); code != 200 {
		t.Fatal("set ttl")
	}
	_, out := call(t, "GET", "/api/key?db=13&key=k", nil)
	if out["ttl"].(float64) <= 0 {
		t.Fatalf("ttl not set: %v", out)
	}
	call(t, "PUT", "/api/ttl", map[string]any{"db": 13, "key": "k", "ttl": 0})
	_, out = call(t, "GET", "/api/key?db=13&key=k", nil)
	if out["ttl"].(float64) != -1 {
		t.Fatalf("ttl not removed: %v", out)
	}
	if code, _ := call(t, "PUT", "/api/ttl", map[string]any{"db": 13, "key": "nope", "ttl": 5}); code != 404 {
		t.Fatalf("ttl on missing key: %d", code)
	}
	if code, _ := call(t, "DELETE", "/api/key?db=13&key=k", nil); code != 200 {
		t.Fatal("delete")
	}
	if code, _ := call(t, "DELETE", "/api/key?db=13&key=k", nil); code != 404 {
		t.Fatal("delete missing should 404")
	}
	if code, _ := call(t, "GET", "/api/key?db=13&key=k", nil); code != 404 {
		t.Fatal("get missing should 404")
	}
	call(t, "PUT", "/api/key", map[string]any{"db": 13, "key": "k", "type": "string", "value": "v"})
	if code, _ := call(t, "POST", "/api/flush", map[string]any{"db": 13}); code != 400 {
		t.Fatalf("flush without confirm must be 400, got %d", code)
	}
	if code, _ := call(t, "GET", "/api/key?db=13&key=k", nil); code != 200 {
		t.Fatal("key must survive unconfirmed flush")
	}
	call(t, "POST", "/api/flush", map[string]any{"db": 13, "confirm": "FLUSH"})
	if code, _ := call(t, "GET", "/api/key?db=13&key=k", nil); code != 404 {
		t.Fatal("flush did not clear")
	}
	for _, c := range []struct{ m, p string }{
		{"GET", "/api/keys?db=abc"}, {"GET", "/api/keys?count=0"}, {"GET", "/api/key"}, {"GET", "/api/keys?db=99"},
	} {
		if code, out := call(t, c.m, c.p, nil); code != 400 || out["error"] == nil {
			t.Fatalf("%s: want 400 got %d %v", c.p, code, out)
		}
	}
	if code, _ := call(t, "PUT", "/api/key", map[string]any{"key": "z", "type": "hash", "value": map[string]string{}}); code != 400 {
		t.Fatal("empty hash must be rejected")
	}
	if code, _ := call(t, "PUT", "/api/key", map[string]any{"key": "z", "type": "bogus", "value": "x"}); code != 400 {
		t.Fatal("bad type must be rejected")
	}
}

func TestInfoAndAuth(t *testing.T) {
	_, out := call(t, "GET", "/api/info", nil)
	if out["version"] == nil || out["databases"].(float64) < 1 {
		t.Fatalf("info: %v", out)
	}
	h := newHandler(NewServer("127.0.0.1:1", "", ""), "admin", "secret")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/api/info", nil))
	if rec.Code != 401 {
		t.Fatalf("want 401 got %d", rec.Code)
	}
	rec = httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/api/info", nil)
	req.SetBasicAuth("admin", "secret")
	h.ServeHTTP(rec, req)
	if rec.Code != 502 || !strings.Contains(rec.Body.String(), "Cannot reach Redis") {
		t.Fatalf("unreachable redis should give friendly 502, got %d %s", rec.Code, rec.Body.String())
	}
}
