package mok

import "github.com/fintrace-project/fintrace-tests/dumpgen/internal/gen"

// The Chronicle's event types.
const (
	typeVersion         = 1
	typeOperationCreate = 10
	typeOperationUpdate = 11
	typeOperationDelete = 12
	typeAccountCreate   = 20
	typeAccountUpdate   = 21
	typeAccountDelete   = 22
	typeGroupCreate     = 30
	typeGroupUpdate     = 31
	typeCategoryCreate  = 40
	typeCategoryUpdate  = 41
	typeCategoryDelete  = 42
	typeCategoryMove    = 45
	typeTransferCreate  = 50
	typeTransferUpdate  = 51
	typeTransferDelete  = 52
)

// The params of each event, fields in the source's order. In an update an absent field means "unchanged",
// so optional ones are pointers: a gate of 0 is written, not omitted.

type version struct {
	Version int `json:"version"`
}

type entityDelete struct {
	UID int64 `json:"uid"`
}

type rename struct {
	UID  int64  `json:"uid"`
	Name string `json:"name"`
}

type gatedDelete struct {
	UID       int64 `json:"uid"`
	MoneyBack int   `json:"moneyBack"`
}

type accountCreate struct {
	UID      int64     `json:"uid"`
	Name     string    `json:"name"`
	Money    gen.Money `json:"money"`
	Currency int       `json:"currency"`
}

type balanceAssignment struct {
	UID   int64     `json:"uid"`
	Money gen.Money `json:"money"`
}

type groupCreate struct {
	UID    int64  `json:"uid"`
	Name   string `json:"name"`
	OpType kind   `json:"opType"`
}

type categoryCreate struct {
	UID      int64  `json:"uid"`
	Name     string `json:"name"`
	OpType   kind   `json:"opType"`
	Icon     string `json:"icon"`
	GroupUID int64  `json:"groupUid"`
}

type categoryMove struct {
	UID         int64 `json:"uid"`
	IsGroup     int   `json:"isGroup"`
	GroupUID    int64 `json:"groupUid"`
	FromIndex   int   `json:"fromIndex"`
	NewGroupUID int64 `json:"newGroupUid"`
	ToIndex     int   `json:"toIndex"`
}

type operationCreate struct {
	UID    int64     `json:"uid"`
	CatUID int64     `json:"catUid"`
	AccUID int64     `json:"accUid"`
	Money  gen.Money `json:"money"`
	OpType kind      `json:"opType"`
	Date   string    `json:"date"`
	Note   string    `json:"note,omitempty"`
}

type operationUpdate struct {
	UID        int64      `json:"uid"`
	Money      *gen.Money `json:"money,omitempty"`
	MoneyBack  *int       `json:"moneyBack,omitempty"`
	AccUID     int64      `json:"accUid,omitempty"`
	MoneyBack2 *int       `json:"moneyBack2,omitempty"`
	CatUID     int64      `json:"catUid,omitempty"`
	Date       string     `json:"date,omitempty"`
	Note       string     `json:"note,omitempty"`
}

type transferCreate struct {
	UID     int64      `json:"uid"`
	AccFrom int64      `json:"accFrom"`
	AccTo   int64      `json:"accTo"`
	Money   gen.Money  `json:"money"`
	MoneyTo *gen.Money `json:"moneyTo,omitempty"`
	Date    string     `json:"date"`
}

type transferUpdate struct {
	UID     int64      `json:"uid"`
	Money   *gen.Money `json:"money,omitempty"`
	MoneyTo *gen.Money `json:"moneyTo,omitempty"`
	AccFrom int64      `json:"accFrom,omitempty"`
	Note    string     `json:"note,omitempty"`
}
