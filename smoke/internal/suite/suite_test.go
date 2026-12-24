package suite

import (
	"net/http"
	"testing"
	"time"
)

func TestWithTimeZoneAddsTheZoneOnlyWhereCoreNeedsIt(t *testing.T) {
	zone, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		method, path, want string
	}{
		{http.MethodGet, "/workspaces/w/statistics/cashflow", "/workspaces/w/statistics/cashflow?timeZone=America%2FNew_York"},
		{http.MethodGet, "/workspaces/w/statistics/cashflow?granularity=MONTH", "/workspaces/w/statistics/cashflow?granularity=MONTH&timeZone=America%2FNew_York"},
		{http.MethodPost, "/workspaces/w/accounts", "/workspaces/w/accounts?timeZone=America%2FNew_York"},
		{http.MethodPost, "/workspaces/w/accounts/a/balance-anchors", "/workspaces/w/accounts/a/balance-anchors?timeZone=America%2FNew_York"},
		{http.MethodGet, "/workspaces/w/accounts", "/workspaces/w/accounts"},
		{http.MethodGet, "/workspaces/w/accounts/a/balance-anchors", "/workspaces/w/accounts/a/balance-anchors"},
		{http.MethodPost, "/workspaces/w/operations", "/workspaces/w/operations"},
		{http.MethodGet, "/workspaces/w/statistics/weekdays?timeZone=Asia%2FTokyo", "/workspaces/w/statistics/weekdays?timeZone=Asia%2FTokyo"},
	}
	for _, c := range cases {
		if got := WithTimeZone(c.method, c.path, zone); got != c.want {
			t.Errorf("%s %s: got %s, want %s", c.method, c.path, got, c.want)
		}
	}
}
