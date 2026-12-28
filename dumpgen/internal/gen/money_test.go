package gen

import (
	"encoding/json"
	"testing"
)

func TestMoneyIsWrittenAsTheSourceWritesIt(t *testing.T) {
	for m, want := range map[Money]string{
		0: "0", 1200: "12", 1250: "12.5", 1205: "12.05", 5: "0.05", -5: "-0.05", -1250: "-12.5", 28857: "288.57",
	} {
		got, err := json.Marshal(m)
		if err != nil || string(got) != want {
			t.Errorf("%d cents = %s, %v; want %s", int64(m), got, err, want)
		}
	}
}
