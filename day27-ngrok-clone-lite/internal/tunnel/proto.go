// Package tunnel implements a tiny reverse TCP tunnel (server relay + client).
//
// Protocol (newline-delimited JSON for the handshake, raw bytes afterwards):
//
//	client -> server (control):  {"type":"control","token":"..","port":N}
//	server -> client:            {"ok":true,"port":N}  or {"ok":false,"error":".."}
//	server -> client (later):    {"type":"conn","id":".."} per public connection, {"type":"ping"} heartbeats
//	client -> server (data):     {"type":"data","token":"..","id":".."} then raw bytes
package tunnel

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"net"
	"sync/atomic"
	"time"
)

type Msg struct {
	Type  string `json:"type,omitempty"`
	Token string `json:"token,omitempty"`
	Port  int    `json:"port,omitempty"`
	ID    string `json:"id,omitempty"`
	OK    *bool  `json:"ok,omitempty"`
	Error string `json:"error,omitempty"`
}

const maxLine = 4096

// readLine reads one line byte-by-byte so no payload bytes are swallowed by a buffer.
func readLine(c net.Conn, timeout time.Duration) ([]byte, error) {
	if timeout > 0 {
		c.SetReadDeadline(time.Now().Add(timeout))
		defer c.SetReadDeadline(time.Time{})
	}
	var line []byte
	b := make([]byte, 1)
	for len(line) < maxLine {
		if _, err := c.Read(b); err != nil {
			return nil, err
		}
		if b[0] == '\n' {
			return line, nil
		}
		line = append(line, b[0])
	}
	return nil, errors.New("handshake line too long")
}

func readMsg(c net.Conn, timeout time.Duration) (Msg, error) {
	var m Msg
	line, err := readLine(c, timeout)
	if err != nil {
		return m, err
	}
	if err := json.Unmarshal(line, &m); err != nil {
		return m, errors.New("malformed message")
	}
	return m, nil
}

func writeMsg(c net.Conn, m Msg) error {
	b, _ := json.Marshal(m)
	c.SetWriteDeadline(time.Now().Add(10 * time.Second))
	defer c.SetWriteDeadline(time.Time{})
	_, err := c.Write(append(b, '\n'))
	return err
}

func tokenOK(got, want string) bool {
	return subtle.ConstantTimeCompare([]byte(got), []byte(want)) == 1
}

// Stats counts traffic through a tunnel.
type Stats struct {
	Conns, In, Out atomic.Int64
}

// pipe copies both directions until either side closes; returns bytes a->b and b->a.
func pipe(a, b net.Conn) (int64, int64) {
	ch := make(chan int64, 2)
	cp := func(dst, src net.Conn) {
		n, _ := io.Copy(dst, src)
		if tc, ok := dst.(*net.TCPConn); ok {
			tc.CloseWrite()
		}
		ch <- n
	}
	go cp(b, a)
	go cp(a, b)
	x, y := <-ch, <-ch
	a.Close()
	b.Close()
	// first finisher is not necessarily a->b; callers only need totals
	return x, y
}

func keepAlive(c net.Conn) {
	if tc, ok := c.(*net.TCPConn); ok {
		tc.SetKeepAlive(true)
		tc.SetKeepAlivePeriod(30 * time.Second)
	}
}
