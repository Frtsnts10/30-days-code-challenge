// Command tunnel is a minimal ngrok-style TCP tunnel: a public relay server and a client.
package main

import (
	"context"
	"flag"
	"fmt"
	"net"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"

	"github.com/Frtsnts10/30-days-code-challenge/day27-ngrok-clone-lite/internal/tunnel"
	"github.com/Frtsnts10/30-days-code-challenge/day27-ngrok-clone-lite/internal/ui"
)

const usage = `tunnel - expose a local TCP port through a public relay server (Day 27 / 30)

Usage:
  tunnel server [--control :7000] [--bind 0.0.0.0] [--ports 20000-20100] [--token T]
  tunnel client --server HOST:7000 --local 3000 [--remote-port N] [--token T] [--no-reconnect]

The token can also be given via the TUNNEL_TOKEN environment variable.
`

func die(format string, a ...any) {
	ui.Error(format, a...)
	os.Exit(1)
}

func main() {
	if len(os.Args) < 2 {
		fmt.Fprint(os.Stderr, usage)
		os.Exit(2)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	switch os.Args[1] {
	case "server":
		runServer(ctx, os.Args[2:])
	case "client":
		runClient(ctx, os.Args[2:])
	case "-h", "--help", "help":
		fmt.Print(usage)
	default:
		fmt.Fprintf(os.Stderr, "unknown command %q\n\n%s", os.Args[1], usage)
		os.Exit(2)
	}
}

func parseRange(s string) (int, int, error) {
	a, b, ok := strings.Cut(s, "-")
	if !ok {
		b = a
	}
	lo, e1 := strconv.Atoi(a)
	hi, e2 := strconv.Atoi(b)
	if e1 != nil || e2 != nil {
		return 0, 0, fmt.Errorf("invalid port range %q (use e.g. 20000-20100)", s)
	}
	return lo, hi, nil
}

func runServer(ctx context.Context, args []string) {
	fs := flag.NewFlagSet("server", flag.ExitOnError)
	control := fs.String("control", ":7000", "control listen address")
	bind := fs.String("bind", "0.0.0.0", "interface for public tunnel ports")
	ports := fs.String("ports", "20000-20100", "range of public ports clients may use")
	token := fs.String("token", os.Getenv("TUNNEL_TOKEN"), "shared secret (or TUNNEL_TOKEN)")
	fs.Parse(args)
	lo, hi, err := parseRange(*ports)
	if err != nil {
		die("%v", err)
	}
	s, err := tunnel.NewServer(tunnel.ServerConfig{ControlAddr: *control, PublicHost: *bind, Token: *token, MinPort: lo, MaxPort: hi})
	if err != nil {
		die("%v", err)
	}
	ui.OK("relay listening on %s (public ports %d-%d on %s)", s.Addr(), lo, hi, *bind)
	if err := s.Serve(ctx); err != nil {
		die("%v", err)
	}
	ui.Info("shutting down")
}

func runClient(ctx context.Context, args []string) {
	fs := flag.NewFlagSet("client", flag.ExitOnError)
	server := fs.String("server", "", "relay control address HOST:PORT (required)")
	local := fs.String("local", "", "local service: 3000, :3000 or host:3000 (required)")
	remote := fs.Int("remote-port", 0, "public port to request (0 = any)")
	token := fs.String("token", os.Getenv("TUNNEL_TOKEN"), "shared secret (or TUNNEL_TOKEN)")
	noRe := fs.Bool("no-reconnect", false, "exit instead of reconnecting when the link drops")
	fs.Parse(args)
	if *server == "" || *local == "" {
		fmt.Fprint(os.Stderr, usage)
		os.Exit(2)
	}
	if _, _, err := net.SplitHostPort(*server); err != nil {
		die("invalid --server %q (expected HOST:PORT)", *server)
	}
	if *token == "" {
		die("missing token: use --token or TUNNEL_TOKEN")
	}
	la, err := tunnel.ParseLocal(*local)
	if err != nil {
		die("%v", err)
	}
	host, _, _ := net.SplitHostPort(*server)
	cfg := tunnel.ClientConfig{Server: *server, Token: *token, LocalAddr: la, RemotePort: *remote, Reconnect: !*noRe}
	err = tunnel.Run(ctx, cfg, func(p int) {
		ui.OK("forwarding  %s:%d  ->  %s", host, p, la)
	})
	if err != nil {
		die("%v", err)
	}
	ui.Info("bye")
}
