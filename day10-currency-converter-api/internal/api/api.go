// Package api contains the HTTP handlers and middleware of the currency API.
package api

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/Frtsnts10/30-days-code-challenge/day10-currency-converter-api/internal/ratelimit"
	"github.com/Frtsnts10/30-days-code-challenge/day10-currency-converter-api/internal/rates"
)

const (
	maxTargets = 20
	maxAmount  = 1e15
)

var codeRe = regexp.MustCompile(`^[A-Z]{3}$`)

// Server wires the handlers to a rate service and limiter.
type Server struct {
	rates      *rates.Service
	limiter    *ratelimit.Limiter
	log        *slog.Logger
	trustProxy bool
	started    time.Time
}

// New creates the Server.
func New(svc *rates.Service, lim *ratelimit.Limiter, log *slog.Logger, trustProxy bool) *Server {
	return &Server{rates: svc, limiter: lim, log: log, trustProxy: trustProxy, started: time.Now()}
}

// Handler returns the fully wrapped http.Handler.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", s.index)
	mux.HandleFunc("GET /health", s.health)
	mux.HandleFunc("GET /api/v1/currencies", s.currencies)
	mux.HandleFunc("GET /api/v1/rates", s.ratesHandler)
	mux.HandleFunc("GET /api/v1/convert", s.convert)
	mux.HandleFunc("GET /api/v1/stats", s.stats)
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/", "/health", "/api/v1/currencies", "/api/v1/rates", "/api/v1/convert", "/api/v1/stats":
			w.Header().Set("Allow", "GET, OPTIONS")
			writeError(w, http.StatusMethodNotAllowed, "method_not_allowed", "Only GET requests are supported.")
			return
		}
		writeError(w, http.StatusNotFound, "not_found", "No such endpoint. See GET / for the list of endpoints.")
	})
	return s.recoverer(s.logger(s.cors(s.limit(mux))))
}

// ---------- responses ----------

type errorBody struct {
	Error struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	_ = enc.Encode(v)
}

func writeError(w http.ResponseWriter, status int, code, msg string) {
	var b errorBody
	b.Error.Code, b.Error.Message = code, msg
	writeJSON(w, status, b)
}

func (s *Server) ratesError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, rates.ErrUnknownCurrency):
		writeError(w, http.StatusBadRequest, "unknown_currency", err.Error())
	case errors.Is(err, rates.ErrUnavailable):
		s.log.Error("rates unavailable", "err", err)
		w.Header().Set("Retry-After", "30")
		writeError(w, http.StatusServiceUnavailable, "rates_unavailable",
			"Exchange rates are temporarily unavailable. Please retry in a moment.")
	default:
		s.log.Error("unexpected error", "err", err)
		writeError(w, http.StatusInternalServerError, "internal_error", "Something went wrong.")
	}
}

// ---------- handlers ----------

func (s *Server) index(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"name":    "Currency Converter API",
		"version": "1.0.0",
		"endpoints": map[string]string{
			"GET /health":                "liveness check",
			"GET /api/v1/currencies":     "list supported currency codes",
			"GET /api/v1/rates?base=USD": "all rates for a base currency",
			"GET /api/v1/convert?from=USD&to=IDR,EUR&amount=100": "convert an amount into one or more currencies",
			"GET /api/v1/stats": "cache and uptime statistics",
		},
	})
}

func (s *Server) health(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"status": "ok", "uptime_seconds": int(time.Since(s.started).Seconds())})
}

func (s *Server) currencies(w http.ResponseWriter, r *http.Request) {
	t, meta, err := s.rates.Get(r.Context())
	if err != nil {
		s.ratesError(w, err)
		return
	}
	list := t.Currencies()
	writeJSON(w, http.StatusOK, map[string]any{
		"count": len(list), "currencies": list,
		"rates_updated_at": t.UpdatedAt, "cached": meta.Cached, "stale": meta.Stale,
	})
}

func parseCode(v, field string, def string) (string, error) {
	v = strings.ToUpper(strings.TrimSpace(v))
	if v == "" {
		if def != "" {
			return def, nil
		}
		return "", fmt.Errorf("missing required parameter %q", field)
	}
	if !codeRe.MatchString(v) {
		return "", fmt.Errorf("%q must be a 3-letter currency code like USD, got %q", field, v)
	}
	return v, nil
}

func (s *Server) ratesHandler(w http.ResponseWriter, r *http.Request) {
	base, err := parseCode(r.URL.Query().Get("base"), "base", "USD")
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_parameter", err.Error())
		return
	}
	t, meta, err := s.rates.Get(r.Context())
	if err != nil {
		s.ratesError(w, err)
		return
	}
	out := make(map[string]float64, len(t.Rates))
	for code := range t.Rates {
		v, err := t.Rate(base, code)
		if err != nil {
			s.ratesError(w, err)
			return
		}
		out[code] = rates.Round(v, 6)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"base": base, "rates": out,
		"rates_updated_at": t.UpdatedAt, "cached": meta.Cached, "stale": meta.Stale,
	})
}

type conversion struct {
	To     string  `json:"to"`
	Rate   float64 `json:"rate"`
	Result float64 `json:"result"`
}

func (s *Server) convert(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	from, err := parseCode(q.Get("from"), "from", "")
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_parameter", err.Error())
		return
	}
	var targets []string
	seen := map[string]bool{}
	for _, raw := range strings.Split(q.Get("to"), ",") {
		if strings.TrimSpace(raw) == "" {
			continue
		}
		c, err := parseCode(raw, "to", "")
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_parameter", err.Error())
			return
		}
		if !seen[c] {
			seen[c] = true
			targets = append(targets, c)
		}
	}
	if len(targets) == 0 {
		writeError(w, http.StatusBadRequest, "invalid_parameter", `missing required parameter "to" (e.g. to=IDR or to=EUR,JPY)`)
		return
	}
	if len(targets) > maxTargets {
		writeError(w, http.StatusBadRequest, "invalid_parameter", fmt.Sprintf("at most %d target currencies per request", maxTargets))
		return
	}
	amount := 1.0
	if a := strings.TrimSpace(q.Get("amount")); a != "" {
		amount, err = strconv.ParseFloat(a, 64)
		if err != nil || math.IsNaN(amount) || math.IsInf(amount, 0) {
			writeError(w, http.StatusBadRequest, "invalid_parameter", fmt.Sprintf("\"amount\" must be a number, got %q", a))
			return
		}
		if amount < 0 || amount > maxAmount {
			writeError(w, http.StatusBadRequest, "invalid_parameter", "\"amount\" must be between 0 and 1e15")
			return
		}
	}
	t, meta, err := s.rates.Get(r.Context())
	if err != nil {
		s.ratesError(w, err)
		return
	}
	results := make([]conversion, 0, len(targets))
	for _, to := range targets {
		rate, err := t.Rate(from, to)
		if err != nil {
			s.ratesError(w, err)
			return
		}
		results = append(results, conversion{To: to, Rate: rates.Round(rate, 6), Result: rates.Round(amount*rate, 4)})
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"from": from, "amount": amount, "results": results,
		"rates_updated_at": t.UpdatedAt, "cached": meta.Cached, "stale": meta.Stale,
	})
}

func (s *Server) stats(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"uptime_seconds": int(time.Since(s.started).Seconds()),
		"cache":          s.rates.Stats(),
		"rate_limiter":   map[string]int{"tracked_clients": s.limiter.Size()},
	})
}

// ---------- middleware ----------

func (s *Server) clientIP(r *http.Request) string {
	if s.trustProxy {
		if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
			return strings.TrimSpace(strings.Split(xff, ",")[0])
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func (s *Server) limit(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/health" || r.Method == http.MethodOptions {
			next.ServeHTTP(w, r)
			return
		}
		res := s.limiter.Allow(s.clientIP(r))
		if res.Limit > 0 {
			h := w.Header()
			h.Set("X-RateLimit-Limit", strconv.Itoa(res.Limit))
			h.Set("X-RateLimit-Remaining", strconv.Itoa(res.Remaining))
			h.Set("X-RateLimit-Reset", strconv.Itoa(int(math.Ceil(res.ResetAfter.Seconds()))))
		}
		if !res.Allowed {
			secs := int(math.Ceil(res.RetryAfter.Seconds()))
			if secs < 1 {
				secs = 1
			}
			w.Header().Set("Retry-After", strconv.Itoa(secs))
			writeError(w, http.StatusTooManyRequests, "rate_limited",
				fmt.Sprintf("Too many requests. Try again in %d second(s).", secs))
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Access-Control-Allow-Origin", "*")
		h.Set("Access-Control-Allow-Methods", "GET, OPTIONS")
		h.Set("Access-Control-Expose-Headers", "X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After, X-Request-ID")
		h.Set("X-Content-Type-Options", "nosniff")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

type statusWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusWriter) WriteHeader(c int) { w.status = c; w.ResponseWriter.WriteHeader(c) }

func (s *Server) logger(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		b := make([]byte, 6)
		_, _ = rand.Read(b)
		id := hex.EncodeToString(b)
		w.Header().Set("X-Request-ID", id)
		sw := &statusWriter{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(sw, r)
		s.log.Info("request", "id", id, "method", r.Method, "path", r.URL.Path, "query", r.URL.RawQuery,
			"status", sw.status, "ms", time.Since(start).Milliseconds(), "ip", s.clientIP(r))
	})
}

func (s *Server) recoverer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				s.log.Error("panic", "err", rec)
				writeError(w, http.StatusInternalServerError, "internal_error", "Something went wrong.")
			}
		}()
		next.ServeHTTP(w, r)
	})
}
