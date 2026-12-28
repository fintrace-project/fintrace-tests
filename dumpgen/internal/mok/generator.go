// Package mok writes synthetic MOK dumps: the app's Chronicle table and the state Core should end in after
// importing it.
package mok

import (
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"time"

	"github.com/fintrace-project/fintrace-tests/dumpgen/internal/gen"
)

// Row is one Chronicle event.
type Row struct {
	UID    int64
	Badge  int64
	Type   int
	Params string
}

type Dump struct {
	Size     gen.Size
	Seed     int64
	Rows     []Row
	Expected gen.Expected
}

// generator writes a chronicle of normal use, whose only diagnostics are the balance-gate warnings, and tracks
// every account's balance by the vendor's replay rules as it goes.
type generator struct {
	size  gen.Size
	rand  *rand.Rand
	clock time.Time
	rows  []Row

	accounts   []*account
	created    []*account // deleted ones included
	groups     []*group
	categories []*category
	operations []*operation
	transfers  []*transfer

	nextGroup, nextCategory, nextOperation, nextTransfer int64
}

// Generate answers the same dump for the same size and seed.
func Generate(size gen.Size, seed int64) Dump {
	g := &generator{
		size: size,
		rand: gen.NewRand(seed),
		groups: []*group{
			{uid: expenseRoot, kind: expense, name: "expenseRoot"},
			{uid: incomeRoot, kind: income, name: "incomeRoot"},
		},
		nextGroup: 3, nextCategory: 1, nextOperation: 1, nextTransfer: 1,
	}
	g.emit(typeVersion, version{Version: 3})
	g.setUp()
	for index, day := 0, size.Start; !day.After(size.End); index, day = index+1, day.AddDate(0, 0, 1) {
		g.clock = day.Add(8 * time.Hour)
		g.scripted(index, day)
		for range size.MinPerDay + g.rand.IntN(size.MaxPerDay-size.MinPerDay+1) {
			g.randomAction()
		}
	}
	return Dump{Size: size, Seed: seed, Rows: g.rows, Expected: g.expected(seed)}
}

func (g *generator) setUp() {
	g.createAccount("Cash", eur, gen.Units(150))
	g.createAccount("Card", eur, gen.Units(1200))
	g.createAccount("Savings", usd, gen.Units(3000))
	g.createAccount("Dinar wallet", rsd, gen.Units(15000))

	food := g.createGroup("Food", expense)
	home := g.createGroup("Home", expense)
	side := g.createGroup("Side income", income)

	g.createCategory("Transport", expense, expenseRoot)
	g.createCategory("Health", expense, expenseRoot)
	g.createCategory("Old stuff", expense, expenseRoot)
	g.createCategory("Groceries", expense, food)
	g.createCategory("Cafes", expense, food)
	g.createCategory("Rent", expense, home)
	g.createCategory("Utilities", expense, home)
	g.createCategory("Salary", income, incomeRoot)
	g.createCategory("Gifts", income, incomeRoot)
	g.createCategory("Freelance", income, side)
}

// scripted is the coverage floor: every everyday action at least once, whatever the proportions leave out.
func (g *generator) scripted(index int, day time.Time) {
	if day.Day() == 1 {
		g.createOperation(g.account("Card"), g.category("Salary"), gen.Units(2500), g.tick())
	}
	crossCurrency := func(t *transfer) bool { return t.moneyTo != nil }
	switch index {
	case 3:
		g.createOperation(g.account("Cash"), g.category("Groceries"), 1250, g.tick())
	case 10:
		g.updateOperationMoney(g.randomOperation(), 1)
	case 11:
		g.updateOperationMoney(g.randomOperation(), 0)
	case 12:
		g.moveOperation(g.randomOperation(), 1)
	case 13:
		g.moveOperation(g.randomOperation(), 0)
	case 14:
		g.redateOperation(g.randomOperation(), true)
	case 15:
		g.redateOperation(g.randomOperation(), false)
	case 16:
		g.recategorise(g.randomOperation())
	case 20:
		g.deleteOperation(g.randomOperation(), 1)
	case 21:
		g.deleteOperation(g.randomOperation(), 0)
	case 25:
		g.createTransfer(g.account("Card"), g.account("Cash"), g.transferAmount(eur))
	case 26:
		g.createTransfer(g.account("Card"), g.account("Savings"), g.transferAmount(eur))
	case 27:
		g.updateTransferMoney(g.lastTransfer(crossCurrency))
	case 28:
		g.updateTransferNote(g.lastTransfer(crossCurrency))
	case 30:
		g.deleteTransfer(g.createTransfer(g.account("Cash"), g.account("Card"), g.transferAmount(eur)))
	case 40:
		cash := g.account("Cash")
		g.createOperation(cash, g.category("Health"), gen.Units(35), g.clock.AddDate(0, 0, -20))
		g.assignBalance(cash)
	case 60:
		g.createAccount("Travel card", eur, 0)
	case 61:
		g.createTransfer(g.account("Card"), g.account("Travel card"), gen.Units(400))
	case 62:
		g.createTransfer(g.account("Travel card"), g.account("Cash"), gen.Units(100))
	case 63:
		g.createOperation(g.account("Travel card"), g.category("Transport"), gen.Units(60), g.tick())
	case 70:
		g.deleteAccount(g.account("Travel card"))
	case 71:
		card := g.account("Card")
		g.repointSource(g.lastTransfer(func(t *transfer) bool { return t.from == orphaned && t.to != card.uid }), card)
	case 72:
		g.createAccount("New card", eur, 0)
	case 73:
		g.createOperation(g.account("New card"), g.category("Cafes"), 890, g.tick())
	case 80:
		g.createCategory("Books", expense, g.createGroup("Hobbies", expense))
	case 90:
		g.renameGroup(g.group("Food"), "Food and drink")
	case 95:
		g.renameCategory(g.category("Cafes"), "Cafes and bars")
	case 100:
		g.moveCategory(g.category("Utilities"), expenseRoot)
	case 105:
		g.createOperation(g.account("Cash"), g.category("Old stuff"), gen.Units(15), g.tick())
	case 110:
		g.deleteCategory(g.category("Old stuff"))
	}
}

// randomAction follows the production dump's proportions of events.
func (g *generator) randomAction() {
	switch roll := g.rand.IntN(1000); {
	case roll < 520 || len(g.operations) == 0:
		g.createRandomOperation()
	case roll < 900:
		g.updateRandomOperation()
	case roll < 910:
		g.deleteOperation(g.randomOperation(), g.rand.IntN(2))
	case roll < 968:
		g.createRandomTransfer()
	case roll < 973 && len(g.transfers) > 0:
		g.updateTransferMoney(gen.Pick(g.rand, g.transfers))
	case roll < 990:
		g.assignBalance(gen.Pick(g.rand, g.accounts))
	default:
		g.createRandomOperation()
	}
}

func (g *generator) emit(eventType int, params any) {
	raw, err := json.Marshal(params)
	if err != nil {
		panic(fmt.Sprintf("mok: params of an event of type %d: %v", eventType, err))
	}
	g.rows = append(g.rows, Row{
		UID: int64(len(g.rows) + 1), Badge: 1 + g.rand.Int64N(1_999_999_999), Type: eventType, Params: string(raw),
	})
}

func (g *generator) expected(seed int64) gen.Expected {
	e := gen.Expected{
		Size: g.size.Name, Seed: seed, Rows: len(g.rows),
		// The two root groups are Core's own system categories
		Categories: len(g.groups) - 2 + len(g.categories),
		Operations: len(g.operations), Transfers: len(g.transfers),
	}
	for _, a := range g.created {
		balance := a.balance
		if a.archived {
			balance = 0
		} else if a.drift != 0 {
			e.Diagnostics++
		}
		e.Accounts = append(e.Accounts, gen.Account{
			UID: a.uid, Name: a.name, Currency: a.currency.alpha, Archived: a.archived, Balance: balance,
		})
	}
	return e
}
