package mok

import (
	"slices"
	"time"

	"github.com/fintrace-project/fintrace-tests/dumpgen/internal/gen"
)

const (
	expenseRoot int64 = 1
	incomeRoot  int64 = 2
	orphaned    int64 = 0
)

// kind is the source's opType.
type kind int

const (
	expense kind = 1
	income  kind = 2
)

func (k kind) root() int64 {
	if k == expense {
		return expenseRoot
	}
	return incomeRoot
}

func (k kind) signed(m gen.Money) gen.Money {
	if k == expense {
		return -m
	}
	return m
}

type currency struct {
	numeric int
	alpha   string
	perEuro int64 // hundredths
	scale   int64 // a typical amount's multiple of the euro's
}

var (
	eur = currency{numeric: 978, alpha: "EUR", perEuro: 100, scale: 1}
	usd = currency{numeric: 840, alpha: "USD", perEuro: 108, scale: 1}
	rsd = currency{numeric: 941, alpha: "RSD", perEuro: 11720, scale: 100}
)

type account struct {
	uid      int64
	name     string
	currency currency
	balance  gen.Money
	// drift is how far edits that skipped the balance leave the operations off it; the importer warns of each.
	drift    gen.Money
	archived bool
}

type group struct {
	uid   int64
	kind  kind
	name  string
	items []item
}

// item is a group's child: a category or a group, whose uids are numbered apart.
type item struct {
	uid     int64
	isGroup bool
}

type category struct {
	uid   int64
	kind  kind
	name  string
	group int64
}

type operation struct {
	uid      int64
	kind     kind
	account  int64
	category int64
	money    gen.Money
	date     time.Time
}

type transfer struct {
	uid     int64
	from    int64
	to      int64
	money   gen.Money
	moneyTo *gen.Money
}

// The state is kept in slices, in creation order, so that a draw from it depends on the seed alone.

func (g *generator) accountByUID(uid int64) *account {
	return find(g.accounts, func(a *account) bool { return a.uid == uid })
}

func (g *generator) account(name string) *account {
	return must(find(g.accounts, func(a *account) bool { return a.name == name }), name)
}

func (g *generator) category(name string) *category {
	return must(find(g.categories, func(c *category) bool { return c.name == name }), name)
}

func (g *generator) groupByUID(uid int64) *group {
	return find(g.groups, func(each *group) bool { return each.uid == uid })
}

func (g *generator) group(name string) *group {
	return must(find(g.groups, func(each *group) bool { return each.name == name }), name)
}

func (g *generator) lastTransfer(match func(*transfer) bool) *transfer {
	for _, t := range slices.Backward(g.transfers) {
		if match(t) {
			return t
		}
	}
	panic("mok: the script found no matching transfer")
}

func find[T any](items []*T, match func(*T) bool) *T {
	if i := slices.IndexFunc(items, match); i >= 0 {
		return items[i]
	}
	return nil
}

func must[T any](v *T, name string) *T {
	if v == nil {
		panic("mok: the script names a missing " + name)
	}
	return v
}

func filter[T any](items []*T, keep func(*T) bool) []*T {
	return slices.DeleteFunc(slices.Clone(items), func(v *T) bool { return !keep(v) })
}

func remove[T any](items []*T, gone *T) []*T {
	return slices.DeleteFunc(items, func(v *T) bool { return v == gone })
}
