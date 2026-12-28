package suite

import (
	"context"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/fintrace-project/fintrace-tests/smoke/internal/apiclient"
	"github.com/fintrace-project/fintrace-tests/smoke/internal/auth"
	"github.com/fintrace-project/fintrace-tests/smoke/internal/db"
	"github.com/fintrace-project/fintrace-tests/smoke/internal/report"
)

// Target is what every application's suite runs against. Client calls the application under test;
// Core calls fintrace-core, which a suite for another application needs for setup and read-back.
type Target struct {
	Client       *apiclient.Client
	Core         *apiclient.Client
	PublicOrigin string
	Token        auth.Token
	DB           *db.DB
	Report       *report.Report
	Zone         *time.Location
	Dumps        string
	DumpSize     string
	Issuer       string
}

type Func func(ctx context.Context, t Target)

// WithTimeZone adds the caller's zone to a call Core needs it for: a statistics read, whose "today" it is,
// and creating an account or an anchor, which Core dates now (§6.5). A path that names one already is left
// alone, so a check can send another or none.
func WithTimeZone(method, path string, zone *time.Location) string {
	if strings.Contains(path, "timeZone=") {
		return path
	}
	bare, _, _ := strings.Cut(path, "?")
	datedNow := method == http.MethodPost &&
		(strings.HasSuffix(bare, "/accounts") || strings.HasSuffix(bare, "/balance-anchors"))
	if !strings.Contains(bare, "/statistics/") && !datedNow {
		return path
	}
	sep := "?"
	if strings.Contains(path, "?") {
		sep = "&"
	}
	return path + sep + "timeZone=" + url.QueryEscape(zone.String())
}
