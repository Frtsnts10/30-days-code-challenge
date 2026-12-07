package rates

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

const okBody = `{"result":"success","base_code":"USD","time_last_update_unix":1700000000,"rates":{"USD":1,"EUR":0.9,"IDR":16000,"BAD":0}}`

func newSvc(url string, ttl time.Duration) *Service {
	return New(url+"/%s", "", ttl, &http.Client{Timeout: 2 * time.Second})
}

func TestFetchAndCache(t *testing.T) {
	var calls int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&calls, 1)
		w.Write([]byte(okBody))
	}))
	defer srv.Close()
	s := newSvc(srv.URL, time.Hour)
	for i := 0; i < 3; i++ {
		tb, _, err := s.Get(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		if _, bad := tb.Rates["BAD"]; bad {
			t.Fatal("invalid rate must be dropped")
		}
	}
	if calls != 1 {
		t.Fatalf("expected 1 upstream call, got %d", calls)
	}
	st := s.Stats()
	if st.Hits != 2 || st.Misses != 1 {
		t.Fatalf("unexpected stats %+v", st)
	}
}

func TestCrossRate(t *testing.T) {
	tb := &Table{Rates: map[string]float64{"USD": 1, "EUR": 0.9, "IDR": 16000}}
	r, err := tb.Rate("EUR", "IDR")
	if err != nil || Round(r, 2) != 17777.78 {
		t.Fatalf("got %v %v", r, err)
	}
	if _, err := tb.Rate("XXX", "USD"); !errors.Is(err, ErrUnknownCurrency) {
		t.Fatalf("expected unknown currency, got %v", err)
	}
}

func TestStaleOnError(t *testing.T) {
	fail := int32(0)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if atomic.LoadInt32(&fail) == 1 {
			http.Error(w, "boom", 400) // non-retryable, keeps the test fast
			return
		}
		w.Write([]byte(okBody))
	}))
	defer srv.Close()
	s := newSvc(srv.URL, time.Second)
	base := time.Now()
	s.now = func() time.Time { return base }
	if _, _, err := s.Get(context.Background()); err != nil {
		t.Fatal(err)
	}
	atomic.StoreInt32(&fail, 1)
	s.now = func() time.Time { return base.Add(2 * time.Second) }
	tb, meta, err := s.Get(context.Background())
	if err != nil || tb == nil || !meta.Stale {
		t.Fatalf("expected stale data, got err=%v meta=%+v", err, meta)
	}
}

func TestUnavailableWithoutCache(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"result":"error","error-type":"invalid-key"}`))
	}))
	defer srv.Close()
	_, _, err := newSvc(srv.URL, time.Hour).Get(context.Background())
	if !errors.Is(err, ErrUnavailable) {
		t.Fatalf("expected ErrUnavailable, got %v", err)
	}
}

func TestRetryOn500(t *testing.T) {
	var calls int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if atomic.AddInt32(&calls, 1) < 2 {
			http.Error(w, "oops", 503)
			return
		}
		w.Write([]byte(okBody))
	}))
	defer srv.Close()
	if _, _, err := newSvc(srv.URL, time.Hour).Get(context.Background()); err != nil {
		t.Fatal(err)
	}
	if calls != 2 {
		t.Fatalf("expected 2 calls, got %d", calls)
	}
}
