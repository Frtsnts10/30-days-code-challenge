package tunnel

import (
	"context"
	"io"
	"net"
	"strconv"
	"testing"
	"time"
)

func echoServer(t *testing.T) (string, func()) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			go func() { io.Copy(c, c); c.Close() }()
		}
	}()
	return ln.Addr().String(), func() { ln.Close() }
}

func freePort(t *testing.T) int {
	ln, _ := net.Listen("tcp", "127.0.0.1:0")
	defer ln.Close()
	return ln.Addr().(*net.TCPAddr).Port
}

func startServer(t *testing.T, ctx context.Context, min, max int) *Server {
	s, err := NewServer(ServerConfig{ControlAddr: "127.0.0.1:0", PublicHost: "127.0.0.1", Token: "secret-token", MinPort: min, MaxPort: max})
	if err != nil {
		t.Fatal(err)
	}
	go s.Serve(ctx)
	return s
}

func startClient(ctx context.Context, srv *Server, local, token string, port int) (chan int, chan error) {
	ready, errc := make(chan int, 1), make(chan error, 1)
	go func() {
		errc <- Run(ctx, ClientConfig{Server: srv.Addr().String(), Token: token, LocalAddr: local, RemotePort: port}, func(p int) { ready <- p })
	}()
	return ready, errc
}

func TestEndToEnd(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	echo, stop := echoServer(t)
	defer stop()
	lo := freePort(t)
	srv := startServer(t, ctx, lo, lo+20)
	ready, _ := startClient(ctx, srv, echo, "secret-token", 0)
	var port int
	select {
	case port = <-ready:
	case <-time.After(5 * time.Second):
		t.Fatal("tunnel not ready")
	}
	// several concurrent public connections, each with a big payload
	for i := 0; i < 5; i++ {
		c, err := net.Dial("tcp", "127.0.0.1:"+strconv.Itoa(port))
		if err != nil {
			t.Fatal(err)
		}
		payload := make([]byte, 300000)
		for j := range payload {
			payload[j] = byte(j + i)
		}
		go func() { c.Write(payload); c.(*net.TCPConn).CloseWrite() }()
		got, err := io.ReadAll(c)
		if err != nil || len(got) != len(payload) || string(got) != string(payload) {
			t.Fatalf("conn %d: echo mismatch (%d bytes, err=%v)", i, len(got), err)
		}
		c.Close()
	}
}

func TestBadToken(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	srv := startServer(t, ctx, 30000, 30010)
	_, errc := startClient(ctx, srv, "127.0.0.1:1", "wrong-token", 0)
	select {
	case err := <-errc:
		if err == nil {
			t.Fatal("expected error")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("client should fail fast on bad token")
	}
}

func TestPortOutOfRangeAndInUse(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	lo := freePort(t)
	srv := startServer(t, ctx, lo, lo+5)
	_, errc := startClient(ctx, srv, "127.0.0.1:1", "secret-token", lo+100)
	if err := <-errc; err == nil {
		t.Fatal("expected out-of-range error")
	}
	ready, _ := startClient(ctx, srv, "127.0.0.1:1", "secret-token", lo)
	<-ready
	_, errc = startClient(ctx, srv, "127.0.0.1:1", "secret-token", lo)
	if err := <-errc; err == nil {
		t.Fatal("expected port-in-use error")
	}
}

func TestParseLocal(t *testing.T) {
	ok := map[string]string{"3000": "127.0.0.1:3000", ":8080": "127.0.0.1:8080", "db:5432": "db:5432"}
	for in, want := range ok {
		if got, err := ParseLocal(in); err != nil || got != want {
			t.Errorf("%q -> %q, %v", in, got, err)
		}
	}
	for _, bad := range []string{"", "abc", "host:0", "host:99999", "host:"} {
		if _, err := ParseLocal(bad); err == nil {
			t.Errorf("%q should fail", bad)
		}
	}
}

func TestConfigValidate(t *testing.T) {
	if (ServerConfig{Token: "short", MinPort: 1, MaxPort: 2}).Validate() == nil {
		t.Error("short token accepted")
	}
	if (ServerConfig{Token: "longenough", MinPort: 5, MaxPort: 2}).Validate() == nil {
		t.Error("bad range accepted")
	}
}
