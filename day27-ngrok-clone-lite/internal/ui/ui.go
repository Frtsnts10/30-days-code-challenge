// Package ui prints small coloured log lines.
package ui

import (
	"fmt"
	"os"
	"sync"
	"time"
)

var mu sync.Mutex

func color() bool {
	if os.Getenv("NO_COLOR") != "" {
		return false
	}
	fi, err := os.Stderr.Stat()
	return err == nil && fi.Mode()&os.ModeCharDevice != 0
}

func log(c, tag, format string, a ...any) {
	mu.Lock()
	defer mu.Unlock()
	ts := time.Now().Format("15:04:05")
	msg := fmt.Sprintf(format, a...)
	if color() {
		fmt.Fprintf(os.Stderr, "\033[90m%s\033[0m %s%-5s\033[0m %s\n", ts, c, tag, msg)
	} else {
		fmt.Fprintf(os.Stderr, "%s %-5s %s\n", ts, tag, msg)
	}
}

func Info(f string, a ...any)  { log("\033[36m", "INFO", f, a...) }
func OK(f string, a ...any)    { log("\033[32m", "OK", f, a...) }
func Warn(f string, a ...any)  { log("\033[33m", "WARN", f, a...) }
func Error(f string, a ...any) { log("\033[31m", "ERROR", f, a...) }

// Bytes formats a byte count for humans.
func Bytes(n int64) string {
	const u = 1024
	if n < u {
		return fmt.Sprintf("%d B", n)
	}
	div, exp := int64(u), 0
	for m := n / u; m >= u; m /= u {
		div *= u
		exp++
	}
	return fmt.Sprintf("%.1f %ciB", float64(n)/float64(div), "KMGTPE"[exp])
}
