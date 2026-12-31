package core

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/fintrace-project/fintrace-tests/smoke/internal/apiclient"
	"github.com/fintrace-project/fintrace-tests/smoke/internal/suite"
	"github.com/google/uuid"
)

const api = "/api/v1"

type workspace struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Status  string `json:"status"`
	Version int64  `json:"version"`
}

type entity struct {
	ID string `json:"id"`
}

type userID struct {
	UserID string `json:"userId"`
}

type profile struct {
	ID       string `json:"id"`
	Username string `json:"username"`
}

type category struct {
	ID         string  `json:"id"`
	SystemCode *string `json:"systemCode"`
}

type treeCategory struct {
	ID       string `json:"id"`
	ParentID string `json:"parentId"`
	Name     string `json:"name"`
	Icon     string `json:"icon"`
}

type treeNode struct {
	Category treeCategory `json:"category"`
	Children []treeNode   `json:"children"`
}

type transfer struct {
	ID     string `json:"id"`
	Source struct {
		OperationID string `json:"operationId"`
	} `json:"source"`
}

type anchor struct {
	ID         string   `json:"id"`
	OccurredAt string   `json:"occurredAt"`
	Difference *float64 `json:"difference"`
}

type balance struct {
	AccountID string   `json:"accountId"`
	Balance   float64  `json:"balance"`
	Change    *float64 `json:"change"`
}

type accountBalances struct {
	AsOf     string    `json:"asOf"`
	Balances []balance `json:"balances"`
}

type balanceSeries struct {
	From    string `json:"from"`
	To      string `json:"to"`
	Buckets []struct {
		Start   string `json:"start"`
		Balance struct {
			ByCurrency []struct {
				Currency string  `json:"currency"`
				Total    float64 `json:"total"`
			} `json:"byCurrency"`
		} `json:"balance"`
	} `json:"buckets"`
}

type amounts struct {
	ByCurrency []struct {
		Currency string   `json:"currency"`
		Total    float64  `json:"total"`
		Ratio    *float64 `json:"ratio"`
	} `json:"byCurrency"`
}

type counts []struct {
	Currency string `json:"currency"`
	Count    int64  `json:"count"`
}

type ratios []struct {
	Currency string  `json:"currency"`
	Ratio    float64 `json:"ratio"`
}

type cashflow struct {
	From    string `json:"from"`
	To      string `json:"to"`
	Buckets []struct {
		Start             string   `json:"start"`
		Income            amounts  `json:"income"`
		Expense           amounts  `json:"expense"`
		Net               amounts  `json:"net"`
		Count             counts   `json:"count"`
		NetRatio          ratios   `json:"netRatio"`
		ConvertedNetRatio *float64 `json:"convertedNetRatio"`
	} `json:"buckets"`
	Totals struct {
		Expense               amounts  `json:"expense"`
		Count                 counts   `json:"count"`
		ExpenseRatio          ratios   `json:"expenseRatio"`
		NetRatio              ratios   `json:"netRatio"`
		ConvertedExpenseRatio *float64 `json:"convertedExpenseRatio"`
		ConvertedNetRatio     *float64 `json:"convertedNetRatio"`
	} `json:"totals"`
}

type categoryTotals struct {
	Kind string `json:"kind"`
	Rows []struct {
		CategoryID string  `json:"categoryId"`
		ParentID   *string `json:"parentId"`
		SelfTotal  amounts `json:"selfTotal"`
		Total      amounts `json:"total"`
	} `json:"rows"`
}

type weekdays struct {
	From     string `json:"from"`
	To       string `json:"to"`
	Weekdays []struct {
		Weekday string  `json:"weekday"`
		Days    int     `json:"days"`
		Average amounts `json:"average"`
	} `json:"weekdays"`
	PerDay amounts `json:"perDay"`
	Day    *struct {
		Weekday string  `json:"weekday"`
		Expense amounts `json:"expense"`
	} `json:"day"`
}

type topCategories struct {
	Kind  string  `json:"kind"`
	Total amounts `json:"total"`
	Rows  []struct {
		CategoryID string  `json:"categoryId"`
		Total      amounts `json:"total"`
	} `json:"rows"`
	Other amounts `json:"other"`
}

// A currency's figure, or "missing" so a report names the absence rather than a zero it never received
func figure(a amounts, currency string) any {
	for _, each := range a.ByCurrency {
		if each.Currency == currency {
			return each.Total
		}
	}
	return "missing"
}

func countOf(c counts, currency string) any {
	for _, each := range c {
		if each.Currency == currency {
			return each.Count
		}
	}
	return "missing"
}

type currencyTotals struct {
	AsOf   string `json:"asOf"`
	Totals struct {
		ByCurrency []struct {
			Currency    string   `json:"currency"`
			Total       float64  `json:"total"`
			Change      *float64 `json:"change"`
			ChangeRatio *float64 `json:"changeRatio"`
		} `json:"byCurrency"`
		Converted json.RawMessage `json:"converted"`
	} `json:"totals"`
}

type wholeList[T any] struct {
	Items []T             `json:"items"`
	Page  json.RawMessage `json:"page"`
}

type feedItem struct {
	Type   string `json:"type"`
	Cursor string `json:"cursor"`
	Side   string `json:"side"`
}

type feedPage struct {
	Items []feedItem `json:"items"`
	Page  struct {
		Older *string `json:"older"`
		Newer *string `json:"newer"`
	} `json:"page"`
}

type problem struct {
	Code    string `json:"code"`
	TraceID string `json:"traceId"`
	Errors  []struct {
		Field string `json:"field"`
	} `json:"errors"`
}

type run struct {
	suite.Target
	ctx     context.Context
	last    apiclient.Response
	created []string
	deleted map[string]bool
}

// Run walks the data path (sections 1-10) and a workspace's whole lifecycle (section 11). Every
// workspace it creates is deleted before it returns, whether or not the checks passed.
func Run(ctx context.Context, t suite.Target) {
	r := &run{Target: t, ctx: ctx, deleted: map[string]bool{}}
	defer r.cleanUp()

	r.authentication()
	ws := r.createWorkspace()
	cash, card := r.accounts(ws)
	food := r.category(ws)
	r.operation(ws, cash, food)
	r.transfer(ws, cash, card, food)
	r.anchor(ws, card)
	r.balances(ws, cash, card)
	r.categoryCashflow(ws, cash, food)
	r.categoryTotals(ws, food)
	r.topCategories(ws, food)
	r.weekdays(ws)
	r.replay(ws, cash)
	r.recorder(ws)
	r.feeds(ws, cash, card, food)
	r.lifecycle()
	r.offsets()
	r.travel()
	r.names()
	r.planned()
	r.offline()
	r.ratios()

	r.Report.Section("18. Clean up")
	r.code(r.deleteWorkspace(ws, r.versionOf(ws)), 204, "the data workspace is deleted too")
}

func (r *run) authentication() {
	r.Report.Section("0. Authentication and the caller")
	r.code(r.Client.Anonymous().Do(r.ctx, http.MethodGet, api+"/workspaces", nil), 401, "no token")
	r.code(r.Client.WithToken("not.a.token").Do(r.ctx, http.MethodGet, api+"/workspaces", nil), 401, "a forged token")
	r.dbCheck("the V0004 stub user is gone (V0012)", int64(0),
		"SELECT count(*) FROM t_users WHERE external_id = 'stub:testuser'")

	r.code(r.call(http.MethodGet, "/users/current/id", nil), 200, "the caller's id resolved")
	id := decode[userID](r).UserID
	r.dbCheck("it is the id of the token's t_users row", id,
		"SELECT id::text FROM t_users WHERE external_id = $1", r.Token.Subject)
	r.code(r.call(http.MethodGet, "/users/current", nil), 200, "the caller's profile read")
	p := decode[profile](r)
	r.check("the profile names the same user", p.ID, id)
	r.check("its username is the token's preferred_username", p.Username, r.Token.PreferredUsername)
	r.dbCheck("a username holds Keycloak's 255 characters", true,
		`SELECT character_maximum_length = 255 FROM information_schema.columns
		 WHERE table_name = 't_users' AND column_name = 'username'`)

	r.code(r.call(http.MethodGet, "/unknown", nil), 404, "an unknown route is told from a missing record")
	r.problem("ROUTE_NOT_FOUND")
}

func (r *run) createWorkspace() string {
	r.Report.Section("1. Create workspace")
	r.code(r.call(http.MethodPost, "/workspaces", map[string]any{"workspaceName": "smoke", "defaultCurrency": "EUR"}),
		201, "workspace created")
	w := decode[workspace](r)
	r.track(w.ID)
	r.check("starts NEW", w.Status, "NEW")
	r.dbCheck("caller's user created on first request, named from preferred_username", r.Token.PreferredUsername,
		"SELECT username FROM t_users WHERE external_id = $1", r.Token.Subject)

	// ZZZ passes the request's pattern, so only Core's validation service refuses it.
	r.code(r.call(http.MethodPost, "/workspaces", map[string]any{"workspaceName": "smoke-refused", "defaultCurrency": "ZZZ"}),
		400, "an unknown currency is refused")
	r.problem("VALIDATION_FAILED")
	p := decode[problem](r)
	r.check("the refusal names the field", len(p.Errors) > 0 && p.Errors[0].Field == "defaultCurrency", true)
	return w.ID
}

func (r *run) accounts(ws string) (cash, card string) {
	r.Report.Section("2. Accounts: cash with an initial balance of 100, card without")
	r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/accounts", account("cash", 100.00)), 201, "cash created")
	cash = decode[entity](r).ID
	r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/accounts", account("card", nil)), 201, "card created")
	card = decode[entity](r).ID
	r.check("first command activated the workspace", r.statusOf(ws), "ACTIVE")
	// The operation and transfer must come after cash's initial-balance anchor.
	r.pause()
	return cash, card
}

func (r *run) category(ws string) string {
	r.Report.Section("3. Category under the expense root")
	r.code(r.call(http.MethodGet, "/workspaces/"+ws+"/categories?includeArchived=false", nil), 200, "categories listed")
	categories := decode[wholeList[category]](r)
	r.check("the list answers whole, with no page", categories.Page == nil, true)
	var root string
	for _, c := range categories.Items {
		if c.SystemCode != nil && *c.SystemCode == "EXPENSE_ROOT" {
			root = c.ID
		}
	}
	r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/categories",
		map[string]any{"name": "food", "parentId": root, "icon": nil}), 201, "category created")
	food := decode[entity](r).ID
	r.icons()
	r.categoryTree()
	return food
}

func (r *run) icons() {
	r.Report.Note("the icon set")
	r.code(r.call(http.MethodGet, "/icons", nil), 200, "icons listed")
	icons := decode[wholeList[struct {
		Name string `json:"name"`
	}]](r)
	held := false
	for _, i := range icons.Items {
		held = held || i.Name == "icon.general.income"
	}
	r.check("the set holds the income seed's icon", held, true)
}

// In a workspace of its own, so the tree is what activates it
func (r *run) categoryTree() {
	r.Report.Note("a category tree in a fresh workspace")
	r.code(r.call(http.MethodPost, "/workspaces", map[string]any{"workspaceName": "smoke-tree", "defaultCurrency": "EUR"}),
		201, "workspace created")
	ws := decode[workspace](r).ID
	r.track(ws)
	r.call(http.MethodGet, "/workspaces/"+ws+"/categories", nil)
	var root string
	for _, c := range decode[wholeList[category]](r).Items {
		if c.SystemCode != nil && *c.SystemCode == "EXPENSE_ROOT" {
			root = c.ID
		}
	}

	r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/categories", map[string]any{
		"name": "food", "parentId": root, "icon": "icon.no.such",
	}), 400, "an icon outside the set is refused")
	r.problem("VALIDATION_FAILED")
	p := decode[problem](r)
	r.check("the refusal names the field", len(p.Errors) > 0 && p.Errors[0].Field == "icon", true)

	r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/categories/tree", map[string]any{"nodes": []any{
		map[string]any{"parentId": root, "name": "food", "icon": "icon.food.groceries", "children": []any{
			map[string]any{"name": "cafe", "icon": "icon.food.cafe"},
			map[string]any{"name": "shop"},
		}},
	}}), 201, "a two-level tree created")
	tree := decode[wholeList[treeNode]](r).Items
	if !r.Report.Equal("the answer is the tree, one top-level node with two children",
		len(tree) == 1 && len(tree[0].Children) == 2, true, r.last.Body) {
		return
	}
	r.check("its top node sits under the root", tree[0].Category.ParentID, root)
	r.check("its children sit under it", tree[0].Children[1].Category.ParentID, tree[0].Category.ID)
	r.check("the tree activated the workspace", r.statusOf(ws), "ACTIVE")

	r.code(r.call(http.MethodGet, "/workspaces/"+ws+"/categories/"+tree[0].Children[0].Category.ID, nil),
		200, "a child read back")
	r.check("  it is the one created, under its parent", decode[treeCategory](r),
		treeCategory{tree[0].Children[0].Category.ID, tree[0].Category.ID, "cafe", "icon.food.cafe"})
	r.dbCheck("the tree's three categories are stored at one moment", int64(1),
		"SELECT count(DISTINCT recorded_at) FROM t_categories WHERE workspace_id = $1 AND system_code IS NULL", ws)
}

func (r *run) operation(ws, cash, food string) {
	r.Report.Section("4. Operation: 12.50 expense from cash")
	r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/operations", map[string]any{
		"amount": 12.50, "occurredAt": r.now(), "kind": "EXPENSE",
		"accountId": cash, "categoryId": food, "comment": "lunch",
	}), 201, "operation created")
	op := decode[entity](r).ID
	r.code(r.call(http.MethodGet, "/workspaces/"+ws+"/operations/"+op, nil), 200, "operation read back")
}

func (r *run) transfer(ws, cash, card, food string) {
	r.Report.Section("5. Transfer: 30 from cash to card")
	r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/transfers", map[string]any{
		"occurredAt": r.now(),
		"source":     map[string]any{"accountId": cash, "amount": 30},
		"target":     map[string]any{"accountId": card, "amount": 30},
		"comment":    "to card",
	}), 201, "transfer created")
	tr := decode[transfer](r).ID
	r.code(r.call(http.MethodGet, "/workspaces/"+ws+"/transfers/"+tr, nil), 200, "transfer read back")
	leg := decode[transfer](r).Source.OperationID
	r.code(r.call(http.MethodPut, "/workspaces/"+ws+"/operations/"+leg, map[string]any{
		"amount": 1, "occurredAt": r.now(), "kind": "EXPENSE",
		"accountId": cash, "categoryId": food, "comment": nil,
	}), 409, "a transfer leg refuses PUT through /operations")
	r.problem("TRANSFER_VIA_OPERATIONS")
	r.pause()
}

func (r *run) anchor(ws, card string) {
	r.Report.Section("6. Balance anchor on card: 30")
	r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/accounts/"+card+"/balance-anchors", map[string]any{"value": 30}),
		201, "anchor created")
	// Measured against the 30 transferred in before it, not answered null as an opening anchor would be (§4.6)
	difference := decode[anchor](r).Difference
	r.check("card's first anchor is measured against the transfer before it", difference != nil && *difference == 0, true)
	r.code(r.call(http.MethodGet, "/workspaces/"+ws+"/accounts/"+card+"/balance-anchors", nil), 200, "card's anchors listed")
	anchors := decode[wholeList[anchor]](r)
	r.check("the list holds the one anchor", len(anchors.Items), 1)
	r.check("the list answers whole, with no page", anchors.Page == nil, true)
}

func (r *run) balances(ws, cash, card string) {
	r.Report.Section("7. Balances")
	r.code(r.call(http.MethodGet, "/workspaces/"+ws+"/statistics/balances/accounts", nil), 200, "balances read")
	b := decode[accountBalances](r).Balances
	r.check("cash = 100 - 12.50 - 30", balanceOf(b, cash), 57.5)
	r.check("card = 30", balanceOf(b, card), 30.0)
	r.check("no account's change without since", changeOf(b, cash), nil)
	r.code(r.call(http.MethodGet, "/workspaces/"+ws+"/statistics/balances/accounts?since=2000-01-01", nil), 200,
		"balances read since a date")
	b = decode[accountBalances](r).Balances
	r.check("cash change = its balance, from zero", changeOf(b, cash), 57.5)
	r.check("card change = its balance, from zero", changeOf(b, card), 30.0)
	r.code(r.call(http.MethodGet, "/workspaces/"+ws+"/statistics/balances/accounts?asOf=2000-01-01&since=2000-01-02", nil),
		400, "since after asOf is refused for accounts")
	r.problem("VALIDATION_FAILED")

	r.Report.Note("totals per currency")
	r.code(r.call(http.MethodGet, "/workspaces/"+ws+"/statistics/balances/currencies", nil), 200, "currency totals read")
	t := decode[currencyTotals](r)
	r.check("one currency, the accounts' EUR", len(t.Totals.ByCurrency), 1)
	if len(t.Totals.ByCurrency) == 1 {
		r.check("EUR = cash + card", t.Totals.ByCurrency[0].Total, 87.5)
	}
	// An EUR-only workspace converts into its own EUR, needing no rate; S's currencies are the BFF suite's.
	var converted struct {
		Currency string  `json:"currency"`
		Total    float64 `json:"total"`
	}
	r.check("converted is readable", json.Unmarshal(t.Totals.Converted, &converted), nil)
	r.check("converted into the workspace's EUR", converted.Currency, "EUR")
	r.check("converted EUR = cash + card", converted.Total, 87.5)

	// Before the workspace existed: the date is echoed, and EUR is listed at zero rather than dropped.
	r.code(r.call(http.MethodGet, "/workspaces/"+ws+"/statistics/balances/currencies?asOf=2000-01-01", nil), 200,
		"currency totals read for a past date")
	past := decode[currencyTotals](r)
	r.check("asOf is echoed", past.AsOf, "2000-01-01")
	r.check("EUR listed at zero", len(past.Totals.ByCurrency) == 1 && past.Totals.ByCurrency[0].Total == 0, true)

	r.Report.Note("change since a date")
	r.check("no change without since", len(t.Totals.ByCurrency) == 1 && t.Totals.ByCurrency[0].Change == nil, true)
	r.code(r.call(http.MethodGet, "/workspaces/"+ws+"/statistics/balances/currencies?since=2000-01-01", nil), 200,
		"currency totals read since a date")
	since := decode[currencyTotals](r)
	if len(since.Totals.ByCurrency) == 1 {
		eur := since.Totals.ByCurrency[0]
		r.check("EUR change = cash + card, from zero", eur.Change != nil && *eur.Change == 87.5, true)
		r.check("no ratio from a zero start", eur.ChangeRatio == nil, true)
	}
	var convertedSince struct {
		Change *float64 `json:"change"`
	}
	r.check("converted is readable", json.Unmarshal(since.Totals.Converted, &convertedSince), nil)
	r.check("converted EUR change = cash + card", convertedSince.Change != nil && *convertedSince.Change == 87.5, true)
	r.code(r.call(http.MethodGet, "/workspaces/"+ws+"/statistics/balances/currencies?asOf=2000-01-01&since=2000-01-02", nil),
		400, "since after asOf is refused")
	r.problem("VALIDATION_FAILED")

	// Everything happened this month, so the series starts and ends in it: one bucket, today's balance
	r.Report.Note("balance over time")
	r.code(r.call(http.MethodGet, "/workspaces/"+ws+"/statistics/balances/series?granularity=MONTH", nil), 200,
		"monthly series read")
	s := decode[balanceSeries](r)
	month := time.Now().In(r.Zone).Format("2006-01") + "-01"
	r.check("from widened to this month's first day", s.From, month)
	r.check("one bucket, this month's", len(s.Buckets) == 1 && s.Buckets[0].Start == month, true)
	if len(s.Buckets) == 1 && len(s.Buckets[0].Balance.ByCurrency) == 1 {
		r.check("its EUR balance = cash + card", s.Buckets[0].Balance.ByCurrency[0].Total, 87.5)
	}
	r.code(r.call(http.MethodGet, "/workspaces/"+ws+"/statistics/balances/series?granularity=MONTH&from=2026-03-01&to=2026-01-01", nil),
		400, "a series with from after to is refused")
	r.problem("VALIDATION_FAILED")

	// Of the four writes, only the 12.50 expense is cashflow: the opening balance and the card's are anchors, and
	// the 30 to the card is a transfer
	r.Report.Note("cashflow")
	r.code(r.call(http.MethodGet, "/workspaces/"+ws+"/statistics/cashflow?granularity=MONTH", nil), 200,
		"monthly cashflow read")
	c := decode[cashflow](r)
	r.check("from widened to this month's first day", c.From, month)
	r.check("one bucket, this month's", len(c.Buckets) == 1 && c.Buckets[0].Start == month, true)
	if len(c.Buckets) == 1 {
		b := c.Buckets[0]
		r.check("EUR expense = the lunch alone", figure(b.Expense, "EUR"), 12.5)
		r.check("no income: the anchors and the transfer are no cashflow", figure(b.Income, "EUR"), 0.0)
		r.check("EUR net = −12.50", figure(b.Net, "EUR"), -12.5)
		r.check("one operation counted, the transfer's legs not", countOf(b.Count, "EUR"), int64(1))
	}
	r.check("the period's EUR expense = 12.50", figure(c.Totals.Expense, "EUR"), 12.5)
	r.check("the period's EUR count = 1", countOf(c.Totals.Count, "EUR"), int64(1))

	// For one account a transfer is its own income or expense: the 30 left cash and reached card (§11.4)
	r.Report.Note("cashflow with one account's transfers")
	flow := "/workspaces/" + ws + "/statistics/cashflow?granularity=MONTH&includeTransfers=true"
	r.code(r.call(http.MethodGet, flow+"&accountIds="+cash, nil), 200, "cash's cashflow read with its transfers")
	c = decode[cashflow](r)
	r.check("one bucket, this month's", len(c.Buckets) == 1 && c.Buckets[0].Start == month, true)
	if len(c.Buckets) == 1 {
		b := c.Buckets[0]
		r.check("cash's EUR expense = the lunch + the 30 out", figure(b.Expense, "EUR"), 42.5)
		r.check("the lunch and the outgoing leg counted", countOf(b.Count, "EUR"), int64(2))
	}
	r.code(r.call(http.MethodGet, flow+"&accountIds="+card, nil), 200, "card's cashflow read with its transfers")
	c = decode[cashflow](r)
	r.check("one bucket, this month's", len(c.Buckets) == 1 && c.Buckets[0].Start == month, true)
	if len(c.Buckets) == 1 {
		b := c.Buckets[0]
		r.check("card's EUR income = the 30 in", figure(b.Income, "EUR"), 30.0)
		r.check("the incoming leg counted, the anchor not", countOf(b.Count, "EUR"), int64(1))
	}
	r.code(r.call(http.MethodGet, flow, nil), 400, "transfers without an account are refused")
	r.problem("VALIDATION_FAILED")
	r.code(r.call(http.MethodGet, flow+"&accountIds="+cash+"&accountIds="+card, nil), 400,
		"transfers across two accounts are refused")
	r.problem("VALIDATION_FAILED")
}

// By category, as a filtered feed's day headers ask (§10.5): food has the lunch alone, and a category leaves the
// transfer out even where cash's transfers are asked for
func (r *run) categoryCashflow(ws, cash, food string) {
	r.Report.Note("cashflow by category")
	flow := "/workspaces/" + ws + "/statistics/cashflow?granularity=MONTH"
	r.code(r.call(http.MethodGet, flow+"&includeTransfers=true&accountIds="+cash+"&categoryIds="+food, nil), 200,
		"food's cashflow read")
	c := decode[cashflow](r)
	r.check("food's EUR expense = the lunch alone", figure(c.Totals.Expense, "EUR"), 12.5)
	r.check("one operation counted, the transfer's leg not", countOf(c.Totals.Count, "EUR"), int64(1))
	r.code(r.call(http.MethodGet, flow+"&categoryIds=00000000-0000-0000-0000-000000000000", nil), 400,
		"a category not in this workspace is refused")
	r.problem("VALIDATION_FAILED")
}

// The lunch is the one expense, booked to food and rolled up into the expense root; the anchors and the transfer are
// in no category's total
func (r *run) categoryTotals(ws, food string) {
	r.Report.Note("totals per category")
	path := "/workspaces/" + ws + "/statistics/categories/totals"
	r.code(r.call(http.MethodGet, path+"?kind=EXPENSE", nil), 200, "expense totals per category read")
	t := decode[categoryTotals](r)
	r.check("kind is echoed", t.Kind, "EXPENSE")
	r.check("two rows, the root's and food's: an empty branch is left out", len(t.Rows), 2)
	for _, row := range t.Rows {
		if row.CategoryID == food {
			r.check("food's own EUR = the lunch alone", figure(row.SelfTotal, "EUR"), 12.5)
			r.check("food's EUR total = the lunch alone", figure(row.Total, "EUR"), 12.5)
		} else {
			r.check("the root has nothing of its own", len(row.SelfTotal.ByCurrency), 0)
			r.check("the root's EUR total rolls the lunch up", figure(row.Total, "EUR"), 12.5)
		}
	}
	r.code(r.call(http.MethodGet, path+"?kind=EXPENSE&currency=USD", nil), 200, "a currency no account holds read")
	r.check("no USD account: no rows", len(decode[categoryTotals](r).Rows), 0)
	r.code(r.call(http.MethodGet, path+"?kind=EXPENSE&currency=euro", nil), 400, "a malformed currency is refused")
	r.code(r.call(http.MethodGet, path+"?kind=INCOME", nil), 200, "income totals per category read")
	r.check("no income: the anchors and the transfer are in no category", len(decode[categoryTotals](r).Rows), 0)
	r.code(r.call(http.MethodGet, path+"?kind=TRANSFER", nil), 400, "kind TRANSFER is refused")
}

// The month card's breakdown: food is the expense root's only child with money, so it is the one row, the empty
// Others is no row and other is left empty
func (r *run) topCategories(ws, food string) {
	r.Report.Note("top categories")
	path := "/workspaces/" + ws + "/statistics/categories/top"
	r.code(r.call(http.MethodGet, path+"?kind=EXPENSE&currency=EUR&limit=1", nil), 200, "top expense categories read")
	t := decode[topCategories](r)
	r.check("kind is echoed", t.Kind, "EXPENSE")
	r.check("the branch's EUR total = the lunch alone", figure(t.Total, "EUR"), 12.5)
	r.check("one row, food's", len(t.Rows) == 1 && t.Rows[0].CategoryID == food, true)
	if len(t.Rows) == 1 {
		r.check("food's EUR total = the lunch alone", figure(t.Rows[0].Total, "EUR"), 12.5)
	}
	r.check("nothing left for other", len(t.Other.ByCurrency), 0)

	r.code(r.call(http.MethodGet, path+"?kind=EXPENSE&currency=USD&limit=1", nil), 200, "a currency no account holds read")
	empty := decode[topCategories](r)
	r.check("no USD account: an empty total, no rows", len(empty.Total.ByCurrency) == 0 && len(empty.Rows) == 0, true)
	r.code(r.call(http.MethodGet, path+"?kind=EXPENSE&currency=EUR&limit=0", nil), 400, "a limit of 0 is refused")
	r.problem("VALIDATION_FAILED")
	r.code(r.call(http.MethodGet, path+"?kind=EXPENSE&currency=EUR&limit=101", nil), 400, "a limit over 100 is refused")
	r.code(r.call(http.MethodGet, path+"?kind=EXPENSE&limit=1", nil), 200, "top expense categories read in every currency")
	all := decode[topCategories](r)
	r.check("every currency: the EUR total = the lunch alone", figure(all.Total, "EUR"), 12.5)
	r.check("every currency: one row, food's", len(all.Rows) == 1 && all.Rows[0].CategoryID == food, true)
}

// Today's lunch is the one expense, and today the period's one day: its weekday averages the lunch at the mean, every
// other weekday has no day in it
func (r *run) weekdays(ws string) {
	r.Report.Note("spending by weekday")
	path := "/workspaces/" + ws + "/statistics/weekdays"
	now := time.Now().In(r.Zone)
	today := now.Format("2006-01-02")
	todayAt := (int(now.Weekday()) + 6) % 7 // Monday first

	r.code(r.call(http.MethodGet, path+"?day="+today, nil), 200, "spending by weekday read")
	w := decode[weekdays](r)
	r.check("from starts at the lunch, today", w.From, today)
	r.check("to is today", w.To, today)
	r.check("seven rows, Monday first", len(w.Weekdays) == 7 && w.Weekdays[0].Weekday == "MONDAY", true)
	if len(w.Weekdays) == 7 {
		row := w.Weekdays[todayAt]
		r.check("today's weekday has one day", row.Days, 1)
		r.check("its EUR average = the lunch alone", figure(row.Average, "EUR"), 12.5)
		r.check("its EUR ratio to the mean = 1", ratioOf(row.Average, "EUR"), 1.0)
		r.check("the next weekday has no day", w.Weekdays[(todayAt+1)%7].Days, 0)
	}
	r.check("the EUR daily mean = the lunch over the one day", figure(w.PerDay, "EUR"), 12.5)
	r.check("the daily mean carries no ratio", ratioOf(w.PerDay, "EUR"), "missing")
	r.check("today is answered as the day", w.Day != nil, true)
	if w.Day != nil {
		r.check("the day's EUR spending = the lunch", figure(w.Day.Expense, "EUR"), 12.5)
		r.check("the day against its weekday's average = 1", ratioOf(w.Day.Expense, "EUR"), 1.0)
	}

	tomorrow := now.AddDate(0, 0, 1).Format("2006-01-02")
	r.code(r.call(http.MethodGet, path+"?day="+tomorrow, nil), 400, "a day after today is refused")
	r.problem("VALIDATION_FAILED")
	r.code(r.call(http.MethodGet, path+"?from=2026-03-01&to=2026-01-01", nil), 400, "from after to is refused")
}

func ratioOf(a amounts, currency string) any {
	for _, each := range a.ByCurrency {
		if each.Currency == currency && each.Ratio != nil {
			return *each.Ratio
		}
	}
	return "missing"
}

func (r *run) replay(ws, cash string) {
	r.Report.Section("8. Replay")
	admin := r.Token.HasRole("fintrace:admin")
	want := 403
	if admin {
		want = 200
	}
	r.code(r.Client.Do(r.ctx, http.MethodPost, "/admin"+api+"/workspaces/"+ws+"/replay", nil), want,
		fmt.Sprintf("replay (token has fintrace:admin: %t)", admin))
	r.call(http.MethodGet, "/workspaces/"+ws+"/statistics/balances/accounts", nil)
	r.check("cash unchanged after the replay attempt", balanceOf(decode[accountBalances](r).Balances, cash), 57.5)
}

func (r *run) recorder(ws string) {
	r.Report.Section("9. Events record the caller")
	r.dbCheck("one recorder across the workspace's events", int64(1),
		"SELECT count(DISTINCT recorded_by) FROM t_events WHERE workspace_id = $1", ws)
	r.dbCheck("and it is the token's user", true,
		`SELECT bool_and(e.recorded_by = u.id) FROM t_events e, t_users u
		 WHERE e.workspace_id = $1 AND u.external_id = $2`, ws, r.Token.Subject)
	if r.DB != nil {
		if n, err := r.DB.Value(r.ctx, "SELECT count(*) FROM t_events WHERE workspace_id = $1", ws); err == nil {
			r.Report.Info("events in the workspace: %v", n)
		}
	}
}

func (r *run) feeds(ws, cash, card, food string) {
	r.Report.Section("10. Feeds")
	feed := "/workspaces/" + ws + "/feed"
	cashFeed := "/workspaces/" + ws + "/accounts/" + cash + "/feed"
	cardFeed := "/workspaces/" + ws + "/accounts/" + card + "/feed"

	r.code(r.call(http.MethodGet, feed, nil), 200, "the workspace's feed")
	r.check("the operation and the transfer, one item each", kinds(decode[feedPage](r)), "OPERATION,TRANSFER")
	r.code(r.call(http.MethodGet, cashFeed, nil), 200, "cash's feed")
	page := decode[feedPage](r)
	r.check("cash: its anchor, the operation and the transfer", kinds(page), "BALANCE_ANCHOR,OPERATION,TRANSFER")
	r.check("cash is the transfer's source", sideOf(page), "SOURCE")
	r.code(r.call(http.MethodGet, cardFeed, nil), 200, "card's feed")
	page = decode[feedPage](r)
	r.check("card: its anchor and the transfer, a zero difference being no item", kinds(page), "BALANCE_ANCHOR,TRANSFER")
	r.check("card is the transfer's target", sideOf(page), "TARGET")
	r.code(r.call(http.MethodGet, feed+"?kinds=BALANCE_ANCHOR", nil), 400, "a kind the workspace's feed never has is refused")
	r.code(r.call(http.MethodGet, feed+"?accountIds="+card, nil), 200, "the workspace's feed for card")
	r.check("card: only the transfer touching it", kinds(decode[feedPage](r)), "TRANSFER")
	r.code(r.call(http.MethodGet, feed+"?categoryIds="+food, nil), 200, "the workspace's feed for food")
	r.check("food: only the lunch, never a transfer", kinds(decode[feedPage](r)), "OPERATION")
	r.code(r.call(http.MethodGet, feed+"?categoryIds=00000000-0000-0000-0000-000000000000", nil), 400,
		"a category not in this workspace is refused")
	r.problem("VALIDATION_FAILED")

	r.walk("the workspace's feed", feed)
	r.walk("cash's feed", cashFeed)

	for label, f := range map[string]string{"the workspace's feed": feed, "cash's feed": cashFeed} {
		r.code(r.call(http.MethodGet, f+"?size=1000", nil), 200, label+": a page of 1000 is allowed")
		r.code(r.call(http.MethodGet, f+"?size=1001", nil), 400, label+": 1001 is refused")
		r.problem("VALIDATION_FAILED")
	}
}

// walk pages one item older and back, so a cursor is proved by the request it comes back in.
func (r *run) walk(label, feed string) {
	r.code(r.call(http.MethodGet, feed+"?size=1", nil), 200, label+": a page of one")
	first := decode[feedPage](r)
	r.check(label+": one item", len(first.Items), 1)
	r.check(label+": nothing newer than the first page", first.Page.Newer == nil, true)
	if first.Page.Older == nil {
		r.check(label+": a cursor to older items", "none", "one")
		return
	}
	r.code(r.call(http.MethodGet, feed+"?size=1&older="+*first.Page.Older, nil), 200, label+": the next page")
	second := decode[feedPage](r)
	r.check(label+": another item", cursorOf(second) != cursorOf(first), true)
	if second.Page.Newer == nil {
		r.check(label+": a cursor back to newer items", "none", "one")
		return
	}
	r.code(r.call(http.MethodGet, feed+"?size=1&newer="+*second.Page.Newer, nil), 200, label+": back again")
	r.check(label+": the first item again", cursorOf(decode[feedPage](r)), cursorOf(first))
}

func kinds(p feedPage) string {
	var found []string
	for _, item := range p.Items {
		found = append(found, item.Type)
	}
	slices.Sort(found)
	return strings.Join(found, ",")
}

func sideOf(p feedPage) string {
	for _, item := range p.Items {
		if item.Type == "TRANSFER" {
			return item.Side
		}
	}
	return ""
}

func cursorOf(p feedPage) string {
	if len(p.Items) == 0 {
		return ""
	}
	return p.Items[0].Cursor
}

func (r *run) lists(ws, query string) bool {
	r.code(r.call(http.MethodGet, "/workspaces"+query, nil), 200, "workspaces listed"+query)
	list := decode[wholeList[workspace]](r)
	r.check("the list answers whole, with no page", list.Page == nil, true)
	return slices.ContainsFunc(list.Items, func(w workspace) bool { return w.ID == ws })
}

func (r *run) lifecycle() {
	r.Report.Section("11. Workspace lifecycle: NEW -> ACTIVE <-> ARCHIVED -> DELETED")
	r.code(r.call(http.MethodPost, "/workspaces", map[string]any{"workspaceName": "smoke-lifecycle", "defaultCurrency": "EUR"}),
		201, "second workspace created")
	w := decode[workspace](r)
	ws := w.ID
	r.track(ws)
	r.check("starts NEW", w.Status, "NEW")
	r.check("starts at version 0", w.Version, 0)

	r.Report.Note("NEW is not archivable, and not yet active")
	r.code(r.archive(http.MethodPost, ws, 0), 409, "archive from NEW is refused")
	r.problem("WORKSPACE_STATUS_CONFLICT")
	r.code(r.archive(http.MethodDelete, ws, 0), 409, "unarchive from NEW is refused")
	r.problem("WORKSPACE_STATUS_CONFLICT")
	r.check("still NEW after both refusals", r.statusOf(ws), "NEW")
	r.check("neither refusal bumped the version", r.versionOf(ws), 0)

	r.Report.Note("optimistic locking on the rename")
	r.code(r.call(http.MethodPut, "/workspaces/"+ws, map[string]any{"version": 99, "workspaceName": "stale", "defaultCurrency": "EUR"}),
		409, "a stale version is refused")
	r.problem("VERSION_CONFLICT")
	r.check("the refused rename changed nothing", r.statusOf(ws), "NEW")
	r.code(r.call(http.MethodPut, "/workspaces/"+ws, map[string]any{"version": 0, "workspaceName": "smoke-renamed", "defaultCurrency": "EUR"}),
		200, "rename with the current version")
	r.call(http.MethodGet, "/workspaces/"+ws, nil)
	renamed := decode[workspace](r)
	r.check("the new name is stored", renamed.Name, "smoke-renamed")
	r.check(fmt.Sprintf("the write bumped the version (%d)", renamed.Version), renamed.Version > 0, true)
	r.check("a rename is not a command, so the workspace is still NEW", r.statusOf(ws), "NEW")

	r.Report.Note("the first command activates it")
	r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/accounts", account("wallet", nil)), 201, "account created")
	r.check("NEW -> ACTIVE at the first command, with no endpoint for it", r.statusOf(ws), "ACTIVE")

	r.Report.Note("archive and unarchive are guarded by the version too")
	r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/archive", nil), 400, "archive without a version is refused")
	r.problem("MALFORMED_REQUEST")
	r.code(r.call(http.MethodDelete, "/workspaces/"+ws+"/archive", nil), 400, "unarchive without a version is refused")
	r.problem("MALFORMED_REQUEST")
	r.code(r.archive(http.MethodPost, ws, 99), 409, "archive with a stale version is refused")
	r.problem("VERSION_CONFLICT")
	r.check("still ACTIVE after the refusals", r.statusOf(ws), "ACTIVE")

	r.Report.Note("ARCHIVED is read-only system-wide")
	sent := r.versionOf(ws)
	r.code(r.archive(http.MethodPost, ws, sent), 200, fmt.Sprintf("archived with the current version (%d)", sent))
	archived := r.versionOf(ws)
	r.check("status is ARCHIVED", r.statusOf(ws), "ARCHIVED")
	r.check("hidden from the listing by default", r.lists(ws, ""), false)
	r.check("listed when asked for", r.lists(ws, "?includeArchived=true"), true)
	r.code(r.archive(http.MethodPost, ws, sent), 200, "archiving again, with the version first sent, is idempotent at the target")
	r.check("the no-op bumped nothing", r.versionOf(ws), archived)
	r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/accounts", account("denied", nil)), 409,
		"a command into an ARCHIVED workspace is refused")
	r.problem("WORKSPACE_READ_ONLY")
	r.code(r.call(http.MethodGet, "/workspaces/"+ws+"/accounts?includeArchived=true", nil), 200, "reads still answer while ARCHIVED")
	r.code(r.call(http.MethodGet, "/workspaces/"+ws+"/statistics/balances/accounts", nil), 200,
		"statistics still answer while ARCHIVED")

	r.Report.Note("back to ACTIVE, which is the recoverable path")
	r.code(r.archive(http.MethodDelete, ws, archived-1), 409, "unarchive with a stale version is refused")
	r.problem("VERSION_CONFLICT")
	r.code(r.archive(http.MethodDelete, ws, archived), 200, "unarchived with the current version")
	r.check("status is ACTIVE again", r.statusOf(ws), "ACTIVE")
	r.code(r.archive(http.MethodDelete, ws, archived), 200, "unarchiving again is idempotent at the target")
	r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/accounts", account("allowed", nil)), 201, "commands are accepted again")

	r.Report.Note("deletion is guarded by the version, and terminal")
	r.code(r.call(http.MethodDelete, "/workspaces/"+ws, nil), 400, "delete without a version is refused")
	r.problem("MALFORMED_REQUEST")
	r.code(r.call(http.MethodDelete, "/workspaces/"+ws+"?version=99", nil), 409, "delete with a stale version is refused")
	r.problem("VERSION_CONFLICT")
	r.check("still ACTIVE after both refusals", r.statusOf(ws), "ACTIVE")
	v := r.versionOf(ws)
	r.code(r.deleteWorkspace(ws, v), 204, fmt.Sprintf("deleted with the current version (%d)", v))
	r.code(r.call(http.MethodGet, "/workspaces/"+ws, nil), 404, "a DELETED workspace is gone from the API")
	r.problem("NOT_FOUND")
	r.code(r.archive(http.MethodPost, ws, v+1), 404, "archiving it answers 404, not 409")
	r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/accounts", account("gone", nil)), 404, "a command answers 404")
	r.check("it is absent from the caller's listing, archived ones included", r.lists(ws, "?includeArchived=true"), false)
	r.dbCheck("the row survives as DELETED with deleted_at set, for the retention job", true,
		"SELECT status = 'DELETED' AND deleted_at IS NOT NULL FROM t_workspaces WHERE id = $1", ws)
}

// offsets runs in a workspace of its own: a row is bucketed by its own offset, so a Tokyo time in the data
// workspace could land in another month than the caller's.
func (r *run) offsets() {
	r.Report.Section("12. Time zones: an offset kept, a zone required")
	tokyo, err := time.LoadLocation("Asia/Tokyo")
	if err != nil {
		r.check("Asia/Tokyo loads", err, nil)
		return
	}
	r.code(r.call(http.MethodPost, "/workspaces", map[string]any{"workspaceName": "smoke-zones", "defaultCurrency": "EUR"}),
		201, "workspace created")
	ws := decode[workspace](r).ID
	r.track(ws)
	r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/accounts", account("abroad", nil)), 201, "account created")
	acc := decode[entity](r).ID

	sent := time.Now().In(tokyo).Format(time.RFC3339)
	r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/operations", map[string]any{
		"amount": 5, "occurredAt": sent, "kind": "EXPENSE",
		"accountId": acc, "categoryId": nil, "comment": "smoke: written in Tokyo",
	}), 201, "an operation at +09:00 created")
	op := decode[entity](r).ID
	r.code(r.call(http.MethodGet, "/workspaces/"+ws+"/operations/"+op, nil), 200, "read back")
	got := decode[struct {
		OccurredAt string `json:"occurredAt"`
	}](r).OccurredAt
	r.check("  it comes back at +09:00", strings.HasSuffix(got, "+09:00"), true)
	at, _ := time.Parse(time.RFC3339Nano, got)
	want, _ := time.Parse(time.RFC3339, sent)
	r.check("  at the instant it was sent", at.Equal(want), true)
	r.dbCheck("  stored with occurred_offset 32400 seconds", true,
		"SELECT occurred_offset = 32400 FROM t_operations WHERE id = $1", op)
	r.dbCheck("  occurred_at is a timestamptz", "timestamp with time zone",
		`SELECT data_type FROM information_schema.columns
		 WHERE table_name = 't_operations' AND column_name = 'occurred_at'`)
	// The balance series relies on these: any two offsets differ by at most 36 h
	for _, table := range []string{"t_operations", "t_balance_anchors"} {
		r.dbCheck("  "+table+" holds every offset within ±18 h", "CHECK (((occurred_offset >= '-64800'::integer) AND (occurred_offset <= 64800)))",
			`SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'chk_' || $1 || '_occurred_offset'`, table)
	}

	r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/operations", map[string]any{
		"amount": 5, "occurredAt": time.Now().In(tokyo).Format("2006-01-02T15:04:05"), "kind": "EXPENSE",
		"accountId": acc, "categoryId": nil, "comment": nil,
	}), 400, "a time without its offset is refused")
	r.problem("MALFORMED_REQUEST")

	// Straight through the client: call would add the zone
	r.code(r.Client.Do(r.ctx, http.MethodGet, api+"/workspaces/"+ws+"/statistics/cashflow?granularity=MONTH", nil),
		400, "statistics without timeZone are refused")
	r.problem("MALFORMED_REQUEST")
	r.code(r.call(http.MethodGet, "/workspaces/"+ws+"/statistics/cashflow?granularity=MONTH&timeZone=Mars/Olympus_Mons", nil),
		400, "statistics in an unknown zone are refused")
	r.problem("MALFORMED_REQUEST")
}

// travel records a trip — Tokyo, New York, Tokyo again — and reads the statistics from both ends. Every
// operation counts on its own day as written, so the figures agree whichever zone reads them; only "today"
// is the reader's. The dates are fixed in a past November, when the two zones are 14 hours apart.
func (r *run) travel() {
	r.Report.Section("13. Travelling: written in Tokyo and New York, read from both")
	tokyo, err1 := time.LoadLocation("Asia/Tokyo")
	newYork, err2 := time.LoadLocation("America/New_York")
	if err1 != nil || err2 != nil {
		r.check("the zones load", errors.Join(err1, err2), nil)
		return
	}
	r.code(r.call(http.MethodPost, "/workspaces", map[string]any{"workspaceName": "smoke-travel", "defaultCurrency": "EUR"}),
		201, "workspace created")
	ws := decode[workspace](r).ID
	r.track(ws)
	r.code(r.callIn(tokyo, http.MethodPost, "/workspaces/"+ws+"/accounts", account("travel", nil)), 201,
		"account created in Tokyo")
	acc := decode[entity](r).ID
	spend := func(zone *time.Location, day, hour, minute int, amount float64, label string) {
		at := time.Date(2025, time.November, day, hour, minute, 0, 0, zone).Format(time.RFC3339)
		r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/operations", map[string]any{
			"amount": amount, "occurredAt": at, "kind": "EXPENSE",
			"accountId": acc, "categoryId": nil, "comment": "smoke: " + label,
		}), 201, fmt.Sprintf("%.0f spent at %s", amount, at))
	}

	r.Report.Note("in Tokyo")
	spend(tokyo, 10, 1, 0, 10, "Tokyo, after midnight: still 9 November in New York")
	spend(tokyo, 10, 23, 30, 20, "Tokyo, late")
	r.Report.Note("in New York")
	spend(newYork, 10, 22, 0, 40, "New York, late: already 11 November in Tokyo")
	spend(newYork, 11, 8, 0, 80, "New York, morning")
	r.travelFigures(ws, newYork, map[string]float64{"2025-11-10": 70, "2025-11-11": 80}, 150)

	r.Report.Note("back in Tokyo")
	spend(tokyo, 11, 7, 0, 160, "Tokyo, morning: an instant before New York's 22:00 on the 10th")
	for _, zone := range []*time.Location{tokyo, newYork} {
		r.travelFigures(ws, zone, map[string]float64{"2025-11-10": 70, "2025-11-11": 240}, 310)
	}
}

// travelFigures reads November's daily cashflow and the balance as the reader in zone, and checks the day
// totals, the month's, the balance, and that "today" is the reader's.
func (r *run) travelFigures(ws string, zone *time.Location, days map[string]float64, total float64) {
	in := zone.String()
	r.code(r.callIn(zone, http.MethodGet, "/workspaces/"+ws+"/statistics/cashflow?granularity=DAY&from=2025-11-01&to=2025-11-30", nil),
		200, "November's daily cashflow read in "+in)
	c := decode[cashflow](r)
	got := map[string]float64{}
	for _, b := range c.Buckets {
		if v, ok := figure(b.Expense, "EUR").(float64); ok && v != 0 {
			got[b.Start] = v
		}
	}
	r.check("  each operation on its own day as written", got, days)
	r.check("  the month's EUR expense", figure(c.Totals.Expense, "EUR"), total)

	r.code(r.callIn(zone, http.MethodGet, "/workspaces/"+ws+"/statistics/balances/currencies", nil), 200,
		"the balance read in "+in)
	b := decode[currencyTotals](r)
	var balance any = "missing"
	for _, each := range b.Totals.ByCurrency {
		if each.Currency == "EUR" {
			balance = each.Total
		}
	}
	r.check("  the EUR balance", balance, -total)
	r.check("  as of today in "+in, b.AsOf, time.Now().In(zone).Format("2006-01-02"))
}

// names checks §4.13.2's rule end to end: any visible text up to 60 code points, punctuation and emoji included
func (r *run) names() {
	r.Report.Section("14. Names: visible text up to 60 characters")
	r.code(r.call(http.MethodPost, "/workspaces", map[string]any{
		"workspaceName": "Dr. Smith's A/C 🏖️ smoke", "defaultCurrency": "EUR",
	}), 201, "a workspace named with a full stop, an apostrophe, a solidus and an emoji")
	ws := decode[workspace](r).ID
	r.track(ws)

	sixty := strings.Repeat("x", 59) + "😀"
	r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/accounts", account(sixty, nil)), 201,
		"an account named in 60 code points, 61 UTF-16 units")
	r.check("  its name comes back whole", decode[struct {
		Name string `json:"name"`
	}](r).Name, sixty)
	r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/accounts", account(sixty+"x", nil)), 400,
		"61 code points are refused")
	r.problem("VALIDATION_FAILED")
	r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/accounts", account("cash\u00A0box", nil)), 400,
		"a no-break space is refused")
	r.problem("VALIDATION_FAILED")
	r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/accounts", account("👨\u200D👩\u200D👧", nil)), 400,
		"a joined emoji is refused")
	r.problem("VALIDATION_FAILED")
}

// planned checks §4.5.1: an entry dated after today is accepted and counts only once its day comes. That day
// cannot be waited for here, so a balance asked for at it stands in.
func (r *run) planned() {
	r.Report.Section("15. Planned: dated tomorrow, out of today's figures")
	r.code(r.call(http.MethodPost, "/workspaces", map[string]any{"workspaceName": "smoke-planned", "defaultCurrency": "EUR"}),
		201, "workspace created")
	ws := decode[workspace](r).ID
	r.track(ws)
	r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/accounts", account("wallet", nil)), 201, "an account created")
	wallet := decode[entity](r).ID
	r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/accounts", account("savings", nil)), 201, "another created")
	savings := decode[entity](r).ID

	now := time.Now().In(r.Zone)
	day := func(ahead int) string { return now.AddDate(0, 0, ahead).Format("2006-01-02") }
	spend := func(amount float64, at time.Time, label string) string {
		r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/operations", map[string]any{
			"amount": amount, "occurredAt": at.Format(time.RFC3339), "kind": "EXPENSE",
			"accountId": wallet, "categoryId": nil, "comment": "smoke: " + label,
		}), 201, fmt.Sprintf("%.0f spent %s", amount, label))
		return decode[entity](r).ID
	}
	y, m, d := now.Date()
	spend(10, time.Date(y, m, d, 23, 59, 59, 0, r.Zone), "at the end of today")
	planned := spend(500, time.Date(y, m, d+1, 0, 0, 0, 0, r.Zone), "tomorrow")
	r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/transfers", map[string]any{
		"occurredAt": time.Date(y, m, d+1, 9, 0, 0, 0, r.Zone).Format(time.RFC3339),
		"source":     map[string]any{"accountId": wallet, "amount": 30},
		"target":     map[string]any{"accountId": savings, "amount": 30},
		"comment":    "smoke: planned",
	}), 201, "a transfer of 30 planned for tomorrow")

	statistics := "/workspaces/" + ws + "/statistics"
	r.code(r.call(http.MethodGet, statistics+"/balances/accounts", nil), 200, "today's balances read")
	today := decode[accountBalances](r).Balances
	r.check("  wallet holds today's operation alone", balanceOf(today, wallet), -10.0)
	r.check("  savings has not received the transfer", balanceOf(today, savings), 0.0)
	r.code(r.call(http.MethodGet, statistics+"/balances/accounts?asOf="+day(1), nil), 200, "tomorrow's balances read")
	tomorrow := decode[accountBalances](r).Balances
	r.check("  wallet has the planned operation and transfer", balanceOf(tomorrow, wallet), -540.0)
	r.check("  savings has the transfer", balanceOf(tomorrow, savings), 30.0)

	period := "from=" + day(0) + "&to=" + day(1)
	r.code(r.call(http.MethodGet, statistics+"/cashflow?granularity=DAY&"+period, nil), 200, "cashflow up to tomorrow read")
	flow := decode[cashflow](r)
	r.check("  its bounds are as asked", flow.To, day(1))
	r.check("  its expense stops at today", figure(flow.Totals.Expense, "EUR"), 10.0)
	r.code(r.call(http.MethodGet, statistics+"/categories/top?kind=EXPENSE&limit=5&"+period, nil), 200, "top categories read")
	r.check("  their total stops at today", figure(decode[topCategories](r).Total, "EUR"), 10.0)
	r.code(r.call(http.MethodGet, statistics+"/balances/series?granularity=DAY&"+period, nil), 200, "the balance series read")
	series := decode[balanceSeries](r)
	r.check("  tomorrow's bucket stays at today's balance",
		len(series.Buckets) == 2 && len(series.Buckets[1].Balance.ByCurrency) == 1 &&
			series.Buckets[1].Balance.ByCurrency[0].Total == -10, true)

	r.code(r.call(http.MethodGet, statistics+"/cashflow?granularity=DAY&from="+day(1)+"&to="+day(3), nil), 200,
		"a period wholly after today is answered")
	r.check("  with nothing spent", figure(decode[cashflow](r).Totals.Expense, "EUR"), 0.0)

	r.code(r.call(http.MethodPut, "/workspaces/"+ws+"/operations/"+planned, map[string]any{
		"amount": 500, "occurredAt": now.AddDate(0, 0, -1).Format(time.RFC3339), "kind": "EXPENSE",
		"accountId": wallet, "categoryId": r.othersOf(ws), "comment": nil,
	}), 200, "the planned operation moved to yesterday")
	r.code(r.call(http.MethodGet, statistics+"/balances/accounts", nil), 200, "today's balances read again")
	r.check("  wallet counts it at once", balanceOf(decode[accountBalances](r).Balances, wallet), -510.0)
}

// offline sends what the phone app replays (§3.7): each create under an id of the caller's, answered ID_TAKEN when
// repeated, and a balance dated when it was entered, not when it arrives.
func (r *run) offline() {
	r.Report.Section("16. The caller's ids and times: creates replayed from a phone")
	tokyo, err := time.LoadLocation("Asia/Tokyo")
	if err != nil {
		r.check("Asia/Tokyo loads", err, nil)
		return
	}
	r.code(r.call(http.MethodPost, "/workspaces", map[string]any{"workspaceName": "smoke-offline", "defaultCurrency": "EUR"}),
		201, "workspace created")
	ws := decode[workspace](r).ID
	r.track(ws)
	path := "/workspaces/" + ws
	start := time.Now().In(tokyo).Truncate(time.Second)
	ago := func(hours int) string { return start.Add(-time.Duration(hours) * time.Hour).Format(time.RFC3339) }

	create := func(what, path string, body map[string]any, key string) string {
		id := uuid.Must(uuid.NewV7()).String()
		body[key] = id
		r.code(r.send(http.MethodPost, path, body), 201, what+" created under the caller's id, with no timeZone")
		r.check("  the id is the one sent", decode[entity](r).ID, id)
		r.code(r.send(http.MethodPost, path, body), 409, "  the same request again is refused")
		r.problem("ID_TAKEN")
		return id
	}
	cash := create("an account with a balance of 100", path+"/accounts", map[string]any{
		"name": "cash", "currency": "EUR", "initialBalance": 100, "initialBalanceAt": ago(5),
	}, "id")
	card := create("an account without a balance", path+"/accounts", map[string]any{"name": "card", "currency": "EUR"}, "id")
	r.call(http.MethodGet, path+"/categories", nil)
	var root string
	for _, c := range decode[wholeList[category]](r).Items {
		if c.SystemCode != nil && *c.SystemCode == "EXPENSE_ROOT" {
			root = c.ID
		}
	}
	food := create("a category", path+"/categories", map[string]any{"name": "food", "parentId": root}, "id")
	create("an expense of 30 an hour ago", path+"/operations", map[string]any{
		"amount": 30, "occurredAt": ago(1), "kind": "EXPENSE", "accountId": cash, "categoryId": food,
	}, "id")
	create("a transfer of 5 an hour ago", path+"/transfers", map[string]any{
		"occurredAt": ago(1),
		"source":     map[string]any{"accountId": cash, "amount": 5},
		"target":     map[string]any{"accountId": card, "amount": 5},
	}, "transferId")
	anchors := path + "/accounts/" + cash + "/balance-anchors"
	create("a balance of 80 recorded two hours ago", anchors, map[string]any{"value": 80, "occurredAt": ago(2)}, "id")

	r.code(r.call(http.MethodGet, anchors, nil), 200, "cash's anchors listed")
	if listed := decode[wholeList[anchor]](r).Items; r.Report.Equal("  there are two", len(listed), 2, r.last.Body) {
		r.check("  the balance keeps the time and offset sent", sameMoment(listed[0].OccurredAt, ago(2)), true)
		r.check("  and so does the initial one", sameMoment(listed[1].OccurredAt, ago(5)), true)
	}
	// Tokyo's day can be ahead of the run's, whose today would then leave these out as planned
	r.code(r.call(http.MethodGet, path+"/statistics/balances/accounts?asOf="+start.AddDate(0, 0, 1).Format("2006-01-02"), nil),
		200, "balances read")
	balances := decode[accountBalances](r).Balances
	r.check("  cash = 80 - 30 - 5: what followed the balance still counts", balanceOf(balances, cash), 45.0)
	r.check("  card = 5, the transfer counted once", balanceOf(balances, card), 5.0)
	for table, want := range map[string]int64{"t_accounts": 2, "t_balance_anchors": 2, "t_operations": 3} {
		r.dbCheck("  no repeat left a row in "+table, want, "SELECT count(*) FROM "+table+" WHERE workspace_id = $1", ws)
	}

	refused := func(label, path string, body map[string]any, code int, problemCode, field string) {
		r.code(r.send(http.MethodPost, path, body), code, label+" is refused")
		r.problem(problemCode)
		if field != "" {
			errs := decode[problem](r).Errors
			r.check("  naming "+field, len(errs) > 0 && errs[0].Field == field, true)
		}
	}
	future := time.Now().Add(time.Hour).Format(time.RFC3339)
	refused("a balance with neither a time nor a zone", anchors, map[string]any{"value": 1}, 400, "VALIDATION_FAILED", "timeZone")
	refused("a balance an hour ahead", anchors, map[string]any{"value": 1, "occurredAt": future}, 400, "VALIDATION_FAILED", "occurredAt")
	refused("a balance older than the newest", anchors, map[string]any{"value": 1, "occurredAt": ago(3)}, 409, "ANCHOR_ORDER", "")
	refused("an initial balance with neither", path+"/accounts",
		map[string]any{"name": "other", "currency": "EUR", "initialBalance": 1}, 400, "VALIDATION_FAILED", "timeZone")
	refused("an initial balance an hour ahead", path+"/accounts",
		map[string]any{"name": "other", "currency": "EUR", "initialBalance": 1, "initialBalanceAt": future},
		400, "VALIDATION_FAILED", "initialBalanceAt")
	refused("the time of a balance not sent", path+"/accounts",
		map[string]any{"name": "other", "currency": "EUR", "initialBalanceAt": ago(1)}, 400, "VALIDATION_FAILED", "initialBalance")
	refused("an id that is not a UUIDv7", path+"/accounts",
		map[string]any{"id": uuid.NewString(), "name": "other", "currency": "EUR"}, 400, "VALIDATION_FAILED", "id")
}

// ratios books a month with income and one without, so a bucket answering the period's ratio instead of its own shows.
func (r *run) ratios() {
	r.Report.Section("17. Ratios: 100 earned and 25 spent in November, 10 spent in December")
	r.code(r.call(http.MethodPost, "/workspaces", map[string]any{"workspaceName": "smoke-ratios", "defaultCurrency": "EUR"}),
		201, "workspace created")
	ws := decode[workspace](r).ID
	r.track(ws)
	r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/accounts", account("wallet", nil)), 201, "account created")
	wallet := decode[entity](r).ID
	book := func(month time.Month, kind string, amount float64) {
		r.code(r.call(http.MethodPost, "/workspaces/"+ws+"/operations", map[string]any{
			"amount": amount, "occurredAt": time.Date(2025, month, 10, 12, 0, 0, 0, r.Zone).Format(time.RFC3339),
			"kind": kind, "accountId": wallet, "categoryId": nil, "comment": nil,
		}), 201, fmt.Sprintf("%s of %.0f in %s", kind, amount, month))
	}
	book(time.November, "INCOME", 100)
	book(time.November, "EXPENSE", 25)
	book(time.December, "EXPENSE", 10)

	r.code(r.call(http.MethodGet, "/workspaces/"+ws+"/statistics/cashflow?granularity=MONTH&from=2025-11-01&to=2025-12-31", nil),
		200, "both months' cashflow read")
	c := decode[cashflow](r)
	r.check("the period spent 0.35 of its income", ratioFor(c.Totals.ExpenseRatio, "EUR"), 0.35)
	r.check("  and kept 0.65", ratioFor(c.Totals.NetRatio, "EUR"), 0.65)
	r.check("  the same converted: spent", orMissing(c.Totals.ConvertedExpenseRatio), 0.35)
	r.check("  the same converted: kept", orMissing(c.Totals.ConvertedNetRatio), 0.65)
	if r.Report.Equal("two buckets", len(c.Buckets), 2, r.last.Body) {
		r.check("November kept 0.75 of its own income", ratioFor(c.Buckets[0].NetRatio, "EUR"), 0.75)
		r.check("  the same converted", orMissing(c.Buckets[0].ConvertedNetRatio), 0.75)
		r.check("December, without income, has no ratio", len(c.Buckets[1].NetRatio), 0)
		r.check("  nor a converted one", orMissing(c.Buckets[1].ConvertedNetRatio), "missing")
	}
}

func ratioFor(rs ratios, currency string) any {
	for _, each := range rs {
		if each.Currency == currency {
			return each.Ratio
		}
	}
	return "missing"
}

func orMissing(ratio *float64) any {
	if ratio == nil {
		return "missing"
	}
	return *ratio
}

// sameMoment compares the instant and the offset, however many decimals the seconds carry
func sameMoment(got, sent string) bool {
	g, gotErr := time.Parse(time.RFC3339Nano, got)
	s, sentErr := time.Parse(time.RFC3339Nano, sent)
	if gotErr != nil || sentErr != nil {
		return false
	}
	_, gotOffset := g.Zone()
	_, sentOffset := s.Zone()
	return g.Equal(s) && gotOffset == sentOffset
}

func (r *run) othersOf(ws string) string {
	r.call(http.MethodGet, "/workspaces/"+ws+"/categories", nil)
	for _, c := range decode[wholeList[category]](r).Items {
		if c.SystemCode != nil && *c.SystemCode == "EXPENSE_OTHERS" {
			return c.ID
		}
	}
	return ""
}

// callIn calls as a reader in zone rather than the run's
func (r *run) callIn(zone *time.Location, method, path string, body any) apiclient.Response {
	sep := "?"
	if strings.Contains(path, "?") {
		sep = "&"
	}
	return r.call(method, path+sep+"timeZone="+url.QueryEscape(zone.String()), body)
}

func (r *run) call(method, path string, body any) apiclient.Response {
	r.last = r.Client.Do(r.ctx, method, api+suite.WithTimeZone(method, path, r.Zone), body)
	return r.last
}

// send goes straight through the client: call would add the zone
func (r *run) send(method, path string, body any) apiclient.Response {
	r.last = r.Client.Do(r.ctx, method, api+path, body)
	return r.last
}

func (r *run) check(label string, got, want any) {
	r.Report.Equal(label, got, want, r.last.Body)
}

func (r *run) code(resp apiclient.Response, want int, label string) {
	r.last = resp
	r.check(label, resp.Code, want)
}

// problem checks the last answer is Core's ProblemDetail: its code, and a trace id to quote.
func (r *run) problem(code string) {
	p := decode[problem](r)
	r.check("  a problem+json body", r.last.Header.Get("Content-Type"), "application/problem+json")
	r.check("  its code is "+code, p.Code, code)
	r.check("  it carries a traceId", p.TraceID != "", true)
}

func (r *run) dbCheck(label string, want any, query string, args ...any) {
	if r.DB == nil {
		r.Report.Skip(label, "no --db")
		return
	}
	got, err := r.DB.Value(r.ctx, query, args...)
	if err != nil {
		got = err
	}
	r.Report.Equal(label, got, want, nil)
}

// decode fails on a body that does not parse, since its zero value would pass a check that something
// is absent.
func decode[T any](r *run) T {
	var v T
	if err := json.Unmarshal(r.last.Body, &v); err != nil {
		r.check(fmt.Sprintf("the %d response is readable", r.last.Code), err, nil)
	}
	return v
}

func (r *run) statusOf(ws string) string {
	r.call(http.MethodGet, "/workspaces/"+ws, nil)
	return decode[workspace](r).Status
}

func (r *run) versionOf(ws string) int64 {
	r.call(http.MethodGet, "/workspaces/"+ws, nil)
	return decode[workspace](r).Version
}

// POST archives, DELETE unarchives
func (r *run) archive(method, ws string, version int64) apiclient.Response {
	return r.call(method, fmt.Sprintf("/workspaces/%s/archive?version=%d", ws, version), nil)
}

func (r *run) deleteWorkspace(ws string, version int64) apiclient.Response {
	resp := r.call(http.MethodDelete, fmt.Sprintf("/workspaces/%s?version=%d", ws, version), nil)
	if resp.Code == http.StatusNoContent {
		r.deleted[ws] = true
	}
	return resp
}

func (r *run) track(ws string) {
	if ws != "" {
		r.created = append(r.created, ws)
	}
}

func (r *run) cleanUp() {
	// An interrupted run still deletes what it created.
	r.ctx = context.WithoutCancel(r.ctx)
	for _, ws := range r.created {
		if r.deleted[ws] {
			continue
		}
		if resp := r.deleteWorkspace(ws, r.versionOf(ws)); resp.Code != http.StatusNoContent {
			r.Report.Info("could not delete workspace %s: %d", ws, resp.Code)
		}
	}
}

// now is the caller's wall clock at its zone's current offset, as a client sends it
func (r *run) now() string {
	return time.Now().In(r.Zone).Format(time.RFC3339)
}

func (r *run) pause() {
	select {
	case <-time.After(2 * time.Second):
	case <-r.ctx.Done():
	}
}

func account(name string, initialBalance any) map[string]any {
	return map[string]any{"name": name, "currency": "EUR", "icon": nil, "initialBalance": initialBalance}
}

func changeOf(bs []balance, account string) any {
	for _, b := range bs {
		if b.AccountID == account {
			if b.Change == nil {
				return nil
			}
			return *b.Change
		}
	}
	return "missing"
}

func balanceOf(bs []balance, account string) any {
	for _, b := range bs {
		if b.AccountID == account {
			return b.Balance
		}
	}
	return "missing"
}
