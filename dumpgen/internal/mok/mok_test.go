package mok

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/fintrace-project/fintrace-tests/dumpgen/internal/gen"
)

// The XL sizes take seconds each, and their rules are the small ones' own.
func seeds(size gen.Size) int64 {
	if size.MaxPerDay > 100 {
		return 1
	}
	return 25
}

// first is each size's dump of seed 1, generated once for every test that reads it.
var first = func() map[string]func() Dump {
	dumps := map[string]func() Dump{}
	for _, size := range gen.Sizes {
		dumps[size.Name] = sync.OnceValue(func() Dump { return Generate(size, 1) })
	}
	return dumps
}()

func forEachDump(t *testing.T, check func(t *testing.T, d Dump)) {
	for _, size := range gen.Sizes {
		for seed := int64(1); seed <= seeds(size); seed++ {
			t.Run(fmt.Sprintf("%s/%d", size.Name, seed), func(t *testing.T) {
				t.Parallel()
				if seed == 1 {
					check(t, first[size.Name]())
					return
				}
				check(t, Generate(size, seed))
			})
		}
	}
}

func params(t *testing.T, r Row) map[string]any {
	t.Helper()
	var p map[string]any
	d := json.NewDecoder(strings.NewReader(r.Params))
	d.UseNumber()
	if err := d.Decode(&p); err != nil {
		t.Fatalf("row %d: %v", r.UID, err)
	}
	return p
}

func TestASeedAlwaysGivesTheSameDumpAndAnotherSeedAnother(t *testing.T) {
	for _, size := range gen.Sizes {
		t.Run(size.Name, func(t *testing.T) {
			t.Parallel()
			d := first[size.Name]()
			if !reflect.DeepEqual(d, Generate(size, 1)) {
				t.Error("seed 1 gave two different dumps")
			}
			if reflect.DeepEqual(d.Rows, Generate(size, 2).Rows) {
				t.Error("seeds 1 and 2 gave the same dump")
			}
		})
	}
}

func TestEveryDumpHoldsEachEverydayAction(t *testing.T) {
	forEachDump(t, func(t *testing.T, d Dump) {
		seen := map[string]bool{}
		for _, r := range d.Rows {
			p := params(t, r)
			seen[fmt.Sprint(r.Type)] = true
			for _, field := range []string{"opType", "moneyBack", "moneyBack2"} {
				if v, ok := p[field]; ok {
					seen[fmt.Sprintf("%d %s=%v", r.Type, field, v)] = true
				}
			}
			for _, field := range []string{"date", "note", "catUid", "accFrom"} {
				if _, ok := p[field]; ok {
					seen[fmt.Sprintf("%d %s", r.Type, field)] = true
				}
			}
			if r.Type == typeTransferCreate || r.Type == typeTransferUpdate {
				_, cross := p["moneyTo"]
				seen[fmt.Sprintf("%d moneyTo=%t", r.Type, cross)] = true
			}
			if m, ok := p["money"]; ok {
				seen[fmt.Sprintf("float=%t", strings.Contains(fmt.Sprint(m), "."))] = true
			}
		}
		for _, want := range []string{
			"1", "20", "21", "22", "30", "31", "40", "41", "42 moneyBack=1", "45", "52",
			"10 opType=1", "10 opType=2", "float=true", "float=false",
			"11 moneyBack=0", "11 moneyBack=1", "11 moneyBack2=0", "11 moneyBack2=1", "11 date", "11 catUid",
			"12 moneyBack=0", "12 moneyBack=1",
			"50 moneyTo=false", "50 moneyTo=true", "51 moneyTo=false", "51 moneyTo=true", "51 accFrom",
		} {
			if !seen[want] {
				t.Errorf("no event %q", want)
			}
		}
	})
}

func TestEveryDumpHoldsOnlyWhatImportsCleanly(t *testing.T) {
	forEachDump(t, func(t *testing.T, d Dump) {
		for i, r := range d.Rows {
			if r.UID != int64(i+1) || r.Badge < 1 {
				t.Fatalf("row %d: uid %d, badge %d", i+1, r.UID, r.Badge)
			}
			p := params(t, r)
			if raw, ok := p["date"]; ok {
				date, err := time.Parse(dateLayout, raw.(string))
				if err != nil || date.Before(d.Size.Start) || !date.Before(d.Size.End.AddDate(0, 0, 1)) {
					t.Errorf("row %d: date %v outside the period (%v)", r.UID, raw, err)
				}
			}
			// An account's opening or assigned balance may be zero or below; an entry's amount may not
			if r.Type == typeAccountCreate || r.Type == typeAccountUpdate {
				continue
			}
			for _, field := range []string{"money", "moneyTo"} {
				if v, ok := p[field]; ok {
					if f, err := v.(json.Number).Float64(); err != nil || f <= 0 {
						t.Errorf("row %d: %s = %v", r.UID, field, v)
					}
				}
			}
		}
		perDay := float64(len(d.Rows)) / (d.Size.End.Sub(d.Size.Start).Hours()/24 + 1)
		if perDay < float64(d.Size.MinPerDay) || perDay > float64(d.Size.MaxPerDay)+1 {
			t.Errorf("%.1f rows a day, want about %d to %d", perDay, d.Size.MinPerDay, d.Size.MaxPerDay)
		}
	})
}

func TestTheXLSizesFillTheirShareOfTheUploadLimit(t *testing.T) {
	const limit = 50 << 20
	for name, want := range map[string]float64{"XL": 0.75, "XXL": 0.99, "XXXL": 1.5} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			path := filepath.Join(t.TempDir(), "dump.mok")
			if err := first[name]().writeMok(path); err != nil {
				t.Fatal(err)
			}
			info, err := os.Stat(path)
			if err != nil {
				t.Fatal(err)
			}
			// Within 0.5 of a percent, so XXL never crosses the limit
			if share := float64(info.Size()) / limit; math.Abs(share-want) > 0.005 {
				t.Errorf("%.2f%% of the limit, want %.0f%%", share*100, want*100)
			}
		})
	}
}

func TestADeletedAccountsUIDIsReused(t *testing.T) {
	forEachDump(t, func(t *testing.T, d Dump) {
		byName := map[string]gen.Account{}
		for _, a := range d.Expected.Accounts {
			byName[a.Name] = a
		}
		old, reused := byName["Travel card"], byName["New card"]
		if !old.Archived || old.Balance != 0 || reused.Archived || old.UID != reused.UID {
			t.Errorf("Travel card %+v, New card %+v", old, reused)
		}
	})
}

func TestWriteLeavesTheSameDumpInEveryFile(t *testing.T) {
	size, err := gen.SizeByName("S")
	if err != nil {
		t.Fatal(err)
	}
	d, dir := Generate(size, 7), filepath.Join(t.TempDir(), "S")
	if err := d.Write(dir); err != nil {
		t.Fatal(err)
	}

	db, err := sql.Open("sqlite", filepath.Join(dir, "S.mok"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var rows, sequence int
	if err := db.QueryRow("SELECT count(*), (SELECT seq FROM sqlite_sequence WHERE name = 'Chronicle') FROM Chronicle").Scan(&rows, &sequence); err != nil {
		t.Fatal(err)
	}
	if rows != len(d.Rows) || sequence != rows {
		t.Errorf("S.mok holds %d rows, its sequence at %d; want %d", rows, sequence, len(d.Rows))
	}

	script, err := os.ReadFile(filepath.Join(dir, "dump.sql"))
	if err != nil {
		t.Fatal(err)
	}
	if n := strings.Count(string(script), "INSERT INTO Chronicle"); n != len(d.Rows) {
		t.Errorf("dump.sql holds %d rows, want %d", n, len(d.Rows))
	}
	raw, err := os.ReadFile(filepath.Join(dir, "expected.json"))
	if err != nil {
		t.Fatal(err)
	}
	var expected struct {
		Seed int64
		Rows int
	}
	if err := json.Unmarshal(raw, &expected); err != nil || expected.Seed != 7 || expected.Rows != len(d.Rows) {
		t.Errorf("expected.json: %+v, %v", expected, err)
	}

	if err := d.Write(dir); err != nil {
		t.Errorf("writing over a dump: %v", err)
	}
}
