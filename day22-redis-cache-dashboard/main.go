// Redis Cache Dashboard: a small phpMyAdmin-style web UI for Redis.
package main

import (
	"crypto/subtle"
	"embed"
	"io/fs"
	"log"
	"net/http"
	"os"
	"time"
)

//go:embed web
var webFS embed.FS

func env(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

// basicAuth protects everything when DASH_USER and DASH_PASSWORD are both set.
func basicAuth(user, pass string, next http.Handler) http.Handler {
	if user == "" || pass == "" {
		return next
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		u, p, ok := r.BasicAuth()
		if !ok || subtle.ConstantTimeCompare([]byte(u), []byte(user)) != 1 ||
			subtle.ConstantTimeCompare([]byte(p), []byte(pass)) != 1 {
			w.Header().Set("WWW-Authenticate", `Basic realm="Redis Dashboard"`)
			http.Error(w, "Authentication required", http.StatusUnauthorized)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func newHandler(s *Server, user, pass string) http.Handler {
	mux := http.NewServeMux()
	s.routes(mux)
	sub, _ := fs.Sub(webFS, "web")
	mux.Handle("/", http.FileServer(http.FS(sub)))
	return basicAuth(user, pass, mux)
}

func main() {
	s := NewServer(env("REDIS_ADDR", "localhost:6379"), env("REDIS_USERNAME", ""), env("REDIS_PASSWORD", ""))
	addr := env("LISTEN_ADDR", ":8080")
	user, pass := os.Getenv("DASH_USER"), os.Getenv("DASH_PASSWORD")
	if user == "" || pass == "" {
		log.Println("warning: DASH_USER/DASH_PASSWORD not set, dashboard is unauthenticated")
	}
	srv := &http.Server{Addr: addr, Handler: newHandler(s, user, pass), ReadHeaderTimeout: 5 * time.Second}
	log.Printf("Redis dashboard on %s -> redis %s", addr, env("REDIS_ADDR", "localhost:6379"))
	log.Fatal(srv.ListenAndServe())
}
