// Package gen holds what every source format's generator shares: sizes, seeded draws, money and the
// state Core should end in.
package gen

// Expected is the state Core should end in after importing a dump; its shape is the same for every format.
type Expected struct {
	Size        string    `json:"size"`
	Seed        int64     `json:"seed"`
	Rows        int       `json:"rows"`
	Accounts    []Account `json:"accounts"`
	Categories  int       `json:"categories"`
	Operations  int       `json:"operations"`
	Transfers   int       `json:"transfers"`
	Diagnostics int       `json:"diagnostics"`
}

type Account struct {
	UID      int64  `json:"uid"`
	Name     string `json:"name"`
	Currency string `json:"currency"`
	Archived bool   `json:"archived"`
	Balance  Money  `json:"balance"`
}
