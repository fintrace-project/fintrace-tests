package mok

import (
	"cmp"
	"slices"
	"time"

	"github.com/fintrace-project/fintrace-tests/dumpgen/internal/gen"
)

const dateLayout = "2006.01.02 15:04:05"

var notes = []string{"weekly shop", "with friends", "monthly", "refund pending", "birthday", "online order"}

func (g *generator) createAccount(name string, c currency, opening gen.Money) {
	// The highest live uid plus one, as the app numbers them, so a deleted account's uid is reused
	uid := int64(1)
	for _, a := range g.accounts {
		uid = max(uid, a.uid+1)
	}
	a := &account{uid: uid, name: name, currency: c, balance: opening}
	g.accounts = append(g.accounts, a)
	g.created = append(g.created, a)
	g.emit(typeAccountCreate, accountCreate{UID: uid, Name: name, Money: opening, Currency: c.numeric})
}

func (g *generator) deleteAccount(a *account) {
	g.accounts = remove(g.accounts, a)
	a.archived = true
	g.operations = slices.DeleteFunc(g.operations, func(o *operation) bool { return o.account == a.uid })
	for _, t := range g.transfers {
		if t.from == a.uid {
			t.from = orphaned
		}
		if t.to == a.uid {
			t.to = orphaned
		}
	}
	g.emit(typeAccountDelete, entityDelete{UID: a.uid})
}

func (g *generator) assignBalance(a *account) {
	if g.rand.IntN(2) == 0 {
		a.balance += gen.Money(g.rand.Int64N(4000) - 2000)
	}
	a.drift = 0
	g.emit(typeAccountUpdate, balanceAssignment{UID: a.uid, Money: a.balance})
}

func (g *generator) createGroup(name string, k kind) int64 {
	created := &group{uid: g.nextGroup, kind: k, name: name}
	g.nextGroup++
	g.groups = append(g.groups, created)
	root := g.groupByUID(k.root())
	root.items = append(root.items, item{uid: created.uid, isGroup: true})
	g.emit(typeGroupCreate, groupCreate{UID: created.uid, Name: name, OpType: k})
	return created.uid
}

func (g *generator) renameGroup(target *group, name string) {
	target.name = name
	g.emit(typeGroupUpdate, rename{UID: target.uid, Name: name})
}

func (g *generator) createCategory(name string, k kind, groupUID int64) {
	c := &category{uid: g.nextCategory, kind: k, name: name, group: groupUID}
	g.nextCategory++
	g.categories = append(g.categories, c)
	parent := g.groupByUID(groupUID)
	parent.items = append(parent.items, item{uid: c.uid})
	g.emit(typeCategoryCreate, categoryCreate{UID: c.uid, Name: name, OpType: k, Icon: "otherItem.png", GroupUID: groupUID})
}

func (g *generator) renameCategory(c *category, name string) {
	c.name = name
	g.emit(typeCategoryUpdate, rename{UID: c.uid, Name: name})
}

func (g *generator) moveCategory(c *category, target int64) {
	source, destination := g.groupByUID(c.group), g.groupByUID(target)
	from := slices.Index(source.items, item{uid: c.uid})
	source.items = slices.Delete(source.items, from, from+1)
	destination.items = slices.Insert(destination.items, 0, item{uid: c.uid})
	c.group = target
	g.emit(typeCategoryMove, categoryMove{UID: c.uid, GroupUID: source.uid, FromIndex: from, NewGroupUID: target})
}

// deleteCategory takes its operations with it and gives their money back.
func (g *generator) deleteCategory(c *category) {
	g.categories = remove(g.categories, c)
	parent := g.groupByUID(c.group)
	parent.items = slices.DeleteFunc(parent.items, func(i item) bool { return i == item{uid: c.uid} })
	g.operations = slices.DeleteFunc(g.operations, func(o *operation) bool {
		if o.category != c.uid {
			return false
		}
		g.accountByUID(o.account).balance -= c.kind.signed(o.money)
		return true
	})
	g.emit(typeCategoryDelete, gatedDelete{UID: c.uid, MoneyBack: 1})
}

func (g *generator) createRandomOperation() {
	k := expense
	if g.rand.IntN(100) < 12 {
		k = income
	}
	a := gen.Pick(g.rand, g.accounts)
	c := gen.Pick(g.rand, filter(g.categories, func(c *category) bool { return c.kind == k }))
	money := g.amount(k, a.currency)
	date := g.tick()
	if g.rand.IntN(20) == 0 {
		date = g.within(date.AddDate(0, 0, -1-g.rand.IntN(30)))
	}
	g.createOperation(a, c, money, date)
}

func (g *generator) createOperation(a *account, c *category, money gen.Money, date time.Time) {
	o := &operation{uid: g.nextOperation, kind: c.kind, account: a.uid, category: c.uid, money: money, date: date}
	g.nextOperation++
	g.operations = append(g.operations, o)
	a.balance += c.kind.signed(money)
	note := ""
	if g.rand.IntN(4) == 0 {
		note = gen.Pick(g.rand, notes)
	}
	g.emit(typeOperationCreate, operationCreate{
		UID: o.uid, CatUID: c.uid, AccUID: a.uid, Money: money, OpType: c.kind, Date: date.Format(dateLayout), Note: note,
	})
}

func (g *generator) updateRandomOperation() {
	o := g.randomOperation()
	switch roll := g.rand.IntN(100); {
	case roll < 30:
		g.redateOperation(o, g.rand.IntN(2) == 0)
	case roll < 55:
		g.emit(typeOperationUpdate, operationUpdate{UID: o.uid, Note: gen.Pick(g.rand, notes)})
	case roll < 75:
		g.recategorise(o)
	case roll < 85:
		g.updateOperationMoney(o, 1)
	case roll < 90:
		g.updateOperationMoney(o, 0)
	case roll < 97:
		g.moveOperation(o, 1)
	default:
		g.moveOperation(o, 0)
	}
}

// A gate of 1 carries an edit through to the balance; at 0 the balance stays and the operations drift from it.
func (g *generator) updateOperationMoney(o *operation, gate int) {
	a := g.accountByUID(o.account)
	money := o.money
	for money == o.money {
		money = g.amount(o.kind, a.currency)
	}
	a.apply(o.kind.signed(money-o.money), gate)
	o.money = money
	g.emit(typeOperationUpdate, operationUpdate{UID: o.uid, Money: &money, MoneyBack: &gate})
}

func (g *generator) moveOperation(o *operation, gate int) {
	target := gen.Pick(g.rand, filter(g.accounts, func(a *account) bool { return a.uid != o.account }))
	signed := o.kind.signed(o.money)
	g.accountByUID(o.account).apply(-signed, gate)
	target.apply(signed, gate)
	o.account = target.uid
	g.emit(typeOperationUpdate, operationUpdate{UID: o.uid, AccUID: target.uid, MoneyBack2: &gate})
}

func (g *generator) redateOperation(o *operation, backwards bool) {
	days := 1 + g.rand.IntN(30)
	if backwards {
		days = -days
	}
	o.date = g.within(o.date.AddDate(0, 0, days))
	g.emit(typeOperationUpdate, operationUpdate{UID: o.uid, Date: o.date.Format(dateLayout)})
}

func (g *generator) recategorise(o *operation) {
	target := gen.Pick(g.rand, filter(g.categories, func(c *category) bool { return c.kind == o.kind && c.uid != o.category }))
	o.category = target.uid
	g.emit(typeOperationUpdate, operationUpdate{UID: o.uid, CatUID: target.uid})
}

func (g *generator) deleteOperation(o *operation, gate int) {
	g.accountByUID(o.account).apply(-o.kind.signed(o.money), gate)
	// Uids only grow, so the slice is sorted by them; a scan here dominates an XL dump's time
	i, _ := slices.BinarySearchFunc(g.operations, o.uid, func(each *operation, uid int64) int { return cmp.Compare(each.uid, uid) })
	g.operations = slices.Delete(g.operations, i, i+1)
	g.emit(typeOperationDelete, gatedDelete{UID: o.uid, MoneyBack: gate})
}

func (a *account) apply(change gen.Money, gate int) {
	if gate == 1 {
		a.balance += change
	} else {
		a.drift -= change
	}
}

func (g *generator) createRandomTransfer() {
	from := gen.Pick(g.rand, g.accounts)
	to := gen.Pick(g.rand, filter(g.accounts, func(a *account) bool { return a != from }))
	g.createTransfer(from, to, g.transferAmount(from.currency))
}

func (g *generator) createTransfer(from, to *account, money gen.Money) *transfer {
	t := &transfer{uid: g.nextTransfer, from: from.uid, to: to.uid, money: money, moneyTo: convert(money, from.currency, to.currency)}
	g.nextTransfer++
	g.transfers = append(g.transfers, t)
	g.applyTransfer(t, 1)
	g.emit(typeTransferCreate, transferCreate{
		UID: t.uid, AccFrom: from.uid, AccTo: to.uid, Money: money, MoneyTo: t.moneyTo, Date: g.tick().Format(dateLayout),
	})
	return t
}

// updateTransferMoney restates moneyTo, which the vendor resets when an update leaves it out; only
// updateTransferNote does that.
func (g *generator) updateTransferMoney(t *transfer) {
	g.applyTransfer(t, -1)
	from, to := g.accountByUID(t.from), g.accountByUID(t.to)
	side := from
	if side == nil {
		side = to
	}
	money := t.money
	for money == t.money {
		money = g.transferAmount(side.currency)
	}
	t.money = money
	if t.moneyTo != nil && from != nil && to != nil {
		t.moneyTo = convert(money, from.currency, to.currency)
	}
	g.applyTransfer(t, 1)
	g.emit(typeTransferUpdate, transferUpdate{UID: t.uid, Money: &money, MoneyTo: t.moneyTo})
}

func (g *generator) updateTransferNote(t *transfer) {
	g.applyTransfer(t, -1)
	t.moneyTo = nil
	g.applyTransfer(t, 1)
	g.emit(typeTransferUpdate, transferUpdate{UID: t.uid, Note: gen.Pick(g.rand, notes)})
}

func (g *generator) repointSource(t *transfer, source *account) {
	g.applyTransfer(t, -1)
	t.from = source.uid
	g.applyTransfer(t, 1)
	g.emit(typeTransferUpdate, transferUpdate{UID: t.uid, MoneyTo: t.moneyTo, AccFrom: source.uid})
}

func (g *generator) deleteTransfer(t *transfer) {
	g.applyTransfer(t, -1)
	g.transfers = remove(g.transfers, t)
	g.emit(typeTransferDelete, entityDelete{UID: t.uid})
}

func (g *generator) applyTransfer(t *transfer, direction gen.Money) {
	received := t.money
	if t.moneyTo != nil {
		received = *t.moneyTo
	}
	if from := g.accountByUID(t.from); from != nil {
		from.balance -= t.money * direction
	}
	if to := g.accountByUID(t.to); to != nil {
		to.balance += received * direction
	}
}

func (g *generator) amount(k kind, c currency) gen.Money {
	whole := g.rand.IntN(2) == 0
	var m gen.Money
	switch {
	case k == expense && whole:
		m = gen.Units(1 + g.rand.Int64N(80))
	case k == expense:
		m = gen.Money(100 + g.rand.Int64N(7900))
	case whole:
		m = gen.Units(50 + g.rand.Int64N(450))
	default:
		m = gen.Money(5000 + g.rand.Int64N(45000))
	}
	return m * gen.Money(c.scale)
}

func (g *generator) transferAmount(c currency) gen.Money {
	return gen.Units((50 + 10*g.rand.Int64N(30)) * c.scale)
}

// convert answers nil within one currency, where the source writes no moneyTo.
func convert(m gen.Money, from, to currency) *gen.Money {
	if from == to {
		return nil
	}
	converted := gen.Money((int64(m)*to.perEuro + from.perEuro/2) / from.perEuro)
	return &converted
}

func (g *generator) randomOperation() *operation {
	return gen.Pick(g.rand, g.operations)
}

func (g *generator) tick() time.Time {
	g.clock = g.clock.Add(time.Duration(5+g.rand.IntN(56)) * g.size.Step)
	return g.clock
}

// within moves a date outside the dump's period to its nearest day, keeping the time.
func (g *generator) within(date time.Time) time.Time {
	midnight := date.Truncate(24 * time.Hour)
	switch {
	case midnight.Before(g.size.Start):
		return g.size.Start.Add(date.Sub(midnight))
	case midnight.After(g.size.End):
		return g.size.End.Add(date.Sub(midnight))
	default:
		return date
	}
}
