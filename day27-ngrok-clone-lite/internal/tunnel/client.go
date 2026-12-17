package tunnel

import (
	"context"
	"errors"
	"fmt"
	"net"
	"strconv"
	"time"

	"github.com/Frtsnts10/30-days-code-challenge/day27-ngrok-clone-lite/internal/ui"
)

type ClientConfig struct {
	Server     string // host:port of the relay control port
	Token      string
	LocalAddr  string // e.g. 127.0.0.1:3000
	RemotePort int    // 0 = let the server choose
	Reconnect  bool
}

// ErrFatal marks errors that retrying cannot fix (bad token, port refused).
var ErrFatal = errors.New("server refused the tunnel")

// Run connects and serves until ctx ends. onReady is called with the public port (may be nil).
func Run(ctx context.Context, cfg ClientConfig, onReady func(port int)) error {
	backoff := time.Second
	for {
		start := time.Now()
		err := session(ctx, cfg, onReady)
		if ctx.Err() != nil {
			return nil
		}
		if errors.Is(err, ErrFatal) || !cfg.Reconnect {
			return err
		}
		if time.Since(start) > 30*time.Second {
			backoff = time.Second
		}
		ui.Warn("%v - reconnecting in %s", err, backoff)
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(backoff):
		}
		if backoff < 30*time.Second {
			backoff *= 2
		}
	}
}

func session(ctx context.Context, cfg ClientConfig, onReady func(int)) error {
	d := net.Dialer{Timeout: 10 * time.Second}
	c, err := d.DialContext(ctx, "tcp", cfg.Server)
	if err != nil {
		return fmt.Errorf("cannot reach server %s: %w", cfg.Server, err)
	}
	defer c.Close()
	keepAlive(c)
	go func() { <-ctx.Done(); c.Close() }()

	if err := writeMsg(c, Msg{Type: "control", Token: cfg.Token, Port: cfg.RemotePort}); err != nil {
		return err
	}
	r, err := readMsg(c, 10*time.Second)
	if err != nil {
		return fmt.Errorf("handshake failed: %w", err)
	}
	if r.OK == nil || !*r.OK {
		return fmt.Errorf("%w: %s", ErrFatal, r.Error)
	}
	if onReady != nil {
		onReady(r.Port)
	}
	for {
		m, err := readMsg(c, 45*time.Second) // server pings every 15s
		if err != nil {
			return fmt.Errorf("control connection lost: %w", err)
		}
		if m.Type == "conn" {
			go serveConn(cfg, m.ID)
		}
	}
}

func serveConn(cfg ClientConfig, id string) {
	local, err := net.DialTimeout("tcp", cfg.LocalAddr, 5*time.Second)
	if err != nil {
		ui.Warn("local service %s unreachable: %v", cfg.LocalAddr, err)
		return // server times the public connection out and closes it
	}
	dc, err := net.DialTimeout("tcp", cfg.Server, 10*time.Second)
	if err != nil {
		local.Close()
		ui.Warn("data connection failed: %v", err)
		return
	}
	keepAlive(dc)
	if writeMsg(dc, Msg{Type: "data", Token: cfg.Token, ID: id}) != nil {
		local.Close()
		dc.Close()
		return
	}
	out, in := pipe(local, dc)
	ui.Info("conn %s closed (%s from local, %s to local)", id[:6], ui.Bytes(out), ui.Bytes(in))
}

// ParseLocal turns "3000", ":3000" or "host:3000" into a dialable address.
func ParseLocal(s string) (string, error) {
	if _, err := strconv.Atoi(s); err == nil {
		s = "127.0.0.1:" + s
	} else if len(s) > 0 && s[0] == ':' {
		s = "127.0.0.1" + s
	}
	h, p, err := net.SplitHostPort(s)
	if err != nil || h == "" {
		return "", fmt.Errorf("invalid local address %q (use 3000, :3000 or host:3000)", s)
	}
	n, err := strconv.Atoi(p)
	if err != nil || n < 1 || n > 65535 {
		return "", fmt.Errorf("invalid local port %q", p)
	}
	return s, nil
}
