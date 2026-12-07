// Package rates fetches exchange rates from an upstream provider and caches them.
package rates

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"
)

// Errors returned by the service.
var (
	ErrUnknownCurrency = errors.New("unknown currency")
	ErrUnavailable     = errors.New("exchange rates are temporarily unavailable")
)

// Table is a snapshot of rates relative to USD.
type Table struct {
	Base      string             `json:"base"`
	Rates     map[string]float64 `json:"rates"`
	UpdatedAt time.Time          `json:"updated_at"`
}

// Meta describes where a table came from.
type Meta struct {
	FetchedAt time.Time
	Cached    bool
	Stale     bool
}

// Service caches a rate table and refreshes it from the upstream when it expires.
type Service struct {
	url    string
	apiKey string
	ttl    time.Duration
	client *http.Client
	now    func() time.Time

	mu        sync.Mutex // serialises refreshes so concurrent requests share one fetch
	table     *Table
	fetchedAt time.Time

	hits, misses, staleServed, upstreamErrors int64
}

// New creates a Service. urlTemplate must contain %s for the base currency.
func New(urlTemplate, apiKey string, ttl time.Duration, client *http.Client) *Service {
	if client == nil {
		client = &http.Client{Timeout: 8 * time.Second}
	}
	return &Service{url: urlTemplate, apiKey: apiKey, ttl: ttl, client: client, now: time.Now}
}

// Stats reports cache counters.
type Stats struct {
	Hits           int64 `json:"hits"`
	Misses         int64 `json:"misses"`
	StaleServed    int64 `json:"stale_served"`
	UpstreamErrors int64 `json:"upstream_errors"`
}

// Stats returns a snapshot of the counters.
func (s *Service) Stats() Stats {
	s.mu.Lock()
	defer s.mu.Unlock()
	return Stats{s.hits, s.misses, s.staleServed, s.upstreamErrors}
}

// Get returns the current table, refreshing it if the cache expired.
// If the upstream fails and an old table exists, the old table is served as stale.
func (s *Service) Get(ctx context.Context) (*Table, Meta, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.table != nil && s.now().Sub(s.fetchedAt) < s.ttl {
		s.hits++
		return s.table, Meta{FetchedAt: s.fetchedAt, Cached: true}, nil
	}
	s.misses++
	t, err := s.fetchWithRetry(ctx)
	if err != nil {
		s.upstreamErrors++
		if s.table != nil {
			s.staleServed++
			return s.table, Meta{FetchedAt: s.fetchedAt, Cached: true, Stale: true}, nil
		}
		return nil, Meta{}, fmt.Errorf("%w: %v", ErrUnavailable, err)
	}
	s.table, s.fetchedAt = t, s.now()
	return t, Meta{FetchedAt: s.fetchedAt}, nil
}

func (s *Service) fetchWithRetry(ctx context.Context) (*Table, error) {
	var lastErr error
	delay := 300 * time.Millisecond
	for attempt := 1; attempt <= 3; attempt++ {
		t, retry, err := s.fetch(ctx)
		if err == nil {
			return t, nil
		}
		lastErr = err
		if !retry || attempt == 3 {
			break
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(delay):
		}
		delay *= 2
	}
	return nil, lastErr
}

type upstreamResponse struct {
	Result   string             `json:"result"`
	Base     string             `json:"base_code"`
	Updated  int64              `json:"time_last_update_unix"`
	Rates    map[string]float64 `json:"rates"`
	ErrorTyp string             `json:"error-type"`
}

// fetch performs one upstream request. The bool tells if retrying makes sense.
func (s *Service) fetch(ctx context.Context) (*Table, bool, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, fmt.Sprintf(s.url, "USD"), nil)
	if err != nil {
		return nil, false, fmt.Errorf("bad upstream URL: %w", err)
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "currency-converter-api/1.0")
	if s.apiKey != "" {
		req.Header.Set("Authorization", "Bearer "+s.apiKey)
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, true, fmt.Errorf("upstream unreachable: %w", err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return nil, true, fmt.Errorf("reading upstream response: %w", err)
	}
	if resp.StatusCode >= 500 || resp.StatusCode == http.StatusTooManyRequests {
		return nil, true, fmt.Errorf("upstream returned HTTP %d", resp.StatusCode)
	}
	if resp.StatusCode != http.StatusOK {
		return nil, false, fmt.Errorf("upstream returned HTTP %d", resp.StatusCode)
	}
	var ur upstreamResponse
	if err := json.Unmarshal(body, &ur); err != nil {
		return nil, false, fmt.Errorf("upstream sent invalid JSON: %w", err)
	}
	if ur.Result != "" && ur.Result != "success" {
		return nil, false, fmt.Errorf("upstream error: %s", ur.ErrorTyp)
	}
	if len(ur.Rates) == 0 {
		return nil, false, errors.New("upstream returned no rates")
	}
	clean := make(map[string]float64, len(ur.Rates)+1)
	for code, v := range ur.Rates {
		if v > 0 && !math.IsInf(v, 0) && !math.IsNaN(v) {
			clean[strings.ToUpper(code)] = v
		}
	}
	if _, ok := clean["USD"]; !ok {
		clean["USD"] = 1
	}
	updated := s.now()
	if ur.Updated > 0 {
		updated = time.Unix(ur.Updated, 0).UTC()
	}
	return &Table{Base: "USD", Rates: clean, UpdatedAt: updated}, false, nil
}

// Currencies returns the sorted currency codes in the table.
func (t *Table) Currencies() []string {
	out := make([]string, 0, len(t.Rates))
	for c := range t.Rates {
		out = append(out, c)
	}
	sort.Strings(out)
	return out
}

// Rate returns how many units of `to` one unit of `from` buys.
func (t *Table) Rate(from, to string) (float64, error) {
	f, ok := t.Rates[from]
	if !ok {
		return 0, fmt.Errorf("%w: %s", ErrUnknownCurrency, from)
	}
	tt, ok := t.Rates[to]
	if !ok {
		return 0, fmt.Errorf("%w: %s", ErrUnknownCurrency, to)
	}
	return tt / f, nil
}

// Round rounds v to the given number of decimals.
func Round(v float64, decimals int) float64 {
	p := math.Pow(10, float64(decimals))
	return math.Round(v*p) / p
}
