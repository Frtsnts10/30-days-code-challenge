package tunnel

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"strconv"
	"sync"
	"time"

	"github.com/Frtsnts10/30-days-code-challenge/day27-ngrok-clone-lite/internal/ui"
)

type ServerConfig struct {
	ControlAddr string // where clients connect, e.g. ":7000"
	PublicHost  string // interface for public listeners, e.g. "0.0.0.0"
	Token       string
	MinPort     int
	MaxPort     int
}

func (c ServerConfig) Validate() error {
	if len(c.Token) < 8 {
		return errors.New("token must be at least 8 characters")
	}
	if c.MinPort < 1 || c.MaxPort > 65535 || c.MinPort > c.MaxPort {
		return fmt.Errorf("invalid port range %d-%d", c.MinPort, c.MaxPort)
	}
	return nil
}

type Server struct {
	cfg     ServerConfig
	ln      net.Listener
	mu      sync.Mutex
	used    map[int]bool
	pending map[string]chan net.Conn
}

// NewServer starts listening on the control address.
func NewServer(cfg ServerConfig) (*Server, error) {
	if err := cfg.Validate(); err != nil {
		return nil, err
	}
	ln, err := net.Listen("tcp", cfg.ControlAddr)
	if err != nil {
		return nil, fmt.Errorf("cannot listen on %s: %w", cfg.ControlAddr, err)
	}
	return &Server{cfg: cfg, ln: ln, used: map[int]bool{}, pending: map[string]chan net.Conn{}}, nil
}

func (s *Server) Addr() net.Addr { return s.ln.Addr() }

// Serve accepts clients until ctx is cancelled.
func (s *Server) Serve(ctx context.Context) error {
	go func() { <-ctx.Done(); s.ln.Close() }()
	for {
		c, err := s.ln.Accept()
		if err != nil {
			if ctx.Err() != nil {
				return nil
			}
			return err
		}
		keepAlive(c)
		go s.handle(ctx, c)
	}
}

func (s *Server) handle(ctx context.Context, c net.Conn) {
	m, err := readMsg(c, 10*time.Second)
	if err != nil {
		c.Close()
		return
	}
	if !tokenOK(m.Token, s.cfg.Token) {
		ui.Warn("rejected %s: bad token", c.RemoteAddr())
		reject(c, "invalid token")
		return
	}
	switch m.Type {
	case "control":
		s.control(ctx, c, m.Port)
	case "data":
		s.mu.Lock()
		ch := s.pending[m.ID]
		s.mu.Unlock()
		if ch == nil {
			c.Close()
			return
		}
		select {
		case ch <- c:
		default:
			c.Close()
		}
	default:
		reject(c, "unknown message type")
	}
}

func reject(c net.Conn, why string) {
	f := false
	writeMsg(c, Msg{OK: &f, Error: why})
	c.Close()
}

func (s *Server) reserve(want int) (net.Listener, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	try := func(p int) (net.Listener, error) {
		if s.used[p] {
			return nil, fmt.Errorf("port %d is already in use by another tunnel", p)
		}
		ln, err := net.Listen("tcp", net.JoinHostPort(s.cfg.PublicHost, strconv.Itoa(p)))
		if err != nil {
			return nil, fmt.Errorf("port %d unavailable: %v", p, err)
		}
		s.used[p] = true
		return ln, nil
	}
	if want != 0 {
		if want < s.cfg.MinPort || want > s.cfg.MaxPort {
			return nil, fmt.Errorf("port %d outside allowed range %d-%d", want, s.cfg.MinPort, s.cfg.MaxPort)
		}
		return try(want)
	}
	for p := s.cfg.MinPort; p <= s.cfg.MaxPort; p++ {
		if ln, err := try(p); err == nil {
			return ln, nil
		}
	}
	return nil, errors.New("no free public port in the allowed range")
}

func (s *Server) release(p int) { s.mu.Lock(); delete(s.used, p); s.mu.Unlock() }

func (s *Server) control(ctx context.Context, c net.Conn, want int) {
	defer c.Close()
	pl, err := s.reserve(want)
	if err != nil {
		reject(c, err.Error())
		return
	}
	port := pl.Addr().(*net.TCPAddr).Port
	defer s.release(port)
	defer pl.Close()
	t := true
	if writeMsg(c, Msg{OK: &t, Port: port}) != nil {
		return
	}
	ui.OK("tunnel up: %s -> public port %d", c.RemoteAddr(), port)
	var st Stats
	defer func() {
		ui.Info("tunnel closed (port %d): %d conns, %s in, %s out", port, st.Conns.Load(), ui.Bytes(st.In.Load()), ui.Bytes(st.Out.Load()))
	}()

	done := make(chan struct{})
	var wmu sync.Mutex
	send := func(m Msg) error { wmu.Lock(); defer wmu.Unlock(); return writeMsg(c, m) }

	// Detect client going away (it never sends after handshake) and heartbeat.
	go func() {
		defer close(done)
		b := make([]byte, 1)
		c.Read(b)
	}()
	go func() {
		tk := time.NewTicker(15 * time.Second)
		defer tk.Stop()
		for {
			select {
			case <-done:
				return
			case <-tk.C:
				if send(Msg{Type: "ping"}) != nil {
					c.Close()
					return
				}
			}
		}
	}()
	go func() {
		select {
		case <-done:
		case <-ctx.Done():
		}
		pl.Close()
	}()

	for {
		pc, err := pl.Accept()
		if err != nil {
			return
		}
		go s.relay(pc, send, &st)
	}
}

func (s *Server) relay(pc net.Conn, send func(Msg) error, st *Stats) {
	id := newID()
	ch := make(chan net.Conn, 1)
	s.mu.Lock()
	s.pending[id] = ch
	s.mu.Unlock()
	defer func() { s.mu.Lock(); delete(s.pending, id); s.mu.Unlock() }()

	if send(Msg{Type: "conn", ID: id}) != nil {
		pc.Close()
		return
	}
	select {
	case dc := <-ch:
		keepAlive(dc)
		st.Conns.Add(1)
		a, b := pipe(pc, dc)
		st.In.Add(a)
		st.Out.Add(b)
	case <-time.After(10 * time.Second):
		ui.Warn("client did not answer connection %s in time", id)
		pc.Close()
	}
}

func newID() string {
	b := make([]byte, 8)
	rand.Read(b)
	return hex.EncodeToString(b)
}
