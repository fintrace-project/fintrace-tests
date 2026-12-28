// Command fintrace-smoke runs one application's smoke suite against a running stack.
package main

import (
	"context"
	"flag"
	"fmt"
	"log/slog"
	"maps"
	"os"
	"os/signal"
	"slices"
	"strings"
	"time"
	_ "time/tzdata"

	"github.com/fintrace-project/fintrace-tests/smoke/internal/apiclient"
	"github.com/fintrace-project/fintrace-tests/smoke/internal/auth"
	"github.com/fintrace-project/fintrace-tests/smoke/internal/calllog"
	"github.com/fintrace-project/fintrace-tests/smoke/internal/db"
	"github.com/fintrace-project/fintrace-tests/smoke/internal/envfile"
	"github.com/fintrace-project/fintrace-tests/smoke/internal/report"
	"github.com/fintrace-project/fintrace-tests/smoke/internal/suite"
	"github.com/fintrace-project/fintrace-tests/smoke/internal/suite/bff"
	"github.com/fintrace-project/fintrace-tests/smoke/internal/suite/core"
	"github.com/fintrace-project/fintrace-tests/smoke/internal/suite/mokimporter"
)

const testClient = "fintrace-test"

type app struct {
	run suite.Func
	url string
}

var suites = map[string]app{
	"fintrace-core":         {run: core.Run, url: "http://localhost:8080"},
	"fintrace-mok-importer": {run: mokimporter.Run, url: "http://localhost:8090"},
	"fintrace-bff":          {run: bff.Run, url: "http://localhost:8100"},
}

func main() {
	os.Exit(run())
}

func run() int {
	apps := slices.Sorted(maps.Keys(suites))
	appName := flag.String("app", "", "application to smoke-test: "+strings.Join(apps, ", "))
	url := flag.String("url", "", "the application's base URL; defaults to its local port (fintrace-core 8080, fintrace-mok-importer 8090, fintrace-bff 8100)")
	publicOrigin := flag.String("public-origin", "", "the origin the application answers as (BFF_PUBLIC_ORIGIN), when it is not --url — a deployed BFF reached over the LAN; defaults to --url")
	coreURL := flag.String("core-url", "http://localhost:8080", "fintrace-core's base URL, for a suite that sets up or reads back through it")
	dumps := flag.String("dumps", "../dumps", "directory of synthetic dumps, laid out as <format>/<size>/")
	dumpSize := flag.String("dump-size", "S", "the synthetic dump the importer's and the BFF's suites import: S, M, L, XL, XXL or XXXL, the last to be refused as too large")
	envFile := flag.String("env-file", "", "KEY=VALUE file for FINTRACE_OAUTH2_ISSUER_URI, FINTRACE_TEST_CLIENT_SECRET and POSTGRES_PASSWORD; the environment wins over it")
	dsn := flag.String("db", "", "Postgres DSN for the checks behind the API, e.g. postgres://fintrace@127.0.0.1:5432/fintrace; without a password it takes POSTGRES_PASSWORD. Omitted, those checks are skipped")
	zone := flag.String("tz", "America/New_York", "the caller's IANA zone: its times are sent at this zone's offset, and Core and the importer reckon its today in it")
	logLevel := flag.String("log-level", "warn", "debug shows every call's headers and bodies, info every call")
	flag.Parse()

	var level slog.Level
	if err := level.UnmarshalText([]byte(*logLevel)); err != nil {
		return usage("bad --log-level: %v", err)
	}
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: level})))

	target, ok := suites[*appName]
	if !ok {
		return usage("--app must be one of: %s", strings.Join(apps, ", "))
	}
	if !slices.Contains([]string{"S", "M", "L", "XL", "XXL", "XXXL"}, *dumpSize) {
		return usage("--dump-size must be S, M, L, XL, XXL or XXXL")
	}
	if *url == "" {
		*url = target.url
	}
	if *publicOrigin == "" {
		*publicOrigin = *url
	}
	loc, err := time.LoadLocation(*zone)
	if err != nil {
		return usage("bad --tz: %v", err)
	}
	env, err := envfile.Load(*envFile)
	if err != nil {
		return usage("%v", err)
	}
	issuer, secret := env.Get("FINTRACE_OAUTH2_ISSUER_URI"), env.Get("FINTRACE_TEST_CLIENT_SECRET")
	if issuer == "" || secret == "" {
		return usage("FINTRACE_OAUTH2_ISSUER_URI and FINTRACE_TEST_CLIENT_SECRET are required — set them or pass --env-file")
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()

	hc := calllog.NewClient()
	token, err := auth.ClientCredentials(ctx, hc, issuer, testClient, secret)
	if err != nil {
		fmt.Fprintf(os.Stderr, "could not obtain a token: %v\n", err)
		fmt.Fprintf(os.Stderr, "check the issuer and FINTRACE_TEST_CLIENT_SECRET, and that %s has service accounts enabled with the fintrace:user realm role\n", testClient)
		return 1
	}

	var database *db.DB
	if *dsn != "" {
		if database, err = db.Connect(ctx, *dsn, env.Get("POSTGRES_PASSWORD")); err != nil {
			fmt.Fprintln(os.Stderr, err)
			return 1
		}
		defer database.Close(context.WithoutCancel(ctx))
	}

	rep := report.New(os.Stdout)
	target.run(ctx, suite.Target{
		Client:       apiclient.New(*url, token.Access, hc),
		Core:         apiclient.New(*coreURL, token.Access, hc),
		PublicOrigin: strings.TrimRight(*publicOrigin, "/"),
		Token:        token,
		DB:           database,
		Report:       rep,
		Zone:         loc,
		Dumps:        *dumps,
		DumpSize:     *dumpSize,
		Issuer:       issuer,
	})
	if !rep.Summary() {
		return 1
	}
	return 0
}

func usage(format string, args ...any) int {
	fmt.Fprintf(os.Stderr, "fintrace-smoke: "+format+"\n\n", args...)
	flag.Usage()
	return 2
}
