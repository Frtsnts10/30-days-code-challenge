// Package config loads the server settings from environment variables and flags.
package config

import (
	"flag"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"
	"time"
)

// Config holds every runtime setting of the API.
type Config struct {
	Port        int
	UpstreamURL string
	APIKey      string
	CacheTTL    time.Duration
	RatePerMin  float64
	RateBurst   int
	TrustProxy  bool
}

func envOr(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

// Load builds a Config from the environment, then lets flags override it.
func Load(args []string, out io.Writer) (Config, error) {
	ttl, err := time.ParseDuration(envOr("CACHE_TTL", "1h"))
	if err != nil {
		return Config{}, fmt.Errorf("invalid CACHE_TTL (use e.g. 30m or 1h): %w", err)
	}
	port, err := strconv.Atoi(envOr("PORT", "8080"))
	if err != nil {
		return Config{}, fmt.Errorf("invalid PORT: %w", err)
	}
	rate, err := strconv.ParseFloat(envOr("RATE_LIMIT", "60"), 64)
	if err != nil {
		return Config{}, fmt.Errorf("invalid RATE_LIMIT: %w", err)
	}
	burst, err := strconv.Atoi(envOr("RATE_BURST", "20"))
	if err != nil {
		return Config{}, fmt.Errorf("invalid RATE_BURST: %w", err)
	}
	trust := strings.EqualFold(envOr("TRUST_PROXY", "false"), "true")

	c := Config{
		Port:        port,
		UpstreamURL: envOr("UPSTREAM_URL", "https://open.er-api.com/v6/latest/%s"),
		APIKey:      envOr("UPSTREAM_API_KEY", ""),
		CacheTTL:    ttl,
		RatePerMin:  rate,
		RateBurst:   burst,
		TrustProxy:  trust,
	}

	fs := flag.NewFlagSet("currency-api", flag.ContinueOnError)
	fs.SetOutput(out)
	fs.IntVar(&c.Port, "port", c.Port, "port to listen on")
	fs.StringVar(&c.UpstreamURL, "upstream", c.UpstreamURL, "upstream URL template (%s = base currency)")
	fs.DurationVar(&c.CacheTTL, "cache-ttl", c.CacheTTL, "how long fetched rates stay fresh")
	fs.Float64Var(&c.RatePerMin, "rate-limit", c.RatePerMin, "requests per minute per client IP (0 disables)")
	fs.IntVar(&c.RateBurst, "rate-burst", c.RateBurst, "burst size per client IP")
	fs.BoolVar(&c.TrustProxy, "trust-proxy", c.TrustProxy, "trust X-Forwarded-For (only behind a reverse proxy)")
	if err := fs.Parse(args); err != nil {
		return Config{}, err
	}
	return c, c.Validate()
}

// Validate checks that all values make sense.
func (c Config) Validate() error {
	switch {
	case c.Port < 1 || c.Port > 65535:
		return fmt.Errorf("port must be between 1 and 65535, got %d", c.Port)
	case !strings.Contains(c.UpstreamURL, "%s"):
		return fmt.Errorf("upstream URL must contain %%s for the base currency")
	case c.CacheTTL < time.Second:
		return fmt.Errorf("cache TTL must be at least 1s")
	case c.RatePerMin < 0:
		return fmt.Errorf("rate limit cannot be negative")
	case c.RatePerMin > 0 && c.RateBurst < 1:
		return fmt.Errorf("rate burst must be at least 1")
	}
	return nil
}
