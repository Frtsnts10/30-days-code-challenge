package api

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/Frtsnts10/30-days-code-challenge/day10-currency-converter-api/internal/ratelimit"
	"github.com/Frtsnts10/30-days-code-challenge/day10-currency-converter-api/internal/rates"
)

func setup(t *testing.T, perMin float64, burst int, upstream http.HandlerFunc) (*httptest.Server, func()) {
	up := httptest.NewServer(upstream)
	svc := rates.New(up.URL+"/%s", "", time.Hour, nil)
	s := New(svc, ratelimit.New(perMin, burst), slog.New(slog.NewTextHandler(io.Discard, nil)), false)
	ts := httptest.NewServer(s.Handler())
	return ts, func() { ts.Close(); up.Close() }
}

func okUpstream(w http.ResponseWriter, r *http.Request) {
	w.Write([]byte(`{"result":"success","base_code":"USD","time_last_update_unix":1700000000,"rates":{"USD":1,"EUR":0.9,"IDR":16000,"JPY":150}}`))
}

func get(t *testing.T, url string) (int, map[string]any, http.Header) {
	t.Helper()
	resp, err := http.Get(url)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var m map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&m)
	return resp.StatusCode, m, resp.Header
}

func TestConvert(t *testing.T) {
	ts, done := setup(t, 0, 0, okUpstream)
	defer done()
	code, m, _ := get(t, ts.URL+"/api/v1/convert?from=usd&to=idr,eur,IDR&amount=100")
	if code != 200 {
		t.Fatalf("status %d: %v", code, m)
	}
	res := m["results"].([]any)
	if len(res) != 2 {
		t.Fatalf("expected deduplicated 2 results, got %d", len(res))
	}
	first := res[0].(map[string]any)
	if first["to"] != "IDR" || first["result"].(float64) != 1600000 {
		t.Fatalf("bad result %v", first)
	}
}

func TestValidation(t *testing.T) {
	ts, done := setup(t, 0, 0, okUpstream)
	defer done()
	cases := map[string]struct {
		url  string
		code int
		err  string
	}{
		"missing from": {"/api/v1/convert?to=EUR", 400, "invalid_parameter"},
		"missing to":   {"/api/v1/convert?from=USD", 400, "invalid_parameter"},
		"bad code":     {"/api/v1/convert?from=US&to=EUR", 400, "invalid_parameter"},
		"bad amount":   {"/api/v1/convert?from=USD&to=EUR&amount=abc", 400, "invalid_parameter"},
		"negative":     {"/api/v1/convert?from=USD&to=EUR&amount=-5", 400, "invalid_parameter"},
		"nan":          {"/api/v1/convert?from=USD&to=EUR&amount=NaN", 400, "invalid_parameter"},
		"unknown":      {"/api/v1/convert?from=USD&to=ZZZ", 400, "unknown_currency"},
		"unknown base": {"/api/v1/rates?base=ZZZ", 400, "unknown_currency"},
		"not found":    {"/nope", 404, "not_found"},
	}
	for name, c := range cases {
		code, m, _ := get(t, ts.URL+c.url)
		if code != c.code {
			t.Errorf("%s: status %d want %d", name, code, c.code)
			continue
		}
		if got := m["error"].(map[string]any)["code"]; got != c.err {
			t.Errorf("%s: error code %v want %s", name, got, c.err)
		}
	}
}

func TestRatesCurrenciesStatsHealth(t *testing.T) {
	ts, done := setup(t, 0, 0, okUpstream)
	defer done()
	_, m, _ := get(t, ts.URL+"/api/v1/rates?base=EUR")
	if r := m["rates"].(map[string]any)["EUR"].(float64); r != 1 {
		t.Fatalf("base rate should be 1, got %v", r)
	}
	_, m, _ = get(t, ts.URL+"/api/v1/currencies")
	if m["count"].(float64) != 4 {
		t.Fatalf("unexpected currencies %v", m)
	}
	_, m, _ = get(t, ts.URL+"/api/v1/stats")
	if m["cache"].(map[string]any)["misses"].(float64) != 1 {
		t.Fatalf("expected a single cache miss: %v", m)
	}
	if code, _, _ := get(t, ts.URL+"/health"); code != 200 {
		t.Fatal("health failed")
	}
}

func TestRateLimit(t *testing.T) {
	ts, done := setup(t, 60, 2, okUpstream)
	defer done()
	for i := 0; i < 2; i++ {
		if code, _, h := get(t, ts.URL+"/api/v1/currencies"); code != 200 || h.Get("X-RateLimit-Limit") != "2" {
			t.Fatalf("request %d: %d", i, code)
		}
	}
	code, m, h := get(t, ts.URL+"/api/v1/currencies")
	if code != 429 || h.Get("Retry-After") == "" {
		t.Fatalf("expected 429 with Retry-After, got %d", code)
	}
	if m["error"].(map[string]any)["code"] != "rate_limited" {
		t.Fatal("wrong error body")
	}
	if code, _, _ := get(t, ts.URL+"/health"); code != 200 {
		t.Fatal("health must not be rate limited")
	}
}

func TestUpstreamDown(t *testing.T) {
	ts, done := setup(t, 0, 0, func(w http.ResponseWriter, r *http.Request) { http.Error(w, "no", 400) })
	defer done()
	code, m, h := get(t, ts.URL+"/api/v1/convert?from=USD&to=EUR")
	if code != 503 || h.Get("Retry-After") == "" {
		t.Fatalf("expected 503, got %d %v", code, m)
	}
	if strings.Contains(m["error"].(map[string]any)["message"].(string), "400") {
		t.Fatal("internal upstream details must not leak")
	}
}

func TestMethodAndCORS(t *testing.T) {
	ts, done := setup(t, 0, 0, okUpstream)
	defer done()
	resp, _ := http.Post(ts.URL+"/api/v1/convert", "text/plain", nil)
	if resp.StatusCode != http.StatusMethodNotAllowed {
		t.Fatalf("POST should be 405, got %d", resp.StatusCode)
	}
	req, _ := http.NewRequest(http.MethodOptions, ts.URL+"/api/v1/convert", nil)
	resp, _ = http.DefaultClient.Do(req)
	if resp.StatusCode != 204 || resp.Header.Get("Access-Control-Allow-Origin") != "*" {
		t.Fatal("CORS preflight failed")
	}
}
