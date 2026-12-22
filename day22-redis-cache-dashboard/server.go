package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/redis/go-redis/v9"
)

const (
	maxItems  = 1000 // elements returned for collection types
	maxScan   = 200  // SCAN round trips per page request
	maxBody   = 8 << 20
	reqTimout = 10 * time.Second
)

type Server struct {
	addr, user, pass string
	mu               sync.Mutex
	clients          map[int]*redis.Client
}

func NewServer(addr, user, pass string) *Server {
	return &Server{addr: addr, user: user, pass: pass, clients: map[int]*redis.Client{}}
}

func (s *Server) client(db int) *redis.Client {
	s.mu.Lock()
	defer s.mu.Unlock()
	c, ok := s.clients[db]
	if !ok {
		c = redis.NewClient(&redis.Options{Addr: s.addr, Username: s.user, Password: s.pass, DB: db})
		s.clients[db] = c
	}
	return c
}

type httpErr struct {
	code int
	msg  string
}

func (e httpErr) Error() string { return e.msg }

func bad(f string, a ...any) error { return httpErr{400, fmt.Sprintf(f, a...)} }

// handle adapts a handler returning (value, error) into JSON responses with friendly errors.
func handle(f func(r *http.Request) (any, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		v, err := f(r)
		w.Header().Set("Content-Type", "application/json")
		if err != nil {
			code, msg := 500, err.Error()
			var he httpErr
			switch {
			case errors.As(err, &he):
				code, msg = he.code, he.msg
			case errors.Is(err, context.DeadlineExceeded) || strings.Contains(msg, "connection refused") || strings.Contains(msg, "i/o timeout") || strings.Contains(msg, "no such host"):
				code, msg = 502, "Cannot reach Redis server: "+msg
			case strings.Contains(msg, "NOAUTH") || strings.Contains(msg, "WRONGPASS"):
				code, msg = 502, "Redis authentication failed: "+msg
			case strings.Contains(msg, "DB index is out of range"):
				code, msg = 400, "Database index is out of range for this server"
			}
			w.WriteHeader(code)
			json.NewEncoder(w).Encode(map[string]string{"error": msg})
			return
		}
		json.NewEncoder(w).Encode(v)
	}
}

func (s *Server) routes(m *http.ServeMux) {
	m.HandleFunc("GET /api/info", handle(s.info))
	m.HandleFunc("GET /api/keys", handle(s.keys))
	m.HandleFunc("GET /api/key", handle(s.getKey))
	m.HandleFunc("PUT /api/key", handle(s.putKey))
	m.HandleFunc("DELETE /api/key", handle(s.delKey))
	m.HandleFunc("PUT /api/ttl", handle(s.setTTL))
	m.HandleFunc("POST /api/flush", handle(s.flush))
}

func dbOf(r *http.Request, _ *int) (int, error) {
	v := r.URL.Query().Get("db")
	if v == "" {
		return 0, nil
	}
	n, err := strconv.Atoi(v)
	if err != nil || n < 0 || n > 255 {
		return 0, bad("db must be a number between 0 and 255")
	}
	return n, nil
}

func readJSON(r *http.Request, v any) error {
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, maxBody))
	if err := dec.Decode(v); err != nil {
		return bad("invalid JSON body: %v", err)
	}
	return nil
}

func ctxOf(r *http.Request) (context.Context, context.CancelFunc) {
	return context.WithTimeout(r.Context(), reqTimout)
}

func (s *Server) info(r *http.Request) (any, error) {
	ctx, cancel := ctxOf(r)
	defer cancel()
	db, err := dbOf(r, nil)
	if err != nil {
		return nil, err
	}
	c := s.client(db)
	raw, err := c.Info(ctx).Result()
	if err != nil {
		return nil, err
	}
	kv := map[string]string{}
	for _, l := range strings.Split(raw, "\n") {
		l = strings.TrimSpace(l)
		if l == "" || strings.HasPrefix(l, "#") {
			continue
		}
		if k, v, ok := strings.Cut(l, ":"); ok {
			kv[k] = v
		}
	}
	dbs := 16
	if res, err := c.ConfigGet(ctx, "databases").Result(); err == nil && res["databases"] != "" {
		if n, err := strconv.Atoi(res["databases"]); err == nil {
			dbs = n
		}
	}
	keyspace := map[string]string{}
	for k, v := range kv {
		if strings.HasPrefix(k, "db") {
			keyspace[k] = v
		}
	}
	size, _ := c.DBSize(ctx).Result()
	return map[string]any{
		"version": kv["redis_version"], "mode": kv["redis_mode"], "os": kv["os"],
		"uptimeSeconds": kv["uptime_in_seconds"], "clients": kv["connected_clients"],
		"memory": kv["used_memory_human"], "peakMemory": kv["used_memory_peak_human"],
		"commands": kv["total_commands_processed"], "hits": kv["keyspace_hits"], "misses": kv["keyspace_misses"],
		"databases": dbs, "keyspace": keyspace, "dbSize": size, "db": db,
	}, nil
}

type keyRow struct {
	Key  string `json:"key"`
	Type string `json:"type"`
	TTL  int64  `json:"ttl"` // seconds; -1 = no expiry
}

// keys returns one page of SCAN results; cursor "0" in the response means the scan is complete.
func (s *Server) keys(r *http.Request) (any, error) {
	ctx, cancel := ctxOf(r)
	defer cancel()
	db, err := dbOf(r, nil)
	if err != nil {
		return nil, err
	}
	q := r.URL.Query()
	pattern := q.Get("pattern")
	if pattern == "" {
		pattern = "*"
	}
	limit := 50
	if v := q.Get("count"); v != "" {
		if limit, err = strconv.Atoi(v); err != nil || limit < 1 || limit > 500 {
			return nil, bad("count must be between 1 and 500")
		}
	}
	cur := uint64(0)
	if v := q.Get("cursor"); v != "" {
		if cur, err = strconv.ParseUint(v, 10, 64); err != nil {
			return nil, bad("invalid cursor")
		}
	}
	c := s.client(db)
	var found []string
	for i := 0; i < maxScan && len(found) < limit; i++ {
		var ks []string
		ks, cur, err = c.Scan(ctx, cur, pattern, int64(limit)).Result()
		if err != nil {
			return nil, err
		}
		found = append(found, ks...)
		if cur == 0 {
			break
		}
	}
	// SCAN may return duplicates.
	seen := map[string]bool{}
	rows := []keyRow{}
	for _, k := range found {
		if !seen[k] {
			seen[k] = true
			rows = append(rows, keyRow{Key: k})
		}
	}
	pipe := c.Pipeline()
	types := make([]*redis.StatusCmd, len(rows))
	ttls := make([]*redis.DurationCmd, len(rows))
	for i, rw := range rows {
		types[i], ttls[i] = pipe.Type(ctx, rw.Key), pipe.PTTL(ctx, rw.Key)
	}
	if _, err := pipe.Exec(ctx); err != nil && !errors.Is(err, redis.Nil) {
		return nil, err
	}
	for i := range rows {
		rows[i].Type = types[i].Val()
		rows[i].TTL = ttlSecs(ttls[i].Val())
	}
	total, _ := c.DBSize(ctx).Result()
	return map[string]any{"keys": rows, "cursor": strconv.FormatUint(cur, 10), "dbSize": total}, nil
}

// ttlSecs maps go-redis durations (-1ns = no expiry, -2ns = missing) to seconds.
func ttlSecs(d time.Duration) int64 {
	if d < 0 {
		if d == -2 {
			return -2
		}
		return -1
	}
	return int64((d + 500*time.Millisecond) / time.Second)
}

type zItem struct {
	Member string  `json:"member"`
	Score  float64 `json:"score"`
}

func (s *Server) getKey(r *http.Request) (any, error) {
	ctx, cancel := ctxOf(r)
	defer cancel()
	db, err := dbOf(r, nil)
	if err != nil {
		return nil, err
	}
	key := r.URL.Query().Get("key")
	if key == "" {
		return nil, bad("key is required")
	}
	c := s.client(db)
	typ, err := c.Type(ctx, key).Result()
	if err != nil {
		return nil, err
	}
	if typ == "none" {
		return nil, httpErr{404, "Key not found (it may have expired or been deleted)"}
	}
	ttl, _ := c.PTTL(ctx, key).Result()
	out := map[string]any{"key": key, "type": typ, "ttl": ttlSecs(ttl), "truncated": false}
	if enc, err := c.ObjectEncoding(ctx, key).Result(); err == nil {
		out["encoding"] = enc
	}
	if m, err := c.MemoryUsage(ctx, key).Result(); err == nil {
		out["bytes"] = m
	}
	var size int64
	var val any
	switch typ {
	case "string":
		v, err := c.Get(ctx, key).Result()
		if err != nil {
			return nil, err
		}
		size, val = int64(len(v)), v
	case "hash":
		size, _ = c.HLen(ctx, key).Result()
		h := map[string]string{}
		var cur uint64
		for len(h) < maxItems {
			var kv []string
			if kv, cur, err = c.HScan(ctx, key, cur, "*", 200).Result(); err != nil {
				return nil, err
			}
			for i := 0; i+1 < len(kv); i += 2 {
				h[kv[i]] = kv[i+1]
			}
			if cur == 0 {
				break
			}
		}
		val = h
	case "list":
		size, _ = c.LLen(ctx, key).Result()
		if val, err = c.LRange(ctx, key, 0, maxItems-1).Result(); err != nil {
			return nil, err
		}
	case "set":
		size, _ = c.SCard(ctx, key).Result()
		var members []string
		var cur uint64
		for len(members) < maxItems {
			var ms []string
			if ms, cur, err = c.SScan(ctx, key, cur, "*", 200).Result(); err != nil {
				return nil, err
			}
			members = append(members, ms...)
			if cur == 0 {
				break
			}
		}
		val = members
	case "zset":
		size, _ = c.ZCard(ctx, key).Result()
		zs, err := c.ZRangeWithScores(ctx, key, 0, maxItems-1).Result()
		if err != nil {
			return nil, err
		}
		items := make([]zItem, len(zs))
		for i, z := range zs {
			items[i] = zItem{fmt.Sprint(z.Member), z.Score}
		}
		val = items
	default:
		return nil, bad("Unsupported key type %q (streams and modules are not editable here)", typ)
	}
	out["size"], out["value"] = size, val
	out["truncated"] = typ != "string" && size > maxItems
	return out, nil
}

type putReq struct {
	DB     *int            `json:"db"`
	Key    string          `json:"key"`
	Type   string          `json:"type"`
	TTL    int64           `json:"ttl"`
	Value  json.RawMessage `json:"value"`
	Create bool            `json:"create"`
}

// putKey replaces the whole value of a key atomically (MULTI/EXEC).
func (s *Server) putKey(r *http.Request) (any, error) {
	ctx, cancel := ctxOf(r)
	defer cancel()
	var req putReq
	if err := readJSON(r, &req); err != nil {
		return nil, err
	}
	db := 0
	if req.DB != nil {
		db = *req.DB
	}
	if db < 0 || db > 255 {
		return nil, bad("db must be between 0 and 255")
	}
	if req.Key == "" {
		return nil, bad("key name is required")
	}
	c := s.client(db)
	if req.Create {
		if n, err := c.Exists(ctx, req.Key).Result(); err != nil {
			return nil, err
		} else if n > 0 {
			return nil, httpErr{409, "A key with this name already exists"}
		}
	}
	pipe := c.TxPipeline()
	pipe.Del(ctx, req.Key)
	switch req.Type {
	case "string":
		var v string
		if err := json.Unmarshal(req.Value, &v); err != nil {
			return nil, bad("string value must be a JSON string")
		}
		pipe.Set(ctx, req.Key, v, 0)
	case "hash":
		var h map[string]string
		if err := json.Unmarshal(req.Value, &h); err != nil || len(h) == 0 {
			return nil, bad("hash needs at least one field (object of string values)")
		}
		args := make([]any, 0, len(h)*2)
		for k, v := range h {
			args = append(args, k, v)
		}
		pipe.HSet(ctx, req.Key, args...)
	case "list", "set":
		var l []string
		if err := json.Unmarshal(req.Value, &l); err != nil || len(l) == 0 {
			return nil, bad("%s needs at least one element", req.Type)
		}
		args := make([]any, len(l))
		for i, v := range l {
			args[i] = v
		}
		if req.Type == "list" {
			pipe.RPush(ctx, req.Key, args...)
		} else {
			pipe.SAdd(ctx, req.Key, args...)
		}
	case "zset":
		var z []zItem
		if err := json.Unmarshal(req.Value, &z); err != nil || len(z) == 0 {
			return nil, bad("zset needs at least one {member, score} entry")
		}
		zz := make([]redis.Z, len(z))
		for i, it := range z {
			zz[i] = redis.Z{Member: it.Member, Score: it.Score}
		}
		pipe.ZAdd(ctx, req.Key, zz...)
	default:
		return nil, bad("type must be one of string, hash, list, set, zset")
	}
	if req.TTL > 0 {
		pipe.Expire(ctx, req.Key, time.Duration(req.TTL)*time.Second)
	}
	if _, err := pipe.Exec(ctx); err != nil {
		return nil, err
	}
	return map[string]any{"ok": true}, nil
}

func (s *Server) delKey(r *http.Request) (any, error) {
	ctx, cancel := ctxOf(r)
	defer cancel()
	db, err := dbOf(r, nil)
	if err != nil {
		return nil, err
	}
	key := r.URL.Query().Get("key")
	if key == "" {
		return nil, bad("key is required")
	}
	n, err := s.client(db).Del(ctx, key).Result()
	if err != nil {
		return nil, err
	}
	if n == 0 {
		return nil, httpErr{404, "Key not found"}
	}
	return map[string]any{"ok": true}, nil
}

func (s *Server) setTTL(r *http.Request) (any, error) {
	ctx, cancel := ctxOf(r)
	defer cancel()
	var req struct {
		DB  *int   `json:"db"`
		Key string `json:"key"`
		TTL int64  `json:"ttl"` // <= 0 removes the expiry
	}
	if err := readJSON(r, &req); err != nil {
		return nil, err
	}
	db := 0
	if req.DB != nil {
		db = *req.DB
	}
	if req.Key == "" {
		return nil, bad("key is required")
	}
	c := s.client(db)
	var ok bool
	var err error
	if req.TTL > 0 {
		ok, err = c.Expire(ctx, req.Key, time.Duration(req.TTL)*time.Second).Result()
	} else {
		ok, err = c.Persist(ctx, req.Key).Result()
		if err == nil && !ok {
			if n, _ := c.Exists(ctx, req.Key).Result(); n > 0 {
				ok = true // already persistent
			}
		}
	}
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, httpErr{404, "Key not found"}
	}
	return map[string]any{"ok": true}, nil
}

func (s *Server) flush(r *http.Request) (any, error) {
	ctx, cancel := ctxOf(r)
	defer cancel()
	var req struct {
		DB      *int   `json:"db"`
		Confirm string `json:"confirm"`
	}
	if err := readJSON(r, &req); err != nil {
		return nil, err
	}
	if req.Confirm != "FLUSH" {
		return nil, bad(`confirmation required: send {"confirm":"FLUSH"}`)
	}
	db := 0
	if req.DB != nil {
		db = *req.DB
	}
	if err := s.client(db).FlushDB(ctx).Err(); err != nil {
		return nil, err
	}
	return map[string]any{"ok": true}, nil
}
