package ratelimit

import (
	"testing"
	"time"
)

func TestBurstThenBlock(t *testing.T) {
	l := New(60, 3)
	now := time.Unix(1000, 0)
	l.now = func() time.Time { return now }
	for i := 0; i < 3; i++ {
		if r := l.Allow("a"); !r.Allowed {
			t.Fatalf("request %d should be allowed", i)
		}
	}
	r := l.Allow("a")
	if r.Allowed {
		t.Fatal("4th request should be blocked")
	}
	if r.RetryAfter <= 0 || r.RetryAfter > time.Second+time.Millisecond {
		t.Fatalf("unexpected RetryAfter %v", r.RetryAfter)
	}
}

func TestRefillAndIsolation(t *testing.T) {
	l := New(60, 1)
	now := time.Unix(1000, 0)
	l.now = func() time.Time { return now }
	l.Allow("a")
	if l.Allow("a").Allowed {
		t.Fatal("should be blocked")
	}
	if !l.Allow("b").Allowed {
		t.Fatal("other key must be independent")
	}
	now = now.Add(1100 * time.Millisecond)
	if !l.Allow("a").Allowed {
		t.Fatal("token should have refilled after 1s")
	}
}

func TestDisabled(t *testing.T) {
	l := New(0, 0)
	for i := 0; i < 100; i++ {
		if !l.Allow("x").Allowed {
			t.Fatal("disabled limiter must allow everything")
		}
	}
}

func TestGC(t *testing.T) {
	l := New(60, 1)
	now := time.Unix(1000, 0)
	l.now = func() time.Time { return now }
	l.Allow("old")
	now = now.Add(20 * time.Minute)
	l.Allow("new")
	if l.Size() != 1 {
		t.Fatalf("expected idle bucket removed, size=%d", l.Size())
	}
}
